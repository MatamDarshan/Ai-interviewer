from functools import lru_cache
from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV_PATH = Path(__file__).resolve().parents[4] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_PATH),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = Field(default="development", alias="APP_ENV")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")
    ai_service_port: int = Field(default=8100, alias="AI_SERVICE_PORT")
    qdrant_url: str = Field(default="http://localhost:6333", alias="QDRANT_URL")
    qdrant_api_key: str = Field(default="", alias="QDRANT_API_KEY")
    internal_service_hmac_secret: str = Field(
        ..., min_length=16, alias="INTERNAL_SERVICE_HMAC_SECRET"
    )
    llm_primary_provider: str = Field(default="gemini", alias="LLM_PRIMARY_PROVIDER")
    gemini_api_key: str = Field(default="", alias="GEMINI_API_KEY")
    gemini_resume_model: str = Field(
        default="gemini-4-hydrogen", alias="GEMINI_RESUME_MODEL"
    )
    llm_request_timeout_seconds: float = Field(
        default=60.0, gt=0, alias="LLM_REQUEST_TIMEOUT_SECONDS"
    )
    llm_max_retries: int = Field(default=2, ge=0, le=5, alias="LLM_MAX_RETRIES")
    embedding_model: str = Field(
        default="sentence-transformers/all-MiniLM-L6-v2", alias="EMBEDDING_MODEL"
    )
    embedding_dim: int = Field(default=384, alias="EMBEDDING_DIM")
    kb_qdrant_collection: str = Field(
        default="cse_kb_v1_minilm_384", alias="KB_QDRANT_COLLECTION"
    )
    kb_reranker_mode: str = Field(default="lexical", alias="KB_RERANKER_MODE")
    kb_reranker_model: str = Field(
        default="Xenova/ms-marco-MiniLM-L-6-v2", alias="KB_RERANKER_MODEL"
    )
    company_search_provider: str = Field(
        default="none", alias="COMPANY_SEARCH_PROVIDER"
    )
    company_search_api_key: str = Field(
        default="", alias="COMPANY_SEARCH_API_KEY"
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
