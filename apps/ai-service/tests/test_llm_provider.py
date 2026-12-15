import asyncio

import pytest

from app.core.config import get_settings
from app.core.llm_provider import (
    GeminiStructuredLLMProvider,
    LLMNotConfiguredError,
    LLMProviderError,
    MockStructuredLLMProvider,
    get_structured_llm_provider,
)
from app.services.resume_analyzer import LlmResumeAnalysisOutput


def _wrapped_resume(text: str) -> str:
    return f'<UNTRUSTED_RESUME_TEXT nonce="test">\n{text}\n</UNTRUSTED_RESUME_TEXT>'


@pytest.mark.asyncio
async def test_mock_provider_is_deterministic_and_grounded():
    provider = MockStructuredLLMProvider()
    resume = "Jane Doe\nPython developer with Redis and FastAPI\nBuilt project using PostgreSQL"
    parsed, provider_name, model_name = await provider.generate_structured(
        system_instruction="ignored",
        user_input=_wrapped_resume(resume),
        schema_model=LlmResumeAnalysisOutput,
    )
    assert provider_name == "mock"
    assert model_name == "deterministic-mock-v1"
    assert parsed.summary
    assert parsed.claims
    for claim in parsed.claims:
        assert claim.evidence_excerpt in resume

    parsed_again, _, _ = await provider.generate_structured(
        system_instruction="ignored",
        user_input=_wrapped_resume(resume),
        schema_model=LlmResumeAnalysisOutput,
    )
    assert parsed_again.model_dump() == parsed.model_dump()


def test_mock_provider_is_rejected_in_production(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("LLM_PRIMARY_PROVIDER", "mock")
    get_settings.cache_clear()
    try:
        with pytest.raises(LLMNotConfiguredError):
            get_structured_llm_provider()
    finally:
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_gemini_provider_retries_and_raises_without_leaking_prompts(monkeypatch):
    provider = GeminiStructuredLLMProvider(
        api_key="test-key",
        model="test-model",
        timeout_seconds=0.01,
        max_retries=1,
    )
    calls = {"count": 0}

    def failing_invoke(*_args, **_kwargs):
        calls["count"] += 1
        raise TimeoutError("simulated provider timeout")

    async def fast_sleep(_seconds: float) -> None:
        return None

    monkeypatch.setattr(provider, "_invoke", failing_invoke)
    monkeypatch.setattr(asyncio, "sleep", fast_sleep)

    with pytest.raises(LLMProviderError) as exc_info:
        await provider.generate_structured(
            system_instruction="secret system prompt",
            user_input="sensitive candidate answer",
            schema_model=LlmResumeAnalysisOutput,
        )

    assert calls["count"] == 2
    assert "secret system prompt" not in str(exc_info.value)
    assert "sensitive candidate answer" not in str(exc_info.value)
