from dataclasses import dataclass
import hashlib
import re


@dataclass(frozen=True)
class DocumentChunk:
    chunk_index: int
    content: str
    chunk_hash: str
    token_estimate: int


def _normalize_whitespace(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_long_block(block: str, max_chars: int, overlap_chars: int) -> list[str]:
    if len(block) <= max_chars:
        return [block]

    parts: list[str] = []
    start = 0
    step_floor = max(1, max_chars - overlap_chars)
    while start < len(block):
        end = min(len(block), start + max_chars)
        if end < len(block):
            # Prefer breaking on sentence or space boundary
            split_at = block.rfind(". ", start + step_floor // 2, end)
            if split_at == -1:
                split_at = block.rfind(" ", start + step_floor // 2, end)
            if split_at != -1 and split_at > start:
                end = split_at + 1
        piece = block[start:end].strip()
        if piece:
            parts.append(piece)
        if end >= len(block):
            break
        start = max(start + 1, end - overlap_chars)
    return parts


def chunk_document(
    raw_text: str, *, max_chars: int = 900, overlap_chars: int = 150
) -> list[DocumentChunk]:
    """Deterministically split text into paragraph-aware overlapping chunks."""
    normalized = _normalize_whitespace(raw_text)
    if not normalized:
        return []

    paragraphs = [p.strip() for p in normalized.split("\n\n") if p.strip()]
    atomic_blocks: list[str] = []
    for para in paragraphs:
        atomic_blocks.extend(_split_long_block(para, max_chars, overlap_chars))

    raw_chunks: list[str] = []
    current = ""
    for block in atomic_blocks:
        candidate = f"{current}\n\n{block}".strip() if current else block
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                raw_chunks.append(current)
            current = block
    if current:
        raw_chunks.append(current)

    chunks: list[DocumentChunk] = []
    for idx, content in enumerate(raw_chunks):
        c_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
        token_est = max(1, len(content) // 4)
        chunks.append(
            DocumentChunk(
                chunk_index=idx,
                content=content,
                chunk_hash=c_hash,
                token_estimate=token_est,
            )
        )
    return chunks
