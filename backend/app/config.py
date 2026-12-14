from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str
    redis_url: str = "redis://localhost:6379/0"
    s3_endpoint_url: str = "http://localhost:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin123"
    s3_bucket: str = "construction-media"
    
    gemini_api_key: str = ""
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    ai_model: str = "gemini-3.6-flash"
    # Used when the main model is overloaded or unavailable.
    ai_fallback_model: str = "gemini-3.5-flash"
    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_small_model: str = "openai/gpt-oss-20b"
    max_upload_mb: int = 100

    # Browser origins allowed to call the API. Override in .env as a JSON
    # list, e.g. CORS_ORIGINS=["http://localhost:3200"].
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://localhost:3200",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:3200",
    ]

    # Run `alembic upgrade head` when the API starts. Turn off where
    # migrations run as a separate deploy step (see MIGRATIONS.md).
    run_migrations_on_startup: bool = True

    # Public address of the web app, used for links in emails.
    app_base_url: str = "http://localhost:3200"

    # --- Authentication -------------------------------------------------
    # Signs session tokens. Set a long random value in .env; if it is empty a
    # random one is generated at start-up and everyone is signed out on restart.
    jwt_secret: str = ""
    access_token_minutes: int = 12 * 60
    auth_cookie_name: str = "bp_session"
    # True when the site is served over HTTPS.
    auth_cookie_secure: bool = False

    # The super admin account is created and kept in sync with these values
    # by the start-up migration. It cannot be created or edited in the app.
    superadmin_email: str = ""
    superadmin_password: str = ""
    superadmin_name: str = "Super Admin"

    # --- Outgoing email (vendor orders) ---------------------------------
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    # STARTTLS on a plain connection (port 587) or implicit TLS (port 465).
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False
    mail_from: str = ""
    mail_from_name: str = "BuildPulse"

    # Start warning about a material order this many days before its
    # order-by date.
    order_reminder_days: int = 7

    # Daily summary defaults; admins change these in the app.
    digest_default_time: str = "07:00"
    digest_default_timezone: str = "UTC"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
