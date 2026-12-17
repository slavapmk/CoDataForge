from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[2] / ".env", env_prefix="CDF_")

    database_url: str = "postgresql+psycopg://codataforge:change-me@db:5432/codataforge"
    cookie_secure: bool = True
    session_days: int = 30
    registration_enabled: bool = True
    bootstrap_admin_enabled: bool = True
    trusted_proxy_ips: str = ""


settings = Settings()
