import pytest
from pydantic import ValidationError

from app.schemas.user import UserCreate, UserUpdate

VALID_PASSWORD = "SecurePass123!"


def test_user_create_valid():
    data = UserCreate(email="user@example.com", username="testuser", password=VALID_PASSWORD)
    assert data.email == "user@example.com"
    assert data.username == "testuser"


def test_user_create_invalid_email():
    with pytest.raises(ValidationError):
        UserCreate(email="not-an-email", username="testuser", password=VALID_PASSWORD)


def test_user_create_short_password():
    with pytest.raises(ValidationError):
        UserCreate(email="user@example.com", username="testuser", password="short")


def test_user_create_short_username():
    with pytest.raises(ValidationError):
        UserCreate(email="user@example.com", username="ab", password=VALID_PASSWORD)


def test_user_update_partial():
    data = UserUpdate(full_name="New Name")
    assert data.full_name == "New Name"
    assert data.email is None
    assert data.password is None


def test_user_update_empty_is_valid():
    data = UserUpdate()
    assert data.email is None
