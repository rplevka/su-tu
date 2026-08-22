from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    app_name: str = "Users Service"
    app_version: str = "0.1.0"
    debug: bool = False

    database_url: str = "sqlite+aiosqlite:///./dev.db"
    database_url_sync: str = "sqlite:///./dev.db"

    secret_key: str = "change-me-in-production"
    access_token_expire_minutes: int = 30


settings = Settings()
