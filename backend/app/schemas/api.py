"""Pydantic v2 request and response schemas for NETZERO API."""

from __future__ import annotations

from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class SessionCreate(BaseModel):
    label: str = Field(default="Sandbox Session", max_length=160)
    scenario: str = Field(default="scenario_a", pattern="^(scenario_a|scenario_b|scenario_c|empty)$")


class BusinessCreate(BaseModel):
    business_id: str = Field(..., min_length=1, max_length=64)
    business_name: str = Field(..., min_length=1, max_length=200)
    industry: str = Field(default="General Commerce", max_length=120)
    currency: str = Field(default="INR", min_length=3, max_length=8)
    settlement_limit_major: Optional[str] = Field(default=None, description="Optional cap in major units e.g. '50000.00'")
    settlement_limit_paise: Optional[int] = Field(default=None, ge=0)
    active_status: bool = True


class BusinessUpdate(BaseModel):
    business_name: Optional[str] = Field(default=None, max_length=200)
    industry: Optional[str] = Field(default=None, max_length=120)
    approval_status: Optional[str] = Field(default=None, pattern="^(active|withdrawn|suspended)$")
    settlement_limit_major: Optional[str] = None
    settlement_limit_paise: Optional[int] = Field(default=None, ge=0)
    clear_settlement_limit: bool = False
    active_status: Optional[bool] = None


class InvoiceCreate(BaseModel):
    invoice_id: Optional[str] = Field(default=None, max_length=64)
    invoice_number: str = Field(..., min_length=1, max_length=120)
    debtor_id: str = Field(..., min_length=1, max_length=64)
    creditor_id: str = Field(..., min_length=1, max_length=64)
    original_amount_major: Optional[str] = Field(default=None, description="Major unit string e.g. '80000' or '80000.50'")
    outstanding_amount_major: Optional[str] = None
    original_amount_paise: Optional[int] = Field(default=None, gt=0)
    outstanding_amount_paise: Optional[int] = Field(default=None, ge=0)
    invoice_date: str = Field(default="2026-12-01")
    due_date: str = Field(default="2027-01-30")
    currency: str = Field(default="INR", min_length=3, max_length=8)
    verification_status: str = Field(default="verified", pattern="^(verified|pending|rejected)$")
    eligibility_status: str = Field(default="eligible", pattern="^(eligible|ineligible|cancelled|settled)$")
    dispute_status: str = Field(default="none", pattern="^(none|open|resolved)$")
    notes: str = Field(default="", max_length=500)


class InvoiceUpdate(BaseModel):
    outstanding_amount_major: Optional[str] = None
    outstanding_amount_paise: Optional[int] = Field(default=None, ge=0)
    verification_status: Optional[str] = Field(default=None, pattern="^(verified|pending|rejected)$")
    eligibility_status: Optional[str] = Field(default=None, pattern="^(eligible|ineligible|cancelled|settled)$")
    dispute_status: Optional[str] = Field(default=None, pattern="^(none|open|resolved)$")
    notes: Optional[str] = Field(default=None, max_length=500)


class ConfirmUploadRequest(BaseModel):
    drafts: List[InvoiceCreate]


class ApprovalActionRequest(BaseModel):
    business_id: str = Field(..., min_length=1, max_length=64)
    decision: str = Field(..., pattern="^(approved|approved_partial|rejected|withdrawn)$")
    approved_cap_major: Optional[str] = None
    approved_cap_paise: Optional[int] = Field(default=None, ge=0)
    excluded_invoice_ids: List[str] = Field(default_factory=list)
    comment: str = Field(default="", max_length=500)


class ExecuteSettlementRequest(BaseModel):
    proposal_version: int = Field(..., ge=1)
    idempotency_key: Optional[str] = Field(default=None, max_length=128)


class ScenarioResetRequest(BaseModel):
    scenario: str = Field(default="scenario_a", pattern="^(scenario_a|scenario_b|scenario_c|random)$")
    num_businesses: Optional[int] = Field(default=8, ge=3, le=50)
    seed: Optional[int] = None


class AgentRunRequest(BaseModel):
    objective: str = Field(
        default="Inspect all invoices, build the obligation network, find optimal cycles, and prepare a verified settlement proposal awaiting participant approvals.",
        max_length=1000,
    )
    provider: Optional[str] = Field(default=None, pattern="^(auto|groq|gemini|offline)$")
    max_steps: int = Field(default=12, ge=1, le=20)
    execute_if_approved: bool = False
    simulate_demo_note: Optional[str] = None


class ProviderCheckRequest(BaseModel):
    provider: Optional[str] = Field(default=None, pattern="^(auto|groq|gemini)$")


class SimulatorMutateRequest(BaseModel):
    action: str = Field(..., pattern="^(withdraw_business|reactivate_business|exclude_invoice|dispute_invoice|clear_dispute|set_business_limit)$")
    target_id: str
    reason: str = Field(default="Sandbox simulator action")
    limit_major: Optional[str] = None
    limit_paise: Optional[int] = Field(default=None, ge=0)


class GenericResponse(BaseModel):
    ok: bool = True
    data: Dict[str, Any] = Field(default_factory=dict)
