import os
from uuid import uuid4
from fastapi.testclient import TestClient
from pydantic import BaseModel
import pytest

os.environ.setdefault(
    "INTERNAL_SERVICE_HMAC_SECRET", "pytest-internal-hmac-secret-123456"
)

from app.core.llm_provider import LLMNotConfiguredError
from app.main import app
from app.schemas.contracts import (
    AdaptiveFollowUpPayload,
    EvaluationRubricPayload,
    ExpectedAnswerPayload,
    InternalGenerateCompanyQuestionsRequest,
    InternalQuestionConceptSummary,
    InternalQuestionKbInput,
    InternalQuestionReportedInput,
    InternalQuestionResumeClaimInput,
    RubricCriterionPayload,
)
from app.services.question_intelligence import generate_company_question_set


def _make_base_kb_question(q_type: str = "CODING", domain: str = "dsa") -> InternalQuestionKbInput:
    return InternalQuestionKbInput(
        id=uuid4(),
        domainSlug=domain,
        questionType=q_type,
        prompt=f"Standard KB {q_type} prompt for {domain} optimization and complexity bounds.",
        expectedAnswer=ExpectedAnswerPayload(
            summary="Optimal invariant-preserving algorithm summary.",
            keyPoints=["Complexity bound", "Edge case handling"],
        ),
        evaluationRubric=EvaluationRubricPayload(
            maxScore=10.0,
            passingScore=6.0,
            criteria=[
                RubricCriterionPayload(
                    criterion="Algorithmic Correctness",
                    weight=1.0,
                    requiredSignals=["optimal time complexity"],
                )
            ],
        ),
        evidenceRequirements=["Prove correctness and state complexity."],
        adaptiveFollowUps=[
            AdaptiveFollowUpPayload(
                triggerCondition="IF_VAGUE",
                prompt="Trace the edge case on empty or duplicate inputs.",
            )
        ],
        contentOrigin="SOURCE_BACKED",
        sourceName="Synthetic CSE Sample Corpus",
        sourceUrl="https://example.edu/cse/kb-q1",
    )


@pytest.mark.asyncio
async def test_prioritizes_reported_questions_grounds_resume_and_covers_mandatory_topics():
    class FakeConfiguredGemini:
        async def generate_structured(
            self,
            *,
            system_instruction: str,
            user_input: str,
            schema_model: type[BaseModel],
            max_output_tokens: int = 4096,
        ):
            payload = {
                "questions": [
                    {
                        "question_category": "OUTPUT_BASED",
                        "prompt": "Given concurrent goroutines mutating a shared slice without a mutex, what output anomaly or race can happen?",
                        "expected_answer_summary": "Data race leads to lost appends or corrupted header.",
                        "key_points": ["Non-atomic len/cap update", "Use sync.Mutex or channels"],
                        "primary_criterion": "Concurrency Memory Model",
                        "required_signals": ["explains race condition"],
                        "evidence_requirements": ["Identify unsynchronized write hazard."],
                        "follow_up_if_vague": "How does Go race detector instrument memory accesses?",
                        "follow_up_if_strong": "When is atomic CAS preferable over a mutex?",
                        "topic_tags": ["concurrency-internals"],
                    }
                ]
            }
            return schema_model.model_validate(payload), "gemini", "gemini-mock"

    req = InternalGenerateCompanyQuestionsRequest(
        requestId=uuid4(),
        companyName="Acme Cloud Systems (Synthetic)",
        roleTitle="Backend Systems Engineer",
        roundType="SYSTEM_DESIGN",
        jobDescriptionText="Design durable Postgres transactional outbox systems and low-latency APIs.",
        jdFocusAreas=["Outbox Reliability", "PostgreSQL MVCC"],
        resumeSummary="Built high-throughput telemetry collector in Go and PostgreSQL.",
        resumeClaims=[
            InternalQuestionResumeClaimInput(
                id=uuid4(),
                claimType="PROJECT",
                sourceType="EXPLICITLY_STATED",
                statement="Built distributed telemetry worker in Go processing 15k events/s.",
                evidenceExcerpt="Engineered Go telemetry worker handling 15,000 events/s using PostgreSQL COPY.",
                technicalConcepts=["Go Concurrency", "PostgreSQL"],
                probingAngles=["How did you prevent out-of-memory queues during database slowdowns?"],
                verificationPriority="HIGH",
            )
        ],
        reportedQuestions=[
            InternalQuestionReportedInput(
                id=uuid4(),
                questionText="How does Acme Cloud prevent duplicate webhook delivery on outbox retries?",
                questionCategory="SYSTEM_DESIGN",
                provenanceType="CANDIDATE_REPORTED",
                sourceUrl="https://community-reports.example.edu/acme/exp-1",
                sourceTitle="Candidate Report: Acme Backend Loop (Synthetic)",
                publicationDate="2026-11-01T00:00:00Z",
                reportedInterviewDate="2026-10-18T00:00:00Z",
                reliabilityTier="LOW",
                confidenceScore=0.55,
                kbDomainHints=["dbms"],
            )
        ],
        kbQuestions=[_make_base_kb_question("CODING", "dsa")],
        kbConcepts=[
            InternalQuestionConceptSummary(
                slug="mvcc-locks",
                title="PostgreSQL MVCC",
                definition="Multi-version concurrency control avoids read/write blocking.",
                misconceptions=["Readers never pay visibility-check overhead under bloat."],
            )
        ],
        mandatoryTopics=["jd-requirements", "resume-projects", "concurrency-internals"],
        targetQuestionCount=5,
        targetDurationSec=2400,
        preferReportedQuestions=True,
        includeAiSynthesis=True,
    )

    resp = await generate_company_question_set(req, llm_provider=FakeConfiguredGemini())

    assert resp.llmSynthesisUsed is True
    assert resp.llmProviderUsed == "gemini"

    classifications = [q.sourceClassification for q in resp.questions]
    # 1. Reported question placed first with intact genuine attribution
    assert resp.questions[0].sourceClassification == "REPORTED_COMPANY_QUESTION"
    assert resp.questions[0].sourceReference.sourceUrl == "https://community-reports.example.edu/acme/exp-1"

    # 2. Resume project question grounded to explicit excerpt
    assert "RESUME_PROJECT_QUESTION" in classifications
    proj_q = next(q for q in resp.questions if q.sourceClassification == "RESUME_PROJECT_QUESTION")
    assert proj_q.questionCategory == "PROJECT_BASED"
    assert proj_q.sourceReference.resumeEvidenceExcerpt is not None

    # 3. AI-synthesized question NEVER carries real URLs/dates and is UNVERIFIED
    ai_qs = [q for q in resp.questions if q.sourceClassification == "AI_GENERATED_SUGGESTION"]
    assert len(ai_qs) == 1
    assert ai_qs[0].reliabilityTier == "UNVERIFIED"
    assert ai_qs[0].sourceReference.sourceUrl is None
    assert ai_qs[0].sourceReference.publicationDate is None

    # 4. All mandatory topics covered
    all_tags = {t for q in resp.questions for t in q.topicTags}
    assert {"jd-requirements", "resume-projects", "concurrency-internals"}.issubset(all_tags)


@pytest.mark.asyncio
async def test_sparse_company_evidence_activates_transparent_fallback_and_unconfigured_gemini():
    class UnconfiguredLlm:
        async def generate_structured(self, **kwargs):
            raise LLMNotConfiguredError("GEMINI_API_KEY is not configured")

    req = InternalGenerateCompanyQuestionsRequest(
        requestId=uuid4(),
        companyName="Stealth Startup (Synthetic)",
        roleTitle="Platform Engineer",
        reportedQuestions=[],  # No company-specific reported questions!
        kbQuestions=[_make_base_kb_question("CODING", "dsa"), _make_base_kb_question("DEBUGGING", "os")],
        mandatoryTopics=["core-cs-fundamentals", "distributed-locks"],
        targetQuestionCount=3,
        includeAiSynthesis=True,
    )

    resp = await generate_company_question_set(req, llm_provider=UnconfiguredLlm())

    assert resp.usedFallbackStrategy is True
    assert resp.fallbackReason is not None
    assert resp.llmSynthesisUsed is False
    assert "GEMINI_API_KEY" in resp.llmStatusNote
    assert any(q.sourceClassification == "STANDARD_ROLE_FALLBACK" and q.isFallback for q in resp.questions)

    # Mandatory topics must never be skipped even with no Gemini & no company data
    all_tags = {t for q in resp.questions for t in q.topicTags}
    assert {"core-cs-fundamentals", "distributed-locks"}.issubset(all_tags)


def test_internal_generate_questions_requires_hmac():
    client = TestClient(app)
    resp = client.post(
        "/internal/v1/company/questions/generate",
        json={
            "requestId": str(uuid4()),
            "companyName": "Acme Cloud",
            "roleTitle": "Backend Engineer",
        },
    )
    assert resp.status_code in (401, 403)
