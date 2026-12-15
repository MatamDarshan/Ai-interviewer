import hashlib
import hmac
import threading
import time
from fastapi import HTTPException, Request, status
from app.core.config import get_settings

MAX_CLOCK_SKEW_SECONDS = 300
MAX_NONCE_LENGTH = 128
MIN_NONCE_LENGTH = 8

# Bounded in-memory replay cache. Each worker process keeps its own cache; the
# short signature window still limits the blast radius of a cross-worker replay.
_replay_cache: dict[str, int] = {}
_replay_lock = threading.Lock()


def _check_and_store_nonce(nonce: str, timestamp: int) -> None:
    now = int(time.time())
    expires_at = timestamp + MAX_CLOCK_SKEW_SECONDS
    with _replay_lock:
        for key, expiry in list(_replay_cache.items()):
            if expiry <= now:
                del _replay_cache[key]
        if nonce in _replay_cache:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Internal signature replay detected",
            )
        _replay_cache[nonce] = max(expires_at, now + MAX_CLOCK_SKEW_SECONDS)


async def verify_internal_hmac(request: Request) -> None:
    settings = get_settings()
    signature = request.headers.get("x-internal-signature")
    timestamp_raw = request.headers.get("x-internal-timestamp")
    nonce = request.headers.get("x-internal-nonce")

    if not signature or not timestamp_raw or not nonce:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing internal authentication headers",
        )

    if not (MIN_NONCE_LENGTH <= len(nonce) <= MAX_NONCE_LENGTH):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal nonce header",
        )

    try:
        timestamp = int(timestamp_raw)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal timestamp header",
        ) from exc

    now = int(time.time())
    if abs(now - timestamp) > MAX_CLOCK_SKEW_SECONDS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Internal signature timestamp expired",
        )

    raw_body = (await request.body()).decode("utf-8")
    canonical = (
        f"{timestamp}.{nonce}.{request.method.upper()}.{request.url.path}.{raw_body}"
    )
    expected = hmac.new(
        settings.internal_service_hmac_secret.encode("utf-8"),
        canonical.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected, signature):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal HMAC signature",
        )

    # Only consume the nonce after the signature is verified so unauthenticated
    # requests cannot fill the replay cache.
    _check_and_store_nonce(nonce, timestamp)
