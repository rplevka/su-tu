from pydantic import BaseModel, EmailStr


class RegisterPayload(BaseModel):
    email: EmailStr
    password: str


class LoginPayload(BaseModel):
    email: EmailStr
    password: str


class RefreshPayload(BaseModel):
    refreshToken: str


class AcceptInvitePayload(BaseModel):
    token: str
    displayName: str
    password: str


class UserAuthResponse(BaseModel):
    id: str
    email: EmailStr
    displayName: str


class AuthResponse(BaseModel):
    user: UserAuthResponse
    token: str
    refreshToken: str
