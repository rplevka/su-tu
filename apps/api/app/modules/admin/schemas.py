"""Admin users and submissions schemas."""

from pydantic import BaseModel


class AdminUserPatchRequest(BaseModel):
    """PATCH /admin/users/{id} - activate or deactivate an account."""

    is_active: bool
