import hashlib
import hmac
import time
from fastapi import HTTPException, Request, status
from app.core.config import get_settings

MAX_CLOCK_SKEW_SECONDS = 300


async def verify_internal_hmac(request: Request) -> None:
    settings = get_settings()
    signature = request.headers.get("x-internal-signature")
    timestamp_raw = request.headers.get("x-internal-timestamp")

    if not signature or not timestamp_raw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing internal authentication headers",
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
    canonical = f"{timestamp}.{request.method.upper()}.{request.url.path}.{raw_body}"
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
