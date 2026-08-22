import pytest

from app.core.security import hash_password, verify_password


def test_hash_password_returns_different_from_plain():
    plain = "mysecretpassword"
    hashed = hash_password(plain)
    assert hashed != plain


def test_verify_password_correct():
    plain = "mysecretpassword"
    hashed = hash_password(plain)
    assert verify_password(plain, hashed) is True


def test_verify_password_wrong():
    hashed = hash_password("correct_password")
    assert verify_password("wrong_password", hashed) is False


def test_hash_is_deterministic_but_unique():
    plain = "samepassword"
    h1 = hash_password(plain)
    h2 = hash_password(plain)
    # bcrypt uses salt so hashes differ
    assert h1 != h2
    assert verify_password(plain, h1)
    assert verify_password(plain, h2)
