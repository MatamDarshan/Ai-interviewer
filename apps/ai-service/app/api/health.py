from datetime import datetime, timezone
import time
from fastapi import APIRouter, Response, status
import httpx
from app.core.config import get_settings
from app.schemas.contracts import (
    AiDependenciesHealth,
    AiServiceHealthResponse,
    DependencyHealth,
)

router = APIRouter(tags=["health"])


async def check_qdrant_health(qdrant_url: str, api_key: str) -> DependencyHealth:
    start = time.perf_counter()
    headers = {"api-key": api_key} if api_key else {}
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.get(f"{qdrant_url.rstrip('/')}/readyz", headers=headers)
        latency_ms = round((time.perf_counter() - start) * 1000)
        if resp.status_code == 200:
            return DependencyHealth(status="healthy", latencyMs=latency_ms)
        return DependencyHealth(
            status="unhealthy",
            latencyMs=latency_ms,
            detail=f"HTTP {resp.status_code}",
        )
    except Exception as exc:
        latency_ms = round((time.perf_counter() - start) * 1000)
        return DependencyHealth(
            status="unhealthy", latencyMs=latency_ms, detail=str(exc)
        )


@router.get("/health", response_model=AiServiceHealthResponse, response_model_exclude_none=True)
async def health_check(response: Response) -> AiServiceHealthResponse:
    settings = get_settings()
    qdrant_health = await check_qdrant_health(
        settings.qdrant_url, settings.qdrant_api_key
    )
    overall_status = "healthy" if qdrant_health.status == "healthy" else "degraded"
    if overall_status != "healthy":
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return AiServiceHealthResponse(
        status=overall_status,
        version="0.1.0",
        timestamp=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        llmPrimaryProvider=settings.llm_primary_provider,
        embeddingModel=settings.embedding_model,
        embeddingDim=settings.embedding_dim,
        dependencies=AiDependenciesHealth(qdrant=qdrant_health),
    )
