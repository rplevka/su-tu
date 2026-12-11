"""Auth schemas - validation per §12, §13.1, §8.4."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class RegisterRequest(BaseModel):
    email: str = Field(..., description="User email")
    password: str = Field(..., min_length=8, max_length=128, description="Password >=8")
    display_name: str = Field(..., min_length=1, max_length=100, description="Display name")
    invite_token: str | None = Field(
        None, max_length=1024, description="Invitation token, required in invite mode"
    )

    @field_validator("invite_token")
    @classmethod
    def strip_invite_token(cls, v: str | None) -> str | None:
        """Trim whitespace; blank becomes None so it counts as absent."""
        if v is None:
            return None
        v = v.strip()
        return v or None

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        v = v.strip().lower()
        # simple RFC-ish check without email-validator dep (§12 email format)
        if "@" not in v or "." not in v.split("@")[-1]:
            raise ValueError("invalid email format")
        if " " in v:
            raise ValueError("invalid email format")
        # stricter regex-like: must contain @ and non-empty parts
        parts = v.split("@")
        if len(parts) != 2 or not parts[0] or not parts[1] or "." not in parts[1]:
            raise ValueError("invalid email format")
        return v

    @field_validator("display_name")
    @classmethod
    def strip_display(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("display_name must not be empty")
        return v


class LoginRequest(BaseModel):
    email: str = Field(..., description="User email")
    password: str = Field(..., min_length=1, description="Password")

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        return v.strip().lower()


class RefreshRequest(BaseModel):
    refresh: str | None = Field(None, description="Refresh token")
    refresh_token: str | None = Field(None, description="Alias for refresh")

    def get_token(self) -> str | None:
        return self.refresh or self.refresh_token

    @field_validator("refresh", "refresh_token")
    @classmethod
    def strip_token(cls, v: str | None) -> str | None:
        if v is not None:
            v = v.strip()
            if not v:
                return None
        return v


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    # aliases for spec compatibility: spec says {access,refresh} (§13.1)
    # we expose both via model_dump, but also include duplicate keys via router

    # for convenience, allow dict-like access to "access"/"refresh"
    def model_dump_with_aliases(self) -> dict[str, Any]:
        d = self.model_dump()
        d["access"] = self.access_token
        d["refresh"] = self.refresh_token
        return d


class UserResponse(BaseModel):
    id: int
    email: str
    display_name: str
    role: str
    created_at: datetime

    model_config = {"from_attributes": True}


class RegistrationConfigResponse(BaseModel):
    """Public auth config (§12 public auth config)."""

    registration_mode: Literal["open", "invite"]


class InvitationValidateRequest(BaseModel):
    """Public invitation validation body. The token never appears in the URL."""

    token: str = Field(..., max_length=1024, description="Raw invitation token")

    @field_validator("token")
    @classmethod
    def strip_token(cls, v: str) -> str:
        return v.strip()


class InvitationValidateResponse(BaseModel):
    """Validation result. Role is deliberately absent (§12)."""

    valid: bool
    reason: str | None = None
    email: str | None = None
    expires_at: datetime | None = None
