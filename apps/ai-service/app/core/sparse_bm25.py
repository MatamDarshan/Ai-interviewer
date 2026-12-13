from collections import Counter
import re
import mmh3

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "how",
        "in",
        "is",
        "it",
        "of",
        "on",
        "or",
        "that",
        "the",
        "to",
        "was",
        "what",
        "when",
        "where",
        "which",
        "who",
        "why",
        "with",
    }
)

_TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9_+.#/-]*")


def tokenize_for_bm25(text: str) -> list[str]:
    tokens = _TOKEN_RE.findall(text.lower())
    return [t for t in tokens if len(t) > 1 and t not in _STOPWORDS]


def encode_sparse_document(text: str, k1: float = 1.5) -> tuple[list[int], list[float]]:
    """Build deterministic hashed BM25 term-frequency sparse vector (indices, values)."""
    tokens = tokenize_for_bm25(text)
    if not tokens:
        return [], []
    counts = Counter(tokens)
    hashed: dict[int, float] = {}
    for token, tf in counts.items():
        idx = mmh3.hash(token, signed=False)
        weight = ((k1 + 1.0) * tf) / (k1 + tf)
        hashed[idx] = hashed.get(idx, 0.0) + weight

    sorted_items = sorted(hashed.items(), key=lambda x: x[0])
    return [k for k, _ in sorted_items], [round(v, 6) for _, v in sorted_items]


def encode_sparse_query(text: str) -> tuple[list[int], list[float]]:
    tokens = tokenize_for_bm25(text)
    if not tokens:
        return [], []
    counts = Counter(tokens)
    hashed: dict[int, float] = {}
    for token in counts:
        idx = mmh3.hash(token, signed=False)
        hashed[idx] = hashed.get(idx, 0.0) + 1.0
    sorted_items = sorted(hashed.items(), key=lambda x: x[0])
    return [k for k, _ in sorted_items], [v for _, v in sorted_items]
