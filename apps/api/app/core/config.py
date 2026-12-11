"""Application settings (§8, §12, §15)."""

from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # app
    env: str = "development"
    secret_key: str = "change-me-in-production-use-openssl-rand-hex-32"
    cors_origins: str = "http://localhost:5173,http://localhost:19006"

    # db (§14 - PostGIS)
    database_url: str = "postgresql+asyncpg://su_tu:su_tu_dev_password@localhost:5432/su_tu"

    # redis (§7 - cache + rate limit)
    redis_url: str = "redis://localhost:6379/0"

    # auth (§12)
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = 15
    jwt_refresh_token_expire_days: int = 30

    # registration (§12) - invite mode requires an invitation token to register
    registration_mode: Literal["open", "invite"] = "open"
    # public web origin, used to build invite links
    public_web_url: str = "http://localhost:15173"

    # validation (§11)
    # defaults used when category has no override; categories table is source of truth per §5
    default_radius_m_soutok: int = 50
    default_radius_m_pramen: int = 30
    max_accuracy_m: int = 50
    max_age_seconds: int = 300

    # observability (§16) - Telegram bot for alerts, empty means disabled fail-open
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""

    # logging v1 (§16) - optional, default info. Choice is documented here
    # so .env.example needs no change. Accepted: debug, info, warning, error.
    log_level: str = "info"

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
