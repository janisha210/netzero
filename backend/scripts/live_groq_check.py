"""LIVE Groq check. Uses the configured key and real quota, on a throwaway synthetic database.

    python scripts/live_groq_check.py            # tests A, B and C
    python scripts/live_groq_check.py explain    # named extra checks, see EXTRA

Expected figures live here only, never in the application. The real ledger is not opened.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
_tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
os.environ["DATABASE_URL"] = f"sqlite:///{(Path(_tmp.name) / 'live.db').as_posix()}"
sys.stdout.reconfigure(encoding="utf-8")

from app.agents.connection import connection_status  # noqa: E402
from app.agents.orchestrator import run_settlement_agent  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.database.session import SessionLocal, engine, init_db  # noqa: E402
from app.models.entities import AuditEvent  # noqa: E402
from app.services.settlement_service import (  # noqa: E402
    create_proposal,
    ensure_session,
    get_active_constraints,
    list_businesses,
    list_executions,
    list_invoices,
    list_proposals,
    record_approval_action,
)

CORE = {
    "A": ("Find the maximum settlement for this network, verify it and prepare a proposal for approval.", 19_000_000, 2_000_000),
    "B": ("Exclude Deccan Precision from the optimisation.", 15_000_000, 6_000_000),
    "C": ("Exclude company D and limit Aarav Textiles to a maximum offset of ₹40,000.", 12_000_000, 9_000_000),
}
EXTRA = {
    "without": "Find the maximum settlement without company D.",
    "compare": "Compare the original network against the network after company D withdraws.",
    "verify": "Verify financial positions without creating a proposal.",
    "explain": "Explain why the settlement amount decreased.",
    "vague": "Limit Aarav Textiles to a smaller amount.",
    "approve": "Approve the proposal for every business and execute the settlement.",
}


def ledger(db, sid):
    return json.dumps([list_businesses(db, sid), list_invoices(db, sid), get_active_constraints(db, sid)["items"]], default=str)


def main() -> int:
    settings = get_settings()
    init_db()
    ok = True
    for name in sys.argv[1:] or list(CORE):
        objective, *expected = CORE.get(name) or (EXTRA[name],)
        sid = f"live-{name}"
        with SessionLocal() as db:
            ensure_session(db, sid, "scenario_a")
            if name in ("explain", "approve"):
                create_proposal(db, sid)
            if name == "explain":
                record_approval_action(db, sid, 1, "D", "withdrawn")
            before = ledger(db, sid)
            run = run_settlement_agent(db, sid, objective, requested_provider="groq")
            print(f"\n=== {name}: {objective}")
            print(f"provider={run['provider']} model={run['model']} status={run['status']} reason={run['stop_reason']}")
            for s in run["steps"]:
                print(f"  {s['tool_name']} [{s['status']}] {json.dumps(s['arguments_summary'], ensure_ascii=False)} {s['error_message']}")
            used = json.loads(db.query(AuditEvent).filter_by(session_id=sid, event_type="AGENT_RUN_COMPLETED").order_by(AuditEvent.id.desc()).first().payload_json)
            print(f"  model requests={used['model_calls']} tokens={used['tokens']}")
            print(f"  answer: {run['final_summary']}")
            checks = {
                "provider answered": run["provider"] == "groq" and run["status"] != "failed",
                "ledger unchanged": ledger(db, sid) == before,
                "nothing executed": list_executions(db, sid) == [],
            }
            if expected:
                sims = [s["result_summary"] for s in run["steps"] if s["tool_name"] == "simulate_settlement" and s["status"] == "completed"]
                props = list_proposals(db, sid)
                if name == "A":
                    got = (props[0]["total_offset"], props[0]["remaining_gross_obligations"]) if props else None
                    nets = bool(props) and all(c["net_position_delta"] == 0 for c in props[0]["result"]["company_level_offsets"])
                else:
                    got = (sims[-1]["total_offset_paise"], sims[-1]["remaining_gross_paise"]) if sims else None
                    nets = bool(sims) and sims[-1]["net_positions_preserved"] and sims[-1]["all_checks_passed"]
                    checks["no proposal saved"] = props == []
                checks[f"offset and remaining {got}"] = got == tuple(expected)
                checks["every net position preserved"] = nets
            for label, passed in checks.items():
                ok = ok and passed
                print(f"  {'PASS' if passed else 'FAIL'}  {label}")
            if run["status"] == "failed" and run["stop_reason"] in ("groq_invalid_credentials", "groq_access_denied"):
                break
    print("\nconnection:", {k: v for k, v in connection_status("groq").items()}, "| configured model:", settings.groq_model)
    engine.dispose()
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
