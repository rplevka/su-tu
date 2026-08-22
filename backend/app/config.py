from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = Field(
        default="sqlite:///./app.db",
        alias="DATABASE_URL",
    )
    db_host: str | None = Field(default=None, alias="DB_HOST")
    db_port: int = Field(default=5432, alias="DB_PORT")
    db_name: str = Field(default="geocaching", alias="DB_NAME")
    db_user: str = Field(default="geocaching", alias="DB_USER")
    db_password: str = Field(default="geocaching", alias="DB_PASSWORD")
    secret_key: str = Field(
        default="development-secret-key-change-in-production",
        alias="SECRET_KEY",
        min_length=16,
    )
    algorithm: str = Field(default="HS256", alias="ALGORITHM")
    access_token_expire_minutes: int = Field(default=30, alias="ACCESS_TOKEN_EXPIRE_MINUTES")
    upload_dir: Path = Field(default=Path("uploads"), alias="UPLOAD_DIR")

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        populate_by_name=True,
        extra="ignore",
        case_sensitive=False,
    )

    @property
    def resolved_database_url(self) -> str:
        if self.db_host and self.database_url == "sqlite:///./app.db":
            return (
                "postgresql://"
                f"{self.db_user}:{self.db_password}@{self.db_host}:{self.db_port}/{self.db_name}"
            )
        return self.database_url

    @property
    def async_database_url(self) -> str:
        if self.resolved_database_url.startswith("postgresql://"):
            return self.resolved_database_url.replace("postgresql://", "postgresql+asyncpg://", 1)
        if self.resolved_database_url.startswith("sqlite:///"):
            return self.resolved_database_url.replace("sqlite:///", "sqlite+aiosqlite:///", 1)
        if self.resolved_database_url == "sqlite://":
            return "sqlite+aiosqlite://"
        return self.resolved_database_url

    @property
    def sync_database_url(self) -> str:
        if self.resolved_database_url.startswith("postgresql+asyncpg://"):
            return self.resolved_database_url.replace("postgresql+asyncpg://", "postgresql://", 1)
        if self.resolved_database_url.startswith("sqlite+aiosqlite:///"):
            return self.resolved_database_url.replace("sqlite+aiosqlite:///", "sqlite:///", 1)
        if self.resolved_database_url == "sqlite+aiosqlite://":
            return "sqlite://"
        return self.resolved_database_url


@lru_cache
def get_settings() -> Settings:
    return Settings()
