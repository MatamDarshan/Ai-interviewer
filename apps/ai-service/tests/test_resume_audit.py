import io
import json
import os
from uuid import uuid4
import fitz
import pytest
from docx import Document
from fastapi.testclient import TestClient

os.environ.setdefault(
    "INTERNAL_SERVICE_HMAC_SECRET", "pytest-internal-hmac-secret-123456"
)

from app.core.config import get_settings
from app.core.llm_provider import GeminiStructuredLLMProvider, LLMNotConfiguredError
from app.main import create_app
from app.services.resume_analyzer import LlmResumeAnalysisOutput, analyze_resume_text
from app.services.resume_extractor import extract_docx_text, extract_pdf_text

SYNTHETIC_RESUME_LINES = [
    "Alex Mercer (Synthetic Candidate)",
    "Education: B.S. in Computer Science, Example Institute of Technology, 2022",
    "Programming Languages: Python, TypeScript, Go",
    "Skills: Distributed Caching, SQL Query Tuning, REST API Design",
    "Technologies: PostgreSQL, Redis, Docker, Apache Kafka",
    "Experience: Backend Engineer at Northwind Cloud Systems (2022 - 2025) - Built multi-tenant billing APIs in TypeScript and PostgreSQL.",
    "Project: Telemetry Ingestion Pipeline - Designed an event-driven metrics collector using Go, Apache Kafka, and Redis with idempotent consumers.",
    "Certifications: Certified Cloud Developer Associate",
    "Achievements: Reduced p99 query latency by 42% through composite B-tree indexing.",
]


def build_synthetic_pdf() -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_textbox(
        fitz.Rect(50, 50, 560, 740),
        "\n".join(SYNTHETIC_RESUME_LINES),
        fontsize=10,
    )
    data = doc.tobytes()
    doc.close()
    return data


def build_synthetic_docx() -> bytes:
    doc = Document()
    for line in SYNTHETIC_RESUME_LINES[:6]:
        doc.add_paragraph(line)
    table = doc.add_table(rows=3, cols=2)
    table.cell(0, 0).text = "Project"
    table.cell(0, 1).text = SYNTHETIC_RESUME_LINES[6].replace("Project: ", "")
    table.cell(1, 0).text = "Certifications"
    table.cell(1, 1).text = SYNTHETIC_RESUME_LINES[7].replace("Certifications: ", "")
    table.cell(2, 0).text = "Achievements"
    table.cell(2, 1).text = SYNTHETIC_RESUME_LINES[8].replace("Achievements: ", "")
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


@pytest.mark.asyncio
async def test_synthetic_pdf_and_docx_extraction_and_explicit_vs_inferred_separation():
    pdf_text = extract_pdf_text(build_synthetic_pdf())
    docx_text = extract_docx_text(build_synthetic_docx())

    for expected in [
        "Example Institute of Technology",
        "Python, TypeScript, Go",
        "Distributed Caching",
        "Northwind Cloud Systems",
        "Telemetry Ingestion Pipeline",
        "Certified Cloud Developer Associate",
        "42%",
    ]:
        assert expected in pdf_text
        assert expected in docx_text

    class DeterministicAuditProvider:
        async def generate_structured(
            self, *, system_instruction, user_input, schema_model, max_output_tokens=4096
        ):
            payload = LlmResumeAnalysisOutput.model_validate(
                {
                    "summary": "Backend engineer with TypeScript, Go, PostgreSQL, and Kafka experience.",
                    "explicit_data": {
                        "education": [
                            {
                                "label": "B.S. in Computer Science, Example Institute of Technology (2022)",
                                "evidence_excerpt": "B.S. in Computer Science, Example Institute of Technology, 2022",
                                "confidence": 0.99,
                            }
                        ],
                        "skills": [
                            {
                                "label": "Distributed Caching",
                                "evidence_excerpt": "Distributed Caching, SQL Query Tuning, REST API Design",
                                "confidence": 0.97,
                            }
                        ],
                        "programming_languages": [
                            {
                                "label": "Go",
                                "evidence_excerpt": "Programming Languages: Python, TypeScript, Go",
                                "confidence": 0.99,
                            }
                        ],
                        "experience": [
                            {
                                "label": "Backend Engineer at Northwind Cloud Systems (2022 - 2025)",
                                "evidence_excerpt": "Backend Engineer at Northwind Cloud Systems (2022 - 2025)",
                                "confidence": 0.98,
                            }
                        ],
                        "projects": [
                            {
                                "name": "Telemetry Ingestion Pipeline",
                                "summary": "Event-driven metrics collector with idempotent consumers.",
                                "technologies": ["Go", "Apache Kafka", "Redis"],
                                "technical_concepts_explicit": ["Idempotent Consumers", "Event-Driven Architecture"],
                                "technical_concepts_inferred": [
                                    {
                                        "concept": "At-Least-Once Delivery Semantics",
                                        "rationale": "Idempotent consumers typically mitigate duplicate delivery in Kafka pipelines.",
                                        "confidence": 0.81,
                                    }
                                ],
                                "evidence_excerpt": "Telemetry Ingestion Pipeline - Designed an event-driven metrics collector using Go, Apache Kafka, and Redis with idempotent consumers.",
                                "confidence": 0.97,
                            }
                        ],
                        "technologies": [
                            {
                                "label": "PostgreSQL",
                                "evidence_excerpt": "PostgreSQL, Redis, Docker, Apache Kafka",
                                "confidence": 0.99,
                            }
                        ],
                        "certifications": [
                            {
                                "label": "Certified Cloud Developer Associate",
                                "evidence_excerpt": "Certified Cloud Developer Associate",
                                "confidence": 0.98,
                            }
                        ],
                        "achievements": [
                            {
                                "label": "Reduced p99 query latency by 42%",
                                "evidence_excerpt": "Reduced p99 query latency by 42% through composite B-tree indexing.",
                                "confidence": 0.97,
                            }
                        ],
                    },
                    "inferred_insights": [
                        {
                            "concept": "Database Query Plan Optimization",
                            "category": "DBMS",
                            "rationale": "Composite B-tree indexing for p99 reduction implies query plan analysis.",
                            "evidence_excerpt": "Reduced p99 query latency by 42% through composite B-tree indexing.",
                            "confidence": 0.78,
                        }
                    ],
                    "claims": [
                        {
                            "claim_type": "EXPERIENCE",
                            "source_type": "EXPLICITLY_STATED",
                            "statement": "Built multi-tenant billing APIs at Northwind Cloud Systems",
                            "evidence_excerpt": "Built multi-tenant billing APIs in TypeScript and PostgreSQL.",
                            "confidence_score": 0.98,
                            "technical_concepts": ["Multi-Tenancy", "REST API Design"],
                            "verification_priority": "HIGH",
                            "probing_angles": ["How did you isolate tenant data in PostgreSQL?"],
                        },
                        {
                            "claim_type": "CONCEPT",
                            "source_type": "AI_INFERRED",
                            "statement": "Understands Kafka partition offset management and idempotency keys",
                            "evidence_excerpt": "event-driven metrics collector using Go, Apache Kafka, and Redis with idempotent consumers.",
                            "confidence_score": 0.76,
                            "technical_concepts": ["Offset Commit", "Idempotency"],
                            "verification_priority": "MEDIUM",
                            "probing_angles": ["How are idempotency keys stored and expired in Redis?"],
                        },
                    ],
                }
            )
            return payload, "gemini", "gemini-4-hydrogen"

    res = await analyze_resume_text(
        request_id=uuid4(),
        resume_id=uuid4(),
        raw_text=pdf_text,
        llm_provider=DeterministicAuditProvider(),
    )

    assert len(res.explicitData.education) == 1
    assert len(res.explicitData.skills) == 1
    assert len(res.explicitData.programmingLanguages) == 1
    assert len(res.explicitData.experience) == 1
    assert len(res.explicitData.projects) == 1
    assert len(res.explicitData.technologies) == 1
    assert len(res.explicitData.certifications) == 1
    assert len(res.explicitData.achievements) == 1
    assert all(item.evidenceVerified for item in res.explicitData.education)
    assert all(item.evidenceVerified for item in res.explicitData.projects)
    assert len(res.inferredInsights) == 1
    assert res.inferredInsights[0].evidenceVerified is True

    explicit_claims = [c for c in res.claims if c.sourceType == "EXPLICITLY_STATED"]
    inferred_claims = [c for c in res.claims if c.sourceType == "AI_INFERRED"]
    assert len(explicit_claims) == 1
    assert len(inferred_claims) == 1
    assert explicit_claims[0].evidenceVerified is True
    assert inferred_claims[0].evidenceVerified is True


@pytest.mark.asyncio
async def test_unconfigured_gemini_fails_explicitly_without_fabricating_data():
    settings = get_settings()
    if settings.gemini_api_key.strip():
        pytest.skip("GEMINI_API_KEY is configured; skipping missing-key failure check")

    provider = GeminiStructuredLLMProvider(api_key="", model="gemini-4-hydrogen")
    with pytest.raises(LLMNotConfiguredError):
        await provider.generate_structured(
            system_instruction="sys",
            user_input="inp",
            schema_model=LlmResumeAnalysisOutput,
        )
