"""Заявка «я представник організації» (UC-01 AC1, UC-02; FR-04; S-59).

Подається під час реєстрації або пізніше з профілю. До рішення адміністратора людина користується
відкритими даними; відхилення їх не забирає. Посада, мета й документ збираються лише тут: для особистого
запису вони не потрібні.
"""

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api import files
from app.core import audit, ratelimit
from app.core.deps import current_user, get_db, request_id
from app.core.errors import ApiError
from app.core.notifier import notify
from app.models.enums import (
    AccountStatus,
    AccountType,
    AuditAction,
    Priority,
    ReviewStatus,
    Role,
    VerificationStatus,
)
from app.models.identity import Organization, RegistrationRequest, User
from app.models.technical import StoredFile

router = APIRouter(tags=["me"])


def validate(
    db: Session,
    email: str,
    full_name: str | None,
    organization_id: uuid.UUID | None,
    organization_name: str | None,
    purpose: str | None,
    has_document: bool,
) -> Organization | None:
    """FR-04: організація з довідника або назва нової; належність — домен e-mail чи документ."""
    if len((full_name or "").strip()) < 2:
        raise ApiError(422, "FULL_NAME_REQUIRED")  # належність до організації перевіряють за ПІБ і документом
    if len((purpose or "").strip()) < 10:
        raise ApiError(422, "PURPOSE_REQUIRED")
    organization = None
    if organization_id:
        organization = db.get(Organization, organization_id)
        if organization is None or organization.status != VerificationStatus.VERIFIED:
            raise ApiError(422, "ORGANIZATION_NOT_FOUND")
    elif not (organization_name and organization_name.strip()):
        raise ApiError(422, "ORGANIZATION_REQUIRED")
    domain = organization.email_domain if organization else None
    if not (domain and email.lower().endswith("@" + domain.lower())) and not has_document:
        raise ApiError(422, "VERIFICATION_DOCUMENT_REQUIRED")  # UC-01 AC1
    return organization


def save(
    db: Session,
    user: User,
    organization: Organization | None,
    organization_name: str | None,
    position: str | None,
    purpose: str,
    document: files.Incoming | None,
    delete_after: datetime | None = None,
) -> RegistrationRequest:
    """Одна заявка на користувача: повторна (після відхилення) замінює попередню, рішення — у журналі."""
    doc_id = None
    if document:
        doc_id = files.store(db, document, owner_id=user.id, purpose="VERIFICATION_DOCUMENT")
        db.get(StoredFile, doc_id).delete_after = delete_after
    rr = db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == user.id))
    if rr is None:
        rr = RegistrationRequest(user_id=user.id, account_type=AccountType.ORGANIZATION_MEMBER, purpose="")
        db.add(rr)
    rr.account_type = AccountType.ORGANIZATION_MEMBER
    rr.purpose, rr.status, rr.submitted_at = purpose.strip(), ReviewStatus.PENDING, datetime.now(UTC)
    rr.verification_document_ref = str(doc_id) if doc_id else None
    rr.requested_organization_id = organization.id if organization else None
    rr.requested_organization_name = None if organization else (organization_name or "").strip()
    rr.decided_at = rr.decision_reason = rr.reviewer_id = None
    rr.clarification_note = rr.clarification_answer = None
    user.position = (position or "").strip() or None
    return rr


def announce(db: Session, user: User, rr: RegistrationRequest) -> None:
    """Адміністраторам — нова заявка в черзі (без ПІБ у тексті листа)."""
    org = db.get(Organization, rr.requested_organization_id) if rr.requested_organization_id else None
    notify(
        db,
        db.scalars(select(User).where(User.role == Role.ADMIN, User.status == AccountStatus.ACTIVE)).all(),
        "GEDH: нова заявка організації",
        f"«{org.name if org else rr.requested_organization_name}» чекає перевірки належності заявника.",
        link="/admin/registrations",
        priority=Priority.ATTENTION,
    )


def out(db: Session, user: User) -> dict | None:
    rr = db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == user.id))
    if rr is None:
        return None
    org = db.get(Organization, rr.requested_organization_id) if rr.requested_organization_id else None
    return {
        "status": rr.status.value,
        "organization_name": org.name if org else rr.requested_organization_name,
        "submitted_at": rr.submitted_at,
        "decision_reason": rr.decision_reason,
        "clarification_note": rr.clarification_note,
        "clarification_answered": rr.clarification_answer is not None,
    }


@router.post("/me/organization-request", status_code=201)
async def apply(
    request: Request,
    purpose: Annotated[str, Form(max_length=2000)],
    full_name: Annotated[str | None, Form(max_length=200)] = None,
    organization_id: Annotated[uuid.UUID | None, Form()] = None,
    organization_name: Annotated[str | None, Form(max_length=200)] = None,
    position: Annotated[str | None, Form(max_length=200)] = None,
    verification_document: Annotated[UploadFile | None, File()] = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Заявка з профілю: лише аналітик без організації й без заявки, що вже на розгляді."""
    ratelimit.check(request, "register")
    if user.role != Role.ANALYST:
        raise ApiError(409, "INVALID_STATE", status=user.role.value)
    existing = db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == user.id))
    if existing and existing.status in (ReviewStatus.PENDING, ReviewStatus.NEEDS_CLARIFICATION):
        raise ApiError(409, "INVALID_STATE", status=existing.status.value)
    document = await files.read_document(verification_document) if verification_document else None
    full_name = full_name or user.full_name
    organization = validate(
        db, user.email, full_name, organization_id, organization_name, purpose, document is not None
    )
    user.full_name = full_name.strip()
    rr = save(db, user, organization, organization_name, position, purpose, document)
    audit.append(
        db,
        action=AuditAction.CONFIG_CHANGE,
        object_type="user",
        object_id=user.id,
        request_id=request_id(request),
        actor_id=user.id,
        actor_role=user.role,
        details={"change": "ORGANIZATION_REQUESTED"},
    )
    db.commit()
    announce(db, user, rr)
    return out(db, user)
