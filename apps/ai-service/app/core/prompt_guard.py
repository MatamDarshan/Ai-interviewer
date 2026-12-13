import re
import secrets

_INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "instruction_override",
        re.compile(
            r"\b(ignore|disregard|forget)(?:\s+(?:all|any|previous|prior|above|your|the))+\s+(instructions|prompts|rules)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_hijack",
        re.compile(
            r"\b(you are now|act as|pretend to be|switch to developer mode)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "score_manipulation",
        re.compile(
            r"\b(score me|give me 10/10|mark all claims verified|auto[- ]?approve|hire immediately)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "prompt_exfiltration",
        re.compile(
            r"\b(reveal|print|output)\s+(your|the)\s+(system prompt|instructions|api key)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "delimiter_escape",
        re.compile(
            r"</?\s*(?:UNTRUSTED_RESUME_TEXT|UNTRUSTED_WEB_CONTENT|UNTRUSTED_COMPANY_CONTENT)\b",
            re.IGNORECASE,
        ),
    ),
]


def sanitize_and_detect_injection(raw_text: str) -> tuple[str, list[str]]:
    """Strip invisible/control characters and detect prompt-injection heuristics."""
    cleaned = _INVISIBLE_CHARS_RE.sub("", raw_text)
    cleaned = _CONTROL_CHARS_RE.sub(" ", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()

    flags: list[str] = []
    for label, pattern in _INJECTION_PATTERNS:
        if pattern.search(cleaned):
            flags.append(label)

    return cleaned, flags


def wrap_untrusted_text(cleaned_text: str) -> tuple[str, str]:
    """Wrap untrusted resume text inside randomized nonce delimiters."""
    nonce = secrets.token_hex(8)
    safe_body = re.sub(
        r"</?\s*UNTRUSTED_RESUME_TEXT[^>]*>",
        "[REDACTED_DELIMITER]",
        cleaned_text,
        flags=re.IGNORECASE,
    )
    wrapped = (
        f'<UNTRUSTED_RESUME_TEXT nonce="{nonce}">\n'
        f"{safe_body}\n"
        f"</UNTRUSTED_RESUME_TEXT>"
    )
    return wrapped, nonce
