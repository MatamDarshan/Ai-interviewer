import asyncio
import random
import re
from typing import Protocol, TypeVar
from google import genai
from pydantic import BaseModel
from app.core.config import get_settings
from app.core.logging import get_logger

T = TypeVar("T", bound=BaseModel)

logger = get_logger("llm_provider")


class LLMNotConfiguredError(RuntimeError):
    """Raised when the configured LLM provider lacks credentials."""


class LLMProviderError(RuntimeError):
    """Raised when a configured LLM provider repeatedly fails."""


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
    def __init__(
        self,
        api_key: str,
        model: str,
        timeout_seconds: float = 60.0,
        max_retries: int = 2,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries

    def _invoke(self, system_instruction: str, user_input: str, schema_model: type[T], max_output_tokens: int) -> str:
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
                "GEMINI_API_KEY is not configured; cannot run Gemini AI analysis"
            )

        last_error: Exception | None = None
        for attempt in range(self._max_retries + 1):
            try:
                raw_json = await asyncio.wait_for(
                    asyncio.to_thread(
                        self._invoke,
                        system_instruction,
                        user_input,
                        schema_model,
                        max_output_tokens,
                    ),
                    timeout=self._timeout_seconds,
                )
                parsed = schema_model.model_validate_json(raw_json)
                return parsed, "gemini", self._model
            except LLMNotConfiguredError:
                raise
            except Exception as exc:  # network, timeout, rate limit, malformed JSON
                last_error = exc
                logger.warning(
                    "llm_request_failed",
                    provider="gemini",
                    model=self._model,
                    attempt=attempt + 1,
                    max_attempts=self._max_retries + 1,
                    error_type=type(exc).__name__,
                )
                if attempt < self._max_retries:
                    # Bounded exponential backoff with jitter; never logs prompts.
                    delay = min(2.0**attempt, 8.0) + random.uniform(0.0, 0.25)
                    await asyncio.sleep(delay)
                    continue
                break

        raise LLMProviderError(
            f"Gemini request failed after {self._max_retries + 1} attempt(s): "
            f"{type(last_error).__name__}"
        )


_RESUME_BLOCK_RE = re.compile(
    r"<UNTRUSTED_RESUME_TEXT[^>]*>\s*(.*?)\s*</UNTRUSTED_RESUME_TEXT>",
    re.DOTALL,
)
_KNOWN_LANGUAGES = (
    "Python",
    "Java",
    "JavaScript",
    "TypeScript",
    "C++",
    "C#",
    "C",
    "Go",
    "Rust",
    "SQL",
)
_KNOWN_SKILLS = (
    "Python",
    "Java",
    "JavaScript",
    "TypeScript",
    "React",
    "Node",
    "Express",
    "FastAPI",
    "Django",
    "SQL",
    "PostgreSQL",
    "Redis",
    "Docker",
    "Kubernetes",
    "AWS",
    "GCP",
    "Azure",
    "Git",
    "Linux",
    "REST",
    "GraphQL",
    "Machine Learning",
)


class MockStructuredLLMProvider:
    """Deterministic, offline stand-in used for demos and CI.

    It never claims to be a real model: callers receive provider ``mock`` and a
    ``deterministic-mock-v1`` model name. Outputs are derived only from the
    supplied prompt text so the end-to-end flow is reproducible without keys.
    """

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        user_input: str,
        schema_model: type[T],
        max_output_tokens: int = 4096,
    ) -> tuple[T, str, str]:
        del system_instruction, max_output_tokens
        payload = self._build_payload(schema_model.__name__, user_input)
        parsed = schema_model.model_validate(payload)
        return parsed, "mock", "deterministic-mock-v1"

    def _build_payload(self, schema_name: str, user_input: str) -> dict:
        if schema_name == "LlmResumeAnalysisOutput":
            return self._resume_payload(user_input)
        if schema_name == "_LlmQuestionBatch":
            return self._question_batch_payload(user_input)
        if schema_name == "_LlmPhrasedOutput":
            return self._phrased_payload(user_input)
        if schema_name == "_LlmEvaluationOutput":
            return self._evaluation_payload(user_input)
        if schema_name == "_LlmReportSynthesis":
            return self._report_payload(user_input)
        raise LLMNotConfiguredError(
            f"Mock provider has no deterministic output for schema {schema_name}"
        )

    @staticmethod
    def _resume_text(user_input: str) -> str:
        match = _RESUME_BLOCK_RE.search(user_input)
        return (match.group(1) if match else user_input).strip()

    def _resume_payload(self, user_input: str) -> dict:
        text = self._resume_text(user_input)
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        summary_source = " ".join(lines[:3]) or "Offline deterministic resume analysis."
        languages = [lang for lang in _KNOWN_LANGUAGES if re.search(rf"\b{re.escape(lang)}\b", text, re.I)]
        skills = [skill for skill in _KNOWN_SKILLS if re.search(rf"\b{re.escape(skill)}\b", text, re.I)]
        evidence_lines = [line for line in lines if len(line) >= 8][:8]
        if not evidence_lines:
            evidence_lines = [text[:200] or "Resume content available."]

        def evidence_item(line: str) -> dict:
            return {
                "label": line[:80],
                "detail": line[:240],
                "evidence_excerpt": line[:400],
                "confidence": 0.55,
            }

        project_lines = [line for line in evidence_lines if "project" in line.lower()]
        experience_lines = [
            line
            for line in evidence_lines
            if re.search(r"(experience|engineer|developer|intern|20\d{2})", line, re.I)
        ]
        claims = []
        for line in evidence_lines[:6]:
            claims.append(
                {
                    "claim_type": "PROJECT" if "project" in line.lower() else "SKILL",
                    "source_type": "EXPLICITLY_STATED",
                    "statement": line[:240],
                    "evidence_excerpt": line[:400],
                    "confidence_score": 0.55,
                    "technical_concepts": [],
                    "verification_priority": "MEDIUM",
                    "probing_angles": ["Ask for concrete implementation details and trade-offs."],
                }
            )

        return {
            "summary": summary_source[:1000],
            "explicit_data": {
                "education": [],
                "skills": [evidence_item(skill) for skill in skills[:8]],
                "programming_languages": [evidence_item(lang) for lang in languages[:8]],
                "experience": [evidence_item(line) for line in experience_lines[:4]],
                "projects": [
                    {
                        "name": line[:60],
                        "summary": line[:240],
                        "technologies": skills[:4],
                        "technical_concepts_explicit": [],
                        "technical_concepts_inferred": [],
                        "evidence_excerpt": line[:400],
                        "confidence": 0.55,
                    }
                    for line in project_lines[:3]
                ],
                "technologies": [evidence_item(skill) for skill in skills[:8]],
                "certifications": [],
                "achievements": [],
            },
            "inferred_insights": [],
            "claims": claims,
        }

    def _question_batch_payload(self, user_input: str) -> dict:
        topics_match = re.search(r"Uncovered mandatory topics:\s*(\[[^\]]*\])", user_input)
        topics = (
            re.findall(r"['\"]([^'\"]+)['\"]", topics_match.group(1))
            if topics_match
            else []
        )
        topics = topics[:2] or ["core-cs-fundamentals"]
        questions = []
        for topic in topics:
            prompt = (
                f"Offline demo question about {topic}: explain the core invariants, "
                f"failure modes, and trade-offs you would evaluate in production."
            )
            questions.append(
                {
                    "question_category": "CONCEPTUAL",
                    "prompt": prompt,
                    "expected_answer_summary": (
                        f"A structured answer covering {topic} invariants, failure modes, and trade-offs."
                    ),
                    "key_points": [f"{topic} invariants", "failure modes", "trade-offs"],
                    "primary_criterion": f"{topic} correctness and depth",
                    "required_signals": [topic, "trade-offs"],
                    "evidence_requirements": ["Explain the reasoning with concrete examples."],
                    "follow_up_if_vague": f"Which specific {topic} failure mode is hardest to detect?",
                    "follow_up_if_strong": f"How would you validate {topic} under partial failure?",
                    "topic_tags": [topic],
                }
            )
        return {"questions": questions}

    @staticmethod
    def _phrased_payload(user_input: str) -> dict:
        match = re.search(r"Base Prompt:\s*(.+)", user_input)
        prompt = match.group(1).strip() if match else "Walk me through your approach to this problem."
        return {"phrased_prompt": prompt[:2000]}

    def _evaluation_payload(self, user_input: str) -> dict:
        criteria = re.findall(
            r"[\"']criterion[\"']\s*:\s*[\"']([^\"']+)[\"']", user_input
        ) or ["General technical correctness"]
        answer_match = re.search(r"Answer Text:\s*(.*?)\n\nCode", user_input, re.DOTALL)
        answer = (answer_match.group(1) if answer_match else user_input).strip()
        excerpt = next((line.strip() for line in answer.splitlines() if line.strip()), "")[:300]
        return {
            "technical_correctness_and_depth": 0.65,
            "explanation_and_reasoning": 0.65,
            "practical_application": 0.6,
            "problem_solving_approach": 0.6,
            "criteria_scores": [
                {
                    "criterion": criterion,
                    "awarded_ratio": 0.65,
                    "reasoning": "Deterministic mock assessment grounded in the submitted answer.",
                    "matched_signals": [],
                    "missing_signals": [],
                    "verbatim_evidence_excerpt": excerpt or None,
                }
                for criterion in criteria
            ],
            "red_flags_triggered": [],
            "recommended_action": "ADVANCE",
            "feedback_summary": (
                "Offline deterministic mock evaluation. Review the rubric breakdown and "
                "replace with a real provider for graded assessments."
            ),
        }

    @staticmethod
    def _report_payload(user_input: str) -> dict:
        first_line = next(
            (line.strip() for line in user_input.splitlines() if line.strip()),
            "Interview report",
        )
        return {
            "executive_summary": (
                f"Offline deterministic mock report synthesis. {first_line[:400]}"
            ),
            "ai_insights": [
                "Deterministic mock synthesis; no external model was called.",
                "Scores and evidence remain anchored to the recorded rubric data.",
            ],
            "improvement_areas": [],
            "company_role_gaps": [],
            "recommended_learning_topics": [],
        }


def get_structured_llm_provider() -> StructuredLLMProvider:
    settings = get_settings()
    provider = settings.llm_primary_provider.lower().strip()
    if provider == "mock":
        if settings.app_env.lower() == "production":
            raise LLMNotConfiguredError(
                "Deterministic mock LLM provider is disabled in production"
            )
        return MockStructuredLLMProvider()
    if provider == "gemini":
        return GeminiStructuredLLMProvider(
            api_key=settings.gemini_api_key,
            model=settings.gemini_resume_model,
            timeout_seconds=settings.llm_request_timeout_seconds,
            max_retries=settings.llm_max_retries,
        )
    raise LLMNotConfiguredError(
        f"Unsupported or unconfigured LLM_PRIMARY_PROVIDER: {settings.llm_primary_provider}"
    )
