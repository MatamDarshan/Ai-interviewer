import hashlib
import hmac
import json
import os
import time
from uuid import uuid4

os.environ.setdefault(
    "INTERNAL_SERVICE_HMAC_SECRET", "pytest-internal-hmac-secret-123456"
)

from fastapi.testclient import TestClient
from app.api import health as health_module
from app.main import create_app
from app.schemas.contracts import DependencyHealth


def _sign(method: str, path: str, body: str, ts: int | None = None, nonce: str | None = None) -> dict[str, str]:
    timestamp = str(ts if ts is not None else int(time.time()))
    nonce_value = nonce or str(uuid4())
    secret = os.environ["INTERNAL_SERVICE_HMAC_SECRET"]
    canonical = f"{timestamp}.{nonce_value}.{method.upper()}.{path}.{body}"
    sig = hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
    return {
        "x-internal-timestamp": timestamp,
        "x-internal-nonce": nonce_value,
        "x-internal-signature": sig,
        "content-type": "application/json",
    }


def test_health_endpoint_healthy(monkeypatch):
    async def mock_qdrant(_url: str, _key: str) -> DependencyHealth:
        return DependencyHealth(status="healthy", latencyMs=2)

    monkeypatch.setattr(health_module, "check_qdrant_health", mock_qdrant)
    client = TestClient(create_app())
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["service"] == "ai-service"
    assert body["status"] == "healthy"
    assert body["embeddingModel"] == "sentence-transformers/all-MiniLM-L6-v2"
    assert body["embeddingDim"] == 384


def test_internal_echo_requires_valid_hmac():
    client = TestClient(create_app())
    payload = {"requestId": str(uuid4()), "message": "hello-ai"}
    body = json.dumps(payload)

    unauth = client.post("/internal/v1/echo", content=body)
    assert unauth.status_code == 401

    bad_sig = client.post(
        "/internal/v1/echo",
        content=body,
        headers={"x-internal-timestamp": str(int(time.time())), "x-internal-signature": "bad"},
    )
    assert bad_sig.status_code == 401

    headers = _sign("POST", "/internal/v1/echo", body)
    ok = client.post("/internal/v1/echo", content=body, headers=headers)
    assert ok.status_code == 200
    assert ok.json()["authenticated"] is True
    assert ok.json()["echo"] == "hello-ai"


def test_internal_echo_rejects_replayed_and_missing_nonce():
    client = TestClient(create_app())
    payload = {"requestId": str(uuid4()), "message": "replay-check"}
    body = json.dumps(payload)
    headers = _sign("POST", "/internal/v1/echo", body)
    assert client.post("/internal/v1/echo", content=body, headers=headers).status_code == 200
    replay = client.post("/internal/v1/echo", content=body, headers=headers)
    assert replay.status_code == 401
    assert "replay" in replay.json()["detail"].lower()

    unsigned = client.post("/internal/v1/echo", content=body)
    assert unsigned.status_code == 401
