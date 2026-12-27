"""SQLAlchemy ORM models for NETZERO sandbox ledger and coordination state.

All monetary columns store exact signed 64-bit integer minor units (paise).
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DemoSession(Base):
    __tablename__ = "demo_sessions"

    session_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    scenario_name: Mapped[str] = mapped_column(String(64), nullable=False, default="scenario_a")
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class Business(Base):
    __tablename__ = "businesses"
    __table_args__ = (UniqueConstraint("session_id", "business_id", name="uq_session_business"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    business_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    business_name: Mapped[str] = mapped_column(String(200), nullable=False)
    industry: Mapped[str] = mapped_column(String(120), nullable=False, default="General Commerce")
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    approval_status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    settlement_limit: Mapped[int | None] = mapped_column(BigInteger, nullable=True)  # integer paise
    active_status: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        UniqueConstraint("session_id", "invoice_id", name="uq_session_invoice_id"),
        UniqueConstraint("session_id", "dedup_hash", name="uq_session_invoice_dedup"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    invoice_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    invoice_number: Mapped[str] = mapped_column(String(120), nullable=False)
    debtor_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    creditor_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    original_amount: Mapped[int] = mapped_column(BigInteger, nullable=False)  # integer paise
    outstanding_amount: Mapped[int] = mapped_column(BigInteger, nullable=False)  # integer paise
    invoice_date: Mapped[str] = mapped_column(String(32), nullable=False)
    due_date: Mapped[str] = mapped_column(String(32), nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    verification_status: Mapped[str] = mapped_column(String(32), nullable=False, default="verified")
    eligibility_status: Mapped[str] = mapped_column(String(32), nullable=False, default="eligible")
    dispute_status: Mapped[str] = mapped_column(String(32), nullable=False, default="none")
    dedup_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class SettlementProposal(Base):
    __tablename__ = "settlement_proposals"
    __table_args__ = (UniqueConstraint("session_id", "version", name="uq_session_proposal_version"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    proposal_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="proposed")
    state_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    target_currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    original_gross_obligations: Mapped[int] = mapped_column(BigInteger, nullable=False)
    eligible_gross_obligations: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_offset: Mapped[int] = mapped_column(BigInteger, nullable=False)
    remaining_gross_obligations: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reduction_percentage: Mapped[str] = mapped_column(String(24), nullable=False)
    affected_business_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    result_json: Mapped[str] = mapped_column(Text, nullable=False)
    invalidation_reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str] = mapped_column(String(64), nullable=False, default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    approvals: Mapped[list["ProposalApproval"]] = relationship(
        "ProposalApproval", back_populates="proposal", cascade="all, delete-orphan"
    )


class ProposalApproval(Base):
    __tablename__ = "proposal_approvals"
    __table_args__ = (UniqueConstraint("proposal_id", "business_id", name="uq_proposal_business_approval"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    proposal_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("settlement_proposals.proposal_id", ondelete="CASCADE"), index=True, nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    business_id: Mapped[str] = mapped_column(String(64), nullable=False)
    decision: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    approved_cap: Mapped[int | None] = mapped_column(BigInteger, nullable=True)  # integer paise
    excluded_invoice_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False, default="sandbox_participant")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    proposal: Mapped[SettlementProposal] = relationship("SettlementProposal", back_populates="approvals")


class RejectionConstraint(Base):
    __tablename__ = "rejection_constraints"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    constraint_type: Mapped[str] = mapped_column(String(32), nullable=False)  # exclude_invoice|withdraw_business|invoice_cap|business_cap
    target_id: Mapped[str] = mapped_column(String(64), nullable=False)
    cap_amount: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source_business_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    source_proposal_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SettlementExecution(Base):
    __tablename__ = "settlement_executions"
    __table_args__ = (UniqueConstraint("session_id", "proposal_version", name="uq_session_executed_version"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    execution_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    proposal_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    proposal_version: Mapped[int] = mapped_column(Integer, nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="committed")
    target_currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    total_offset: Mapped[int] = mapped_column(BigInteger, nullable=False)
    remaining_gross_obligations: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reduction_percentage: Mapped[str] = mapped_column(String(24), nullable=False)
    approval_snapshot_json: Mapped[str] = mapped_column(Text, nullable=False)
    before_snapshot_json: Mapped[str] = mapped_column(Text, nullable=False)
    after_snapshot_json: Mapped[str] = mapped_column(Text, nullable=False)
    verification_json: Mapped[str] = mapped_column(Text, nullable=False)
    executed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class JournalEntry(Base):
    __tablename__ = "journal_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    entry_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    execution_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("settlement_executions.execution_id", ondelete="CASCADE"), index=True, nullable=False
    )
    invoice_id: Mapped[str] = mapped_column(String(64), nullable=False)
    invoice_number: Mapped[str] = mapped_column(String(120), nullable=False)
    debtor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    creditor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    offset_amount: Mapped[int] = mapped_column(BigInteger, nullable=False)
    outstanding_before: Mapped[int] = mapped_column(BigInteger, nullable=False)
    outstanding_after: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    entry_type: Mapped[str] = mapped_column(String(32), nullable=False, default="multilateral_offset")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AuditEvent(Base):
    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    actor: Mapped[str] = mapped_column(String(80), nullable=False, default="system")
    entity_type: Mapped[str] = mapped_column(String(48), nullable=False, default="")
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AgentRun(Base):
    __tablename__ = "agent_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)  # "groq", "gemini" or "offline"
    model: Mapped[str] = mapped_column(String(80), nullable=False)
    objective: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="running")  # running|waiting_approval|completed|failed|stopped
    stop_reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    final_summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    proposal_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    steps: Mapped[list["AgentStep"]] = relationship(
        "AgentStep", back_populates="run", cascade="all, delete-orphan", order_by="AgentStep.step_index"
    )


class AgentStep(Base):
    __tablename__ = "agent_steps"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agent_runs.run_id", ondelete="CASCADE"), index=True, nullable=False
    )
    step_index: Mapped[int] = mapped_column(Integer, nullable=False)
    tool_name: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)  # running|completed|waiting|failed
    arguments_summary_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    result_summary_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    run: Mapped[AgentRun] = relationship("AgentRun", back_populates="steps")


class UploadedDocument(Base):
    __tablename__ = "uploaded_documents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    doc_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_type: Mapped[str] = mapped_column(String(24), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    extracted_drafts_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    warnings_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending_confirmation")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SettlementSimulation(Base):
    """A what-if result with its exact validated constraints. It never changes the ledger."""

    __tablename__ = "settlement_simulations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    simulation_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), index=True, nullable=False
    )
    run_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    objective: Mapped[str] = mapped_column(Text, nullable=False, default="")
    constraints_json: Mapped[str] = mapped_column(Text, nullable=False)
    state_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    total_offset: Mapped[int] = mapped_column(BigInteger, nullable=False)
    comparison_json: Mapped[str] = mapped_column(Text, nullable=False)
    proposal_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class ProposalOrigin(Base):
    """The simulation a proposal came from, and the constraints that apply to that proposal only."""

    __tablename__ = "proposal_origins"

    proposal_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("settlement_proposals.proposal_id", ondelete="CASCADE"), primary_key=True
    )
    session_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    simulation_id: Mapped[str] = mapped_column(String(64), nullable=False)
    objective: Mapped[str] = mapped_column(Text, nullable=False, default="")
    constraints_json: Mapped[str] = mapped_column(Text, nullable=False)
    first_version: Mapped[int] = mapped_column(Integer, nullable=False)


class SessionOwner(Base):
    """Which visitor a public demo session belongs to. Only a hash of the visitor's token is kept."""

    __tablename__ = "session_owners"

    session_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("demo_sessions.session_id", ondelete="CASCADE"), primary_key=True
    )
    owner_hash: Mapped[str] = mapped_column(String(64), index=True, nullable=False)


class AiUsage(Base):
    """One row per live AI run or connection check, used for server-side limits."""

    __tablename__ = "ai_usage"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    client_key: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    model_calls: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True, nullable=False)
