"""Simulation-to-proposal, invoice number extraction and public demo isolation. No live AI calls."""

from __future__ import annotations

import io
import json

import pytest
from fastapi.testclient import TestClient
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

import app.api.routes as routes
import app.services.access as access
from app.agents import orchestrator
from app.agents.llm_provider import LLMProvider, OfflineDeterministicProvider
from app.agents.tools import ToolExecutor
from app.config import Settings, get_settings
from app.database.session import Base, get_db
from app.main import create_app
from app.models.entities import AiUsage, Business, ProposalOrigin, RejectionConstraint, SettlementProposal
from app.services.invoice_parser import find_invoice_numbers, parse_uploaded_file

R = 100  # paise per rupee
TEST_C = {"exclude_businesses": ["Deccan Precision"], "business_limits": [{"business": "Aarav Textiles", "max_offset_rupees": "40000"}]}
TEST_C_TEXT = "Exclude Deccan Precision and limit Aarav Textiles to ₹40,000"


class ScriptedProvider(LLMProvider):
    """Stands in for a live model: runs one simulation through the real tool executor."""

    provider_name, model_name, model_calls = "groq", "scripted-test-model", 2

    def __init__(self, args):
        self.args = args

    def run_workflow(self, objective, executor: ToolExecutor, context_summary, max_steps=12):
        result = executor.execute("simulate_settlement", self.args)
        step = {"tool_name": "simulate_settlement", "status": "completed", "result_summary": result}
        return [step], "completed", "model_completed", "Done."


class Env:
    def __init__(self, client, Session, monkeypatch):
        self.client, self.Session, self.mp = client, Session, monkeypatch

    def get(self, path, **params):
        res = self.client.get(f"/api{path}", params=params)
        assert res.status_code == 200, res.text
        return res.json()

    def post(self, path, body=None, status=200, **params):
        res = self.client.post(f"/api{path}", json=body or {}, params=params)
        assert res.status_code == status, res.text
        return res.json()

    def simulate(self, args=None, text=TEST_C_TEXT):
        provider = ScriptedProvider(TEST_C if args is None else args)
        for module in (orchestrator, routes):
            self.mp.setattr(module, "get_llm_provider", lambda _p=None: provider)
        return self.post("/agent/run", {"objective": text})["run"]["simulations"][0]

    def convert(self, sim, status=200):
        return self.post(f"/simulations/{sim['simulation_id']}/proposal", status=status)

    def approve_all(self, prop):
        for a in prop["approvals"]:
            out = self.post(f"/proposals/{prop['version']}/approvals", {"business_id": a["business_id"], "decision": "approved"})
        return out["action_proposal"]

    def balances(self):
        return {i["invoice_id"]: i["outstanding_amount"] for i in self.get("/invoices")["invoices"]}


@pytest.fixture()
def make_env(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 't.db').as_posix()}", connect_args={"check_same_thread": False}, future=True)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    def build(**settings):
        for key in ("PUBLIC_DEMO", "AI_RUNS_PER_MINUTE", "AI_RUNS_PER_DAY", "AI_REQUESTS_PER_DAY"):
            monkeypatch.setenv(key, str(settings.get(key, "")))
        configured = Settings()
        for module in (routes, access):
            monkeypatch.setattr(module, "get_settings", lambda: configured)
        app = create_app()

        def override():
            with Session() as db:
                yield db

        app.dependency_overrides[get_db] = override
        return Env(TestClient(app), Session, monkeypatch)

    yield build
    engine.dispose()


@pytest.fixture()
def env(make_env):
    return make_env()


# ---- Comparison ----


def test_comparison_comes_from_the_solver(env):
    c = env.simulate()["comparison"]
    assert (c["original_gross"], c["unconstrained_offset"], c["constrained_offset"], c["remaining"]) == (210000 * R, 190000 * R, 120000 * R, 90000 * R)
    assert c["difference"] == -70000 * R and c["reduction_percentage"].startswith("57.142")
    assert c["net_positions_preserved"] and c["verification"]["all_passed"]
    by_id = {x["business_id"]: x for x in c["affected_companies"]}
    assert by_id["D"]["role"] == "excluded" and by_id["D"]["offset_with"] == 0
    assert by_id["A"]["role"] == "limited" and by_id["A"]["offset_with"] <= 40000 * R == by_id["A"]["limit"]
    assert {b for b, x in by_id.items() if x["role"] == "indirect"} == {"B", "C"}
    for figure in ("₹70,000", "₹1,90,000", "₹1,20,000", "₹90,000", "Deccan Precision"):
        assert figure in c["explanation"]


def test_simulating_changes_nothing_but_its_own_record(env):
    before = env.balances()
    env.simulate()
    assert env.balances() == before
    assert env.get("/proposals") | {"session_id": ""} == {"session_id": "", "proposals": [], "active_constraints": []}


# ---- Simulation to proposal ----


def test_simulation_becomes_a_proposal_with_its_constraints(env):
    sim = env.simulate()
    out = env.convert(sim)
    p = out["proposal"]
    assert out["created"] and p["version"] == 1 and p["status"] == "proposed"
    assert (p["total_offset"], p["remaining_gross_obligations"]) == (120000 * R, 90000 * R)
    assert p["origin"]["objective"] == TEST_C_TEXT and p["origin"]["simulation_id"] == sim["simulation_id"]
    assert {(c["constraint_type"], c["target_id"], c["cap_amount"]) for c in p["origin"]["constraints"]} == {
        ("withdraw_business", "D", None), ("business_cap", "A", 40000 * R)}
    assert {a["business_id"]: a["decision"] for a in p["approvals"]} == {b: "pending" for b in "ABC"}
    # A second click returns the same open proposal.
    again = env.convert(sim)
    assert not again["created"] and again["proposal"]["version"] == 1


def test_constraints_do_not_leak_into_the_workspace(env):
    env.convert(env.simulate())
    assert env.get("/proposals")["active_constraints"] == []
    with env.Session() as db:
        assert db.scalars(select(RejectionConstraint)).all() == []
        d = db.scalar(select(Business).where(Business.business_id == "D"))
        a = db.scalar(select(Business).where(Business.business_id == "A"))
        assert d.active_status and d.approval_status == "active" and a.settlement_limit is None
    # The next ordinary proposal uses everyone again.
    assert env.post("/proposals")["proposal"]["total_offset"] == 190000 * R


def test_client_cannot_supply_or_change_constraints(env):
    sim = env.simulate()
    out = env.post(f"/simulations/{sim['simulation_id']}/proposal", {"scope": {}, "business_limits": [], "total_offset": 1})
    assert out["proposal"]["total_offset"] == 120000 * R
    env.post("/simulations/SIM-UNKNOWN/proposal", status=404)


@pytest.mark.parametrize(
    "change",
    [
        lambda e: e.client.patch(f"/api/invoices/{next(iter(e.balances()))}", json={"outstanding_amount_major": "1"}),
        lambda e: e.client.post("/api/simulator/mutate", json={"action": "withdraw_business", "target_id": "B"}),
        lambda e: e.client.post("/api/simulator/mutate", json={"action": "set_business_limit", "target_id": "C", "limit_major": "1000"}),
        lambda e: e.client.post("/api/invoices", json={"invoice_number": "NEW-1", "debtor_id": "A", "creditor_id": "C", "original_amount_major": "10"}),
    ],
)
def test_stale_simulation_is_refused(env, change):
    sim = env.simulate()
    res = change(env)
    assert res.status_code == 200, res.text
    assert "Run the request again" in env.convert(sim, status=409)["detail"]
    assert env.get("/proposals")["proposals"] == []
    assert env.get("/agent/runs")["runs"][0]["simulations"][0]["is_current"] is False


def test_nothing_to_offset_creates_no_proposal(env):
    sim = env.simulate({"exclude_businesses": ["A", "C"]}, "Exclude A and C")
    assert sim["comparison"]["constrained_offset"] == 0
    env.convert(sim, status=409)


def test_execution_needs_every_fresh_approval_and_keeps_constraints(env):
    old = env.post("/proposals")["proposal"]
    env.approve_all(old)
    before = env.balances()
    p = env.convert(env.simulate())["proposal"]
    assert all(a["decision"] == "pending" for a in p["approvals"])  # earlier approvals do not carry over
    assert "Missing participant approval" in env.post("/settlements/execute", {"proposal_version": 2}, status=409)["detail"]
    for bid in "AB":
        env.post("/proposals/2/approvals", {"business_id": bid, "decision": "approved"})
    env.post("/settlements/execute", {"proposal_version": 2}, status=409)
    env.post("/proposals/2/approvals", {"business_id": "D", "decision": "approved"}, status=400)
    assert env.balances() == before
    env.post("/proposals/2/approvals", {"business_id": "C", "decision": "approved"})

    ex = env.post("/settlements/execute", {"proposal_version": 2})["execution"]
    assert ex["total_offset"] == 120000 * R and ex["remaining_gross_obligations"] == 90000 * R
    assert ex["before_snapshot"]["net_positions"] == ex["after_snapshot"]["net_positions"]
    assert all("D" not in (j["debtor_id"], j["creditor_id"]) for j in ex["journal_entries"])
    assert sum(j["offset_amount"] for j in ex["journal_entries"] if j["debtor_id"] == "A") <= 40000 * R
    assert "proposal_constraints_enforced" in [c["check"] for c in ex["verification"]["checks"]]


def test_tampered_constraints_or_offsets_block_execution(env):
    p = env.convert(env.simulate())["proposal"]
    env.approve_all(p)
    with env.Session() as db:
        row = db.get(ProposalOrigin, p["proposal_id"])
        kept = row.constraints_json
        row.constraints_json = json.dumps({**json.loads(kept), "business_caps": {}})
        db.commit()
    env.post("/settlements/execute", {"proposal_version": 1}, status=409)
    with env.Session() as db:
        db.get(ProposalOrigin, p["proposal_id"]).constraints_json = kept
        prop = db.scalar(select(SettlementProposal))
        result = json.loads(prop.result_json)
        next(r for r in result["invoice_level_offsets"] if r["debtor_id"] == "A" and r["offset_amount"])["offset_amount"] = 50000 * R
        prop.result_json = json.dumps(result)
        db.commit()
    assert "limit" in env.post("/settlements/execute", {"proposal_version": 1}, status=409)["detail"]


def test_rejection_replans_within_the_original_constraints(env):
    env.convert(env.simulate())
    out = env.post("/proposals/1/approvals", {"business_id": "B", "decision": "approved_partial", "approved_cap_major": "30000"})
    p = out["new_proposal"]
    assert p["version"] == 2 and p["origin"]["first_version"] == 1 and p["origin"]["objective"] == TEST_C_TEXT
    offsets = {c["business_id"]: c["outgoing_offset"] for c in p["result"]["company_level_offsets"]}
    assert offsets["D"] == 0 and offsets["A"] <= 40000 * R and offsets["B"] <= 30000 * R
    assert all(a["decision"] == "pending" for a in p["approvals"])


def test_recalculating_and_agent_replanning_keep_constraints(env):
    env.convert(env.simulate())
    assert env.post("/proposals", replan_of=1)["proposal"]["total_offset"] == 120000 * R
    with env.Session() as db:
        ex = ToolExecutor(db, "default-sandbox")
        out = ex.execute("replan_settlement")
        assert out["total_offset_paise"] == 120000 * R
        assert out["constraints_kept_from_original_proposal"]["excluded_businesses"] == ["Deccan Precision Parts"]
        assert ToolExecutor(db, "default-sandbox").execute("optimize_settlement")["total_offset_paise"] == 190000 * R


def test_duplicate_execution_settles_once(env):
    p = env.convert(env.simulate())["proposal"]
    env.approve_all(p)
    body = {"proposal_version": 1, "idempotency_key": "k1"}
    first = env.post("/settlements/execute", body)["execution"]
    after = env.balances()
    assert env.post("/settlements/execute", body)["execution"]["execution_id"] == first["execution_id"]
    env.post("/settlements/execute", {**body, "idempotency_key": "k2"}, status=409)
    assert env.balances() == after and len(env.get("/executions")["executions"]) == 1
    env.post("/proposals", replan_of=1, status=409)
    # The settled ledger also makes the simulation stale.
    env.convert({"simulation_id": p["origin"]["simulation_id"]}, status=409)


# ---- Invoice numbers ----


def pdf(*lines):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    for i, line in enumerate(lines):
        c.drawString(60, 780 - i * 22, line)
    c.save()
    return buf.getvalue()


@pytest.mark.parametrize(
    "label", ["Invoice No.", "Invoice No:", "Invoice Number", "Invoice ID:", "Bill No.", "Tax Invoice No.", "TAX INVOICE NO :", "Invoice #"]
)
def test_pdf_invoice_labels(label):
    out = parse_uploaded_file("x.pdf", pdf("TAX INVOICE", f"{label} INV/2026-27/0042", "Total: 12000.00 INR"), ["A", "B"])
    assert out["drafts"][0]["invoice_number"] == "INV/2026-27/0042"


def test_pdf_heading_is_not_a_number_and_gaps_stay_empty():
    out = parse_uploaded_file("x.pdf", pdf("TAX INVOICE", "Acme Traders", "Total: 12000.00"), ["A", "B"])
    d = out["drafts"][0]
    assert [d[k] for k in ("invoice_number", "debtor_id", "creditor_id", "invoice_date", "due_date")] == [""] * 5
    assert any("invoice number" in w for w in out["warnings"])
    assert d["verification_status"] == "pending"


@pytest.mark.parametrize(
    "text,expected",
    [
        ("Tax Invoice No.\nTI-2026-9\nDate 2026-12-01", ["TI-2026-9"]),
        ("Invoice No.\nInvoice Date\nINV-1\n2026-12-01", []),
        ("Invoice No: 2026-12-01", []),
        ("Invoice No.\n12 Market Road, Pune", []),
        ("Invoice Number: INV 1024 Date: 2026-12-01", ["INV 1024"]),
        ("Invoice notes: 3 items\nTAX INVOICE\nOriginal", []),
        ("Bill To: 45 Hill Street", []),
        ("Invoice No: A-1\nAgainst Invoice No: B-2", ["A-1", "B-2"]),
    ],
)
def test_invoice_number_edge_cases(text, expected):
    assert find_invoice_numbers(text) == expected


def test_csv_gaps_stay_empty():
    out = parse_uploaded_file("x.csv", b"debtor_id,creditor_id,amount\nA,B,100\n", ["A", "B"])
    d = out["drafts"][0]
    assert (d["invoice_number"], d["invoice_date"], d["due_date"]) == ("", "", "") and out["warnings"]


# ---- Public demo isolation ----


def test_visitors_cannot_reach_each_others_sessions(make_env):
    env = make_env(PUBLIC_DEMO="true")
    one, two = {"X-Netzero-Visitor": "a" * 40}, {"X-Netzero-Visitor": "b" * 40}
    c = env.client
    assert c.get("/api/network").status_code == 401 and c.get("/api/health").status_code == 200

    s1 = c.get("/api/sessions", headers=one).json()
    s2 = c.get("/api/sessions", headers=two).json()
    assert len(s1["sessions"]) == len(s2["sessions"]) == 1 and s1["default_session_id"] != s2["default_session_id"]
    sid = s1["default_session_id"]
    extra = c.post("/api/sessions", json={}, headers=one).json()["session_id"]

    p = c.post("/api/proposals", params={"session_id": sid}, headers=one).json()["proposal"]
    for a in p["approvals"]:
        c.post("/api/proposals/1/approvals", params={"session_id": sid}, headers=one, json={"business_id": a["business_id"], "decision": "approved"})
    ex = c.post("/api/settlements/execute", params={"session_id": sid}, headers=one, json={"proposal_version": 1, "idempotency_key": "shared"}).json()["execution"]

    checked = 0
    open_paths = {"/api/health", "/api/sessions", "/api/agent/connection/check"}
    for template, methods in c.app.openapi()["paths"].items():
        for method, spec in methods.items():
            if "session_id" not in [x["name"] for x in spec.get("parameters", [])]:
                assert template in open_paths or "/certificate." in template, f"{template} is not tied to a session"
                continue
            path = template.format(business_id="A", invoice_id="x", doc_id="x", version=1, simulation_id="x")
            for target in (sid, extra, "never-existed"):
                assert c.request(method, path, params={"session_id": target}, headers=two).status_code in (404, 422), path
            checked += 1
    assert checked >= 17
    for kind in ("json", "pdf"):
        url = f"/api/executions/{ex['execution_id']}/certificate.{kind}"
        assert c.get(url, headers=two).status_code == 404 and c.get(url, headers=one).status_code == 200
    # Another visitor reusing the key does not receive someone else's settlement.
    res = c.post("/api/settlements/execute", headers=two, json={"proposal_version": 1, "idempotency_key": "shared"})
    assert res.status_code == 409 and ex["execution_id"] not in res.text
    # The default id means "mine", and the other ledger is untouched.
    assert sum(i["outstanding_amount"] for i in c.get("/api/invoices", params={"session_id": "default-sandbox"}, headers=two).json()["invoices"]) == 210000 * R
    assert sum(i["outstanding_amount"] for i in c.get("/api/invoices", params={"session_id": sid}, headers=one).json()["invoices"]) == 20000 * R


def test_local_mode_still_needs_no_visitor(env):
    assert env.get("/sessions")["default_session_id"] == "default-sandbox"
    assert env.get("/network", session_id="another")["session_id"] == "another"


# ---- AI limits ----


def test_ai_runs_are_limited_per_client_but_offline_is_not(make_env):
    env = make_env(AI_RUNS_PER_MINUTE=2)
    env.simulate(), env.simulate()
    res = env.client.post("/api/agent/run", json={"objective": TEST_C_TEXT})
    assert res.status_code == 429 and res.headers["retry-after"] == "60"
    assert env.client.post("/api/agent/connection/check", json={}).status_code == 429
    for module in (orchestrator, routes):
        env.mp.setattr(module, "get_llm_provider", lambda _p=None: OfflineDeterministicProvider())
    env.post("/agent/run", {"objective": "Find the maximum settlement"})


def test_shared_daily_model_requests_are_limited(make_env):
    env = make_env(AI_REQUESTS_PER_DAY=4)
    env.simulate(), env.simulate()
    with env.Session() as db:
        assert [u.model_calls for u in db.scalars(select(AiUsage))] == [2, 2]
    assert "shared" in env.post("/agent/run", {"objective": "x"}, status=429)["detail"]


# ---- Settings ----


def test_deployment_settings(monkeypatch):
    monkeypatch.setenv("PORT", "9123")
    monkeypatch.setenv("HOST", "0.0.0.0")
    monkeypatch.setenv("CORS_ORIGINS", "https://demo.example.com/, https://b.example.com")
    s = Settings()
    assert (s.host, s.port, s.cors_origins) == ("0.0.0.0", 9123, ["https://demo.example.com", "https://b.example.com"])
    monkeypatch.setattr("app.main.get_settings", lambda: s)
    client = TestClient(create_app())
    ask = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-netzero-visitor,content-type"}
    good = client.options("/api/sessions", headers={"Origin": "https://demo.example.com", **ask})
    assert good.status_code == 200 and good.headers["access-control-allow-origin"] == "https://demo.example.com"
    assert "access-control-allow-origin" not in client.options("/api/sessions", headers={"Origin": "https://evil.example", **ask}).headers


def test_simulator_works_for_each_public_visitor_separately(make_env):
    c = make_env(PUBLIC_DEMO="true").client
    one, two = {"X-Netzero-Visitor": "a" * 40}, {"X-Netzero-Visitor": "b" * 40}
    lab = {"session_id": "simulator-lab"}
    for who in (one, two):
        assert c.post("/api/scenarios/reset", params=lab, headers=who, json={"scenario": "scenario_a"}).status_code == 200
    res = c.post("/api/simulator/mutate", params=lab, headers=one, json={"action": "withdraw_business", "target_id": "D"})
    assert res.status_code == 200
    offset = lambda who, **q: c.get("/api/network", params=q, headers=who).json()["optimization"]["total_offset"]
    assert offset(one, **lab) == 150000 * R
    assert offset(two, **lab) == offset(one) == 190000 * R  # Neither the other visitor nor the real workspace changed.
    assert c.get("/api/network", params={"session_id": "lab-" + "a" * 32}, headers=two).status_code == 404
