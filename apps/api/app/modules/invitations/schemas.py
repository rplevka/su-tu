"""Invitation API schemas - §12 auth, §13.1 admin.

The raw token only appears in `InvitationCreateResponse.url`. List and revoke
responses never carry the raw token or its hash.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

InvitationStatusFilter = Literal["all", "pending", "used", "revoked", "expired"]
InvitationStatus = Literal["pending", "used", "revoked", "expired"]

# Upper bound keeps a direct or admin-supplied value from overflowing datetime
# arithmetic far in the future.
MAX_EXPIRES_IN_DAYS = 90


class InvitationCreateRequest(BaseModel):
    """Admin create body (§12 admin create invitation)."""

    role: Literal["user", "admin"] = "user"
    email: str | None = Field(None, max_length=320, description="Optional email lock")
    expires_in_days: int = Field(7, ge=1, le=MAX_EXPIRES_IN_DAYS, description="1..90, default 7")
    note: str | None = Field(None, max_length=500, description="Optional admin note")

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str | None) -> str | None:
        """Strip then lowercase; blank becomes None. Reject malformed emails."""
        if v is None:
            return None
        v = v.strip().lower()
        if not v:
            return None
        if " " in v or "@" not in v:
            raise ValueError("invalid email format")
        parts = v.split("@")
        if len(parts) != 2 or not parts[0] or not parts[1] or "." not in parts[1]:
            raise ValueError("invalid email format")
        return v

    @field_validator("note")
    @classmethod
    def strip_note(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        return v or None


class InvitationCreateResponse(BaseModel):
    id: int
    url: str
    role: str
    email: str | None
    expires_at: datetime
    created_at: datetime


class InvitationItem(BaseModel):
    """Admin list item - no token or token hash."""

    id: int
    role: str
    email: str | None
    note: str | None
    status: InvitationStatus
    created_by: str | None
    used_by: str | None
    created_at: datetime
    expires_at: datetime
    used_at: datetime | None
    revoked_at: datetime | None


class InvitationListResponse(BaseModel):
    items: list[InvitationItem]
    total: int
    limit: int
    offset: int


class InvitationRevokeResponse(BaseModel):
    invitation: InvitationItem
