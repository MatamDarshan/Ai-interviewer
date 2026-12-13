from functools import lru_cache
import math
from typing import Protocol
from app.core.config import get_settings
from app.core.sparse_bm25 import tokenize_for_bm25


class RerankerProvider(Protocol):
    @property
    def mode_name(self) -> str: ...

    def rerank(self, query: str, documents: list[str]) -> list[float]: ...


class NoopReranker:
    @property
    def mode_name(self) -> str:
        return "none"

    def rerank(self, query: str, documents: list[str]) -> list[float]:
        return [0.0 for _ in documents]


class LexicalCrossTermReranker:
    """Fast deterministic cross-term & phrase coverage reranker (offline-safe)."""

    @property
    def mode_name(self) -> str:
        return "lexical"

    def rerank(self, query: str, documents: list[str]) -> list[float]:
        if not documents:
            return []
        q_tokens = tokenize_for_bm25(query)
        if not q_tokens:
            return [0.5 for _ in documents]

        q_set = set(q_tokens)
        q_bigrams = {
            f"{q_tokens[i]} {q_tokens[i + 1]}" for i in range(len(q_tokens) - 1)
        }
        q_norm = " ".join(q_tokens)

        scores: list[float] = []
        for doc in documents:
            d_tokens = tokenize_for_bm25(doc)
            if not d_tokens:
                scores.append(0.0)
                continue
            d_set = set(d_tokens)
            unigram_cov = len(q_set & d_set) / len(q_set)

            d_bigrams = {
                f"{d_tokens[i]} {d_tokens[i + 1]}" for i in range(len(d_tokens) - 1)
            }
            bigram_cov = (len(q_bigrams & d_bigrams) / len(q_bigrams)) if q_bigrams else unigram_cov

            exact_phrase = 1.0 if (len(q_tokens) >= 2 and q_norm in " ".join(d_tokens)) else 0.0
            combined = 0.6 * unigram_cov + 0.25 * bigram_cov + 0.15 * exact_phrase
            scores.append(round(min(1.0, max(0.0, combined)), 6))
        return scores


class FastEmbedCrossEncoderReranker:
    """ONNX cross-encoder reranker via fastembed (configurable via KB_RERANKER_MODE=cross_encoder)."""

    def __init__(self, model_name: str) -> None:
        self._model_name = model_name
        self._encoder = None

    @property
    def mode_name(self) -> str:
        return f"cross_encoder:{self._model_name}"

    def _get_encoder(self):
        if self._encoder is None:
            from fastembed.rerank.cross_encoder import TextCrossEncoder

            self._encoder = TextCrossEncoder(model_name=self._model_name)
        return self._encoder

    def rerank(self, query: str, documents: list[str]) -> list[float]:
        if not documents:
            return []
        encoder = self._get_encoder()
        raw_scores = list(encoder.rerank(query, documents))
        # Sigmoid normalization to [0, 1]
        return [round(1.0 / (1.0 + math.exp(-float(s))), 6) for s in raw_scores]


@lru_cache
def get_reranker_provider() -> RerankerProvider:
    settings = get_settings()
    mode = settings.kb_reranker_mode.lower().strip()
    if mode == "none":
        return NoopReranker()
    if mode == "cross_encoder":
        return FastEmbedCrossEncoderReranker(settings.kb_reranker_model)
    return LexicalCrossTermReranker()
