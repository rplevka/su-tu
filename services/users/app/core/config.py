from typing import Any
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    app_name: str = "Users Service"
    app_version: str = "0.1.0"
    debug: bool = False

    database_url: str = "sqlite+aiosqlite:///./dev.db"
    database_url_sync: str = "sqlite:///./dev.db"

    secret_key: str = ""
    access_token_expire_minutes: int = 30

    cors_origins: list[str] = ["http://localhost:3000"]

    @model_validator(mode="after")
    def validate_secret_key(self) -> "Settings":
        if not self.secret_key:
            raise ValueError("SECRET_KEY must be set")
        return self


settings = Settings()
