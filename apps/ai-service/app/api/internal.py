import base64
import binascii
from datetime import datetime, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Response, status
from app.core.embeddings import EmbeddingProvider, get_embedding_provider
from app.core.llm_provider import (
    LLMNotConfiguredError,
    StructuredLLMProvider,
    get_structured_llm_provider,
)
from app.core.public_search import (
    PublicSearchNotConfiguredError,
    PublicSearchProvider,
    PublicSearchProviderError,
    PublicSearchRateLimitError,
    PublicSearchTimeoutError,
    execute_company_public_search,
    get_public_search_provider,
)
from app.core.security import verify_internal_hmac
from app.schemas.contracts import (
    InternalCompanySearchRequest,
    InternalCompanySearchResponse,
    InternalEchoRequest,
    InternalEchoResponse,
    InternalEvaluateAnswerRequest,
    InternalEvaluateAnswerResponse,
    InternalGenerateCompanyQuestionsRequest,
    InternalGenerateCompanyQuestionsResponse,
    InternalGenerateReportRequest,
    InternalGenerateReportResponse,
    InternalKbChunkIndexRequest,
    InternalKbChunkIndexResponse,
    InternalKbHybridRetrieveRequest,
    InternalKbHybridRetrieveResponse,
    InternalKbRetrieveRequest,
    InternalKbRetrieveResponse,
    InternalPhraseQuestionRequest,
    InternalPhraseQuestionResponse,
    InternalResumeAnalyzeRequest,
    InternalResumeAnalyzeResponse,
)
from app.services.interview_engine import (
    evaluate_candidate_answer,
    generate_interview_report,
    phrase_interview_question,
)
from app.services.kb_qdrant_store import KbQdrantStore, get_kb_qdrant_store
from app.services.question_intelligence import generate_company_question_set
from app.services.resume_analyzer import analyze_resume_text
from app.services.resume_extractor import ResumeExtractionError, extract_resume_text

router = APIRouter(
    prefix="/internal/v1",
    tags=["internal"],
    dependencies=[Depends(verify_internal_hmac)],
)


@router.post("/echo", response_model=InternalEchoResponse)
async def internal_echo(payload: InternalEchoRequest) -> InternalEchoResponse:
    return InternalEchoResponse(
        requestId=payload.requestId,
        echo=payload.message,
        authenticated=True,
        timestamp=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )


@router.post("/resumes/analyze", response_model=InternalResumeAnalyzeResponse)
async def internal_analyze_resume(
    payload: InternalResumeAnalyzeRequest,
    llm_provider: StructuredLLMProvider = Depends(get_structured_llm_provider),
) -> InternalResumeAnalyzeResponse:
    try:
        raw_bytes = base64.b64decode(payload.contentBase64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid base64 resume payload",
        ) from exc

    try:
        raw_text = extract_resume_text(raw_bytes, payload.mimeType)
    except ResumeExtractionError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    try:
        return await analyze_resume_text(
            request_id=payload.requestId,
            resume_id=payload.resumeId,
            raw_text=raw_text,
            llm_provider=llm_provider,
        )
    except LLMNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Resume AI analysis failed: {exc}",
        ) from exc


def get_kb_store_dep(
    embedder: EmbeddingProvider = Depends(get_embedding_provider),
) -> KbQdrantStore:
    return get_kb_qdrant_store(embedder)


@router.post("/kb/index", response_model=InternalKbChunkIndexResponse)
async def internal_kb_index(
    payload: InternalKbChunkIndexRequest,
    store: KbQdrantStore = Depends(get_kb_store_dep),
) -> InternalKbChunkIndexResponse:
    try:
        return await store.index_document(payload)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"KB indexing failed: {exc}",
        ) from exc


@router.post("/kb/retrieve", response_model=InternalKbRetrieveResponse)
async def internal_kb_retrieve(
    payload: InternalKbRetrieveRequest,
    store: KbQdrantStore = Depends(get_kb_store_dep),
) -> InternalKbRetrieveResponse:
    try:
        return await store.retrieve(payload)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"KB retrieval failed: {exc}",
        ) from exc


@router.post("/kb/retrieve-hybrid", response_model=InternalKbHybridRetrieveResponse)
async def internal_kb_retrieve_hybrid(
    payload: InternalKbHybridRetrieveRequest,
    store: KbQdrantStore = Depends(get_kb_store_dep),
) -> InternalKbHybridRetrieveResponse:
    try:
        return await store.retrieve_hybrid(payload)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"KB hybrid retrieval failed: {exc}",
        ) from exc


@router.delete("/kb/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def internal_kb_delete_document(
    document_id: UUID,
    store: KbQdrantStore = Depends(get_kb_store_dep),
) -> Response:
    try:
        await store.delete_document_chunks(document_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"KB document deletion failed: {exc}",
        ) from exc


@router.post("/company/search", response_model=InternalCompanySearchResponse)
async def internal_company_search(
    payload: InternalCompanySearchRequest,
    provider: PublicSearchProvider = Depends(get_public_search_provider),
) -> InternalCompanySearchResponse:
    try:
        return await execute_company_public_search(payload, provider)
    except PublicSearchNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except PublicSearchRateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
        ) from exc
    except PublicSearchTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from exc
    except PublicSearchProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Company public search failed: {exc}",
        ) from exc


@router.post(
    "/company/questions/generate",
    response_model=InternalGenerateCompanyQuestionsResponse,
)
async def internal_generate_company_questions(
    payload: InternalGenerateCompanyQuestionsRequest,
    llm_provider: StructuredLLMProvider = Depends(get_structured_llm_provider),
) -> InternalGenerateCompanyQuestionsResponse:
    try:
        return await generate_company_question_set(payload, llm_provider=llm_provider)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Company question generation failed: {exc}",
        ) from exc


@router.post(
    "/interview/phrase-question",
    response_model=InternalPhraseQuestionResponse,
)
async def internal_phrase_interview_question(
    payload: InternalPhraseQuestionRequest,
    llm_provider: StructuredLLMProvider = Depends(get_structured_llm_provider),
) -> InternalPhraseQuestionResponse:
    try:
        return await phrase_interview_question(payload, llm_provider=llm_provider)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Question phrasing failed: {exc}",
        ) from exc


@router.post(
    "/interview/evaluate-answer",
    response_model=InternalEvaluateAnswerResponse,
)
async def internal_evaluate_interview_answer(
    payload: InternalEvaluateAnswerRequest,
    llm_provider: StructuredLLMProvider = Depends(get_structured_llm_provider),
) -> InternalEvaluateAnswerResponse:
    try:
        return await evaluate_candidate_answer(payload, llm_provider=llm_provider)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Answer evaluation failed: {exc}",
        ) from exc


@router.post(
    "/interview/generate-report",
    response_model=InternalGenerateReportResponse,
)
async def internal_generate_interview_report(
    payload: InternalGenerateReportRequest,
    llm_provider: StructuredLLMProvider = Depends(get_structured_llm_provider),
) -> InternalGenerateReportResponse:
    try:
        return await generate_interview_report(payload, llm_provider=llm_provider)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Report generation failed: {exc}",
        ) from exc
