import asyncio
from typing import Protocol, TypeVar
from google import genai
from pydantic import BaseModel
from app.core.config import get_settings

T = TypeVar("T", bound=BaseModel)


class LLMNotConfiguredError(RuntimeError):
    """Raised when the configured LLM provider lacks credentials."""


class StructuredLLMProvider(Protocol):
    async def generate_structured(
        self,
        *,
        system_instruction: str,
        user_input: str,
        schema_model: type[T],
        max_output_tokens: int = 4096,
    ) -> tuple[T, str, str]:
        """Return (parsed_model, provider_name, model_name)."""
        ...


class GeminiStructuredLLMProvider:
    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        user_input: str,
        schema_model: type[T],
        max_output_tokens: int = 4096,
    ) -> tuple[T, str, str]:
        if not self._api_key.strip():
            raise LLMNotConfiguredError(
                "GEMINI_API_KEY is not configured; cannot run Gemini resume analysis"
            )

        def _invoke() -> str:
            client = genai.Client(api_key=self._api_key)
            interaction = client.interactions.create(
                model=self._model,
                system_instruction=system_instruction,
                input=user_input,
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": schema_model.model_json_schema(),
                },
                generation_config={"max_output_tokens": max_output_tokens},
            )
            return interaction.output_text or ""

        raw_json = await asyncio.to_thread(_invoke)
        parsed = schema_model.model_validate_json(raw_json)
        return parsed, "gemini", self._model


def get_structured_llm_provider() -> StructuredLLMProvider:
    settings = get_settings()
    provider = settings.llm_primary_provider.lower().strip()
    if provider == "gemini":
        return GeminiStructuredLLMProvider(
            api_key=settings.gemini_api_key,
            model=settings.gemini_resume_model,
        )
    raise LLMNotConfiguredError(
        f"Unsupported or unconfigured LLM_PRIMARY_PROVIDER: {settings.llm_primary_provider}"
    )
