from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
import ipaddress
import re
import socket
from typing import Callable, Protocol
from urllib.parse import urlparse
import httpx
from app.core.config import get_settings
from app.core.prompt_guard import sanitize_and_detect_injection
from app.schemas.contracts import (
    CompanyPublicOrigin,
    CompanyReliabilityTier,
    InternalCompanySearchHit,
    InternalCompanySearchRequest,
    InternalCompanySearchResponse,
)

_BLOCKED_HOSTS = frozenset({"localhost", "localhost.localdomain", "127.0.0.1", "0.0.0.0", "::1", "::"})
_BLOCKED_HOST_SUFFIXES = (
    ".local",
    ".internal",
    ".invalid",
    ".localhost",
    ".onion",
    ".corp",
    ".lan",
    ".intranet",
    ".home.arpa",
    ".localdomain",
)
_RESTRICTED_PATH_SEGMENTS = ("/login", "/signin", "/auth/", "/oauth/", "/account/login")
_SYNTHETIC_DOC_DOMAIN_SUFFIXES = (".example.com", ".example.org", ".example.net", ".example.edu")
_SYNTHETIC_DOC_EXACT = frozenset({"example.com", "example.org", "example.net", "example.edu"})
_CANDIDATE_FORUM_HOSTS = (
    "leetcode.com",
    "glassdoor.com",
    "teamblind.com",
    "levels.fyi",
    "prepfully.com",
    "reddit.com",
)
_EXPERIENCE_PATH_RE = re.compile(
    r"(/discuss/interview|/interview[-_ ]experiences?/|/interviews/|/comments/)",
    re.IGNORECASE,
)
_EXPERIENCE_TEXT_RE = re.compile(
    r"\b(interview experience|candidate report|i interviewed|my interview|was asked in|"
    r"asked me in|phone screen|onsite round|onsite loop|received an? offer|rejected after)\b",
    re.IGNORECASE,
)
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")

DnsResolverFn = Callable[[str, object], list[tuple]]


class PublicSearchNotConfiguredError(RuntimeError):
    """Raised when no approved public search API provider is configured."""


class PublicSearchTimeoutError(RuntimeError):
    """Raised when the public search provider times out."""


class PublicSearchRateLimitError(RuntimeError):
    """Raised when the public search provider returns HTTP 429 rate limit."""


class PublicSearchProviderError(RuntimeError):
    """Raised when the public search provider fails, redirects unsafely, or returns malformed data."""


@dataclass(frozen=True)
class RawPublicSearchResult:
    url: str
    title: str
    snippet: str
    publisher: str | None = None
    publication_date: str | None = None


class PublicSearchProvider(Protocol):
    @property
    def provider_name(self) -> str: ...

    async def search(
        self, query: str, max_results: int
    ) -> list[RawPublicSearchResult]: ...


def is_global_public_ip(raw_ip: str) -> bool:
    """Return True strictly for globally routable public IPs; unwrap IPv4-mapped IPv6."""
    try:
        ip = ipaddress.ip_address(raw_ip.strip().split("%")[0])
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        if isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT_NET:
            return False
        return bool(
            ip.is_global
            and not ip.is_private
            and not ip.is_loopback
            and not ip.is_link_local
            and not ip.is_multicast
            and not ip.is_reserved
            and not ip.is_unspecified
        )
    except ValueError:
        return False


def _is_synthetic_doc_domain(host: str) -> bool:
    return host in _SYNTHETIC_DOC_EXACT or any(
        host.endswith(suffix) for suffix in _SYNTHETIC_DOC_DOMAIN_SUFFIXES
    )


def resolve_public_host_ips(
    host: str,
    dns_resolver: DnsResolverFn = socket.getaddrinfo,
    allow_unresolved_synthetic: bool = True,
) -> list[str]:
    """Resolve host via DNS and fail closed if ANY returned record is non-public (blocks DNS rebinding)."""
    unbracketed = host[1:-1] if host.startswith("[") and host.endswith("]") else host
    try:
        ipaddress.ip_address(unbracketed)
        if not is_global_public_ip(unbracketed):
            raise PublicSearchProviderError(f"Blocked non-public IP literal: {unbracketed}")
        return [unbracketed]
    except ValueError:
        pass

    try:
        records = dns_resolver(unbracketed, None)
    except socket.gaierror as exc:
        if allow_unresolved_synthetic and _is_synthetic_doc_domain(unbracketed):
            return []
        raise PublicSearchProviderError(f"DNS resolution failed for host '{unbracketed}'") from exc

    ips: list[str] = []
    for rec in records:
        sockaddr = rec[4]
        ip_str = str(sockaddr[0])
        if not is_global_public_ip(ip_str):
            raise PublicSearchProviderError(
                f"SSRF blocked: host '{unbracketed}' resolved to non-public IP '{ip_str}'"
            )
        if ip_str not in ips:
            ips.append(ip_str)

    if not ips and not (allow_unresolved_synthetic and _is_synthetic_doc_domain(unbracketed)):
        raise PublicSearchProviderError(f"Host '{unbracketed}' resolved zero public IPs")
    return ips


def is_valid_public_search_url(
    url: str,
    *,
    check_dns: bool = False,
    dns_resolver: DnsResolverFn = socket.getaddrinfo,
) -> bool:
    """Validate public http(s) URLs; reject private/mapped IPs, local/internal hosts, creds, and auth paths."""
    try:
        parsed = urlparse(url.strip())
        if parsed.scheme not in ("http", "https"):
            return False
        if parsed.username or parsed.password:
            return False
        host = (parsed.hostname or "").lower()
        if not host or host in _BLOCKED_HOSTS or "." not in host:
            return False
        if any(host.endswith(suffix) for suffix in _BLOCKED_HOST_SUFFIXES):
            return False

        unbracketed = host[1:-1] if host.startswith("[") and host.endswith("]") else host
        try:
            ipaddress.ip_address(unbracketed)
            if not is_global_public_ip(unbracketed):
                return False
        except ValueError:
            pass

        path_lower = (parsed.path or "").lower()
        if any(seg in path_lower for seg in _RESTRICTED_PATH_SEGMENTS):
            return False

        if check_dns:
            # Double resolution detects fast DNS rebinding swaps to private/loopback IPs
            ips_first = resolve_public_host_ips(host, dns_resolver=dns_resolver, allow_unresolved_synthetic=True)
            ips_second = resolve_public_host_ips(host, dns_resolver=dns_resolver, allow_unresolved_synthetic=True)
            if set(ips_first) != set(ips_second) and not ips_second:
                return False
        return True
    except Exception:
        return False


def assert_safe_outbound_request_url(
    url: str,
    *,
    allowed_hosts: frozenset[str] | None = None,
    dns_resolver: DnsResolverFn = socket.getaddrinfo,
) -> None:
    """Verify outbound API endpoint is HTTPS, non-private, and passes two-pass DNS rebinding check."""
    parsed = urlparse(url.strip())
    if parsed.scheme != "https":
        raise PublicSearchProviderError("Outbound public search endpoint must use HTTPS")
    host = (parsed.hostname or "").lower()
    if allowed_hosts is not None and host not in allowed_hosts:
        raise PublicSearchProviderError(f"Outbound host '{host}' is not in approved search provider allowlist")
    if not is_valid_public_search_url(url, check_dns=True, dns_resolver=dns_resolver):
        raise PublicSearchProviderError(f"Outbound endpoint failed SSRF safety check: {url}")


async def safe_search_api_request(
    *,
    client: httpx.AsyncClient,
    method: str,
    url: str,
    allowed_hosts: frozenset[str],
    dns_resolver: DnsResolverFn = socket.getaddrinfo,
    **kwargs,
) -> dict:
    """Execute outbound public search API call blocking redirects, DNS rebinding, timeouts, 429s, and bad JSON."""
    assert_safe_outbound_request_url(url, allowed_hosts=allowed_hosts, dns_resolver=dns_resolver)
    try:
        resp = await client.request(method, url, follow_redirects=False, **kwargs)
    except httpx.TimeoutException as exc:
        raise PublicSearchTimeoutError("Public search API request timed out") from exc
    except httpx.HTTPError as exc:
        raise PublicSearchProviderError(f"Public search API network error: {exc}") from exc

    if 300 <= resp.status_code < 400 or resp.is_redirect:
        raise PublicSearchProviderError(
            f"Blocked HTTP redirect ({resp.status_code}) from search provider to prevent SSRF"
        )
    if resp.status_code == 429:
        raise PublicSearchRateLimitError("Public search API rate limit exceeded (HTTP 429)")
    if resp.status_code >= 400:
        raise PublicSearchProviderError(f"Public search API returned HTTP {resp.status_code}")

    try:
        payload = resp.json()
    except ValueError as exc:
        raise PublicSearchProviderError("Public search API returned malformed JSON") from exc

    if not isinstance(payload, dict):
        raise PublicSearchProviderError("Public search API returned non-object JSON payload")
    return payload


def classify_source_provenance(
    *,
    url: str,
    official_domain: str | None,
    title: str = "",
    snippet: str = "",
    publication_date: str | None = None,
) -> tuple[CompanyPublicOrigin, CompanyReliabilityTier, float]:
    """Deterministically assign origin & evidence-based reliability; requires experience evidence for CANDIDATE_REPORTED."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = parsed.path or ""

    if official_domain:
        clean_official = official_domain.lower().lstrip(".")
        if host == clean_official or host.endswith(f".{clean_official}"):
            conf = 0.85 + (0.05 if publication_date else 0.0)
            return "OFFICIAL_COMPANY_INFO", "HIGH", round(conf, 4)

    has_forum_host = any(host == h or host.endswith(f".{h}") for h in _CANDIDATE_FORUM_HOSTS)
    has_exp_evidence = bool(_EXPERIENCE_PATH_RE.search(path) or _EXPERIENCE_TEXT_RE.search(f"{title}\n{snippet}"))
    if has_forum_host and has_exp_evidence:
        conf = 0.50 + (0.05 if publication_date else 0.0)
        return "CANDIDATE_REPORTED", "LOW", round(conf, 4)

    conf = 0.65 + (0.05 if publication_date else 0.0)
    return "THIRD_PARTY_ARTICLE", "MEDIUM", round(conf, 4)


class UnconfiguredPublicSearchProvider:
    def __init__(self, reason: str) -> None:
        self._reason = reason

    @property
    def provider_name(self) -> str:
        return "none"

    async def search(
        self, query: str, max_results: int
    ) -> list[RawPublicSearchResult]:
        raise PublicSearchNotConfiguredError(self._reason)


class TavilyPublicSearchProvider:
    """Approved public search API adapter for Tavily Search API."""

    _ALLOWED_HOSTS = frozenset({"api.tavily.com"})
    _ENDPOINT = "https://api.tavily.com/search"

    def __init__(
        self,
        api_key: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        dns_resolver: DnsResolverFn = socket.getaddrinfo,
    ) -> None:
        self._api_key = api_key
        self._transport = transport
        self._dns_resolver = dns_resolver

    @property
    def provider_name(self) -> str:
        return "tavily"

    async def search(
        self, query: str, max_results: int
    ) -> list[RawPublicSearchResult]:
        async with httpx.AsyncClient(timeout=15.0, transport=self._transport) as client:
            data = await safe_search_api_request(
                client=client,
                method="POST",
                url=self._ENDPOINT,
                allowed_hosts=self._ALLOWED_HOSTS,
                dns_resolver=self._dns_resolver,
                json={
                    "api_key": self._api_key,
                    "query": query,
                    "max_results": max_results,
                    "search_depth": "basic",
                    "include_answer": False,
                    "include_raw_content": False,
                },
            )

        raw_results = data.get("results")
        if not isinstance(raw_results, list):
            raise PublicSearchProviderError("Tavily response missing valid 'results' list")

        results: list[RawPublicSearchResult] = []
        for item in raw_results[:max_results]:
            if not isinstance(item, dict):
                continue
            raw_url = item.get("url")
            raw_title = item.get("title")
            if not isinstance(raw_url, str) or not isinstance(raw_title, str):
                continue
            url = raw_url.strip()
            title = raw_title.strip()
            snippet = str(item.get("content") or "").strip()
            if not url or not title:
                continue
            pub_date = item.get("published_date")
            results.append(
                RawPublicSearchResult(
                    url=url,
                    title=title,
                    snippet=snippet,
                    publisher=urlparse(url).hostname,
                    publication_date=pub_date if isinstance(pub_date, str) else None,
                )
            )
        return results


class BravePublicSearchProvider:
    """Approved public search API adapter for Brave Web Search API."""

    _ALLOWED_HOSTS = frozenset({"api.search.brave.com"})
    _ENDPOINT = "https://api.search.brave.com/res/v1/web/search"

    def __init__(
        self,
        api_key: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        dns_resolver: DnsResolverFn = socket.getaddrinfo,
    ) -> None:
        self._api_key = api_key
        self._transport = transport
        self._dns_resolver = dns_resolver

    @property
    def provider_name(self) -> str:
        return "brave"

    async def search(
        self, query: str, max_results: int
    ) -> list[RawPublicSearchResult]:
        async with httpx.AsyncClient(timeout=15.0, transport=self._transport) as client:
            data = await safe_search_api_request(
                client=client,
                method="GET",
                url=self._ENDPOINT,
                allowed_hosts=self._ALLOWED_HOSTS,
                dns_resolver=self._dns_resolver,
                params={"q": query, "count": max_results},
                headers={
                    "Accept": "application/json",
                    "X-Subscription-Token": self._api_key,
                },
            )

        web_obj = data.get("web")
        if not isinstance(web_obj, dict) or not isinstance(web_obj.get("results"), list):
            raise PublicSearchProviderError("Brave response missing valid 'web.results' list")

        results: list[RawPublicSearchResult] = []
        for item in web_obj["results"][:max_results]:
            if not isinstance(item, dict):
                continue
            raw_url = item.get("url")
            raw_title = item.get("title")
            if not isinstance(raw_url, str) or not isinstance(raw_title, str):
                continue
            url = raw_url.strip()
            title = raw_title.strip()
            snippet = str(item.get("description") or "").strip()
            if not url or not title:
                continue
            pub_date = item.get("page_age")
            results.append(
                RawPublicSearchResult(
                    url=url,
                    title=title,
                    snippet=snippet,
                    publisher=urlparse(url).hostname,
                    publication_date=pub_date if isinstance(pub_date, str) else None,
                )
            )
        return results


@lru_cache
def get_public_search_provider() -> PublicSearchProvider:
    settings = get_settings()
    mode = settings.company_search_provider.strip().lower()
    api_key = settings.company_search_api_key.strip()

    if mode in ("", "none"):
        return UnconfiguredPublicSearchProvider(
            "COMPANY_SEARCH_PROVIDER is not configured (set COMPANY_SEARCH_PROVIDER=tavily|brave and COMPANY_SEARCH_API_KEY)"
        )
    if mode == "tavily":
        if not api_key:
            return UnconfiguredPublicSearchProvider(
                "COMPANY_SEARCH_API_KEY is required when COMPANY_SEARCH_PROVIDER=tavily"
            )
        return TavilyPublicSearchProvider(api_key=api_key)
    if mode == "brave":
        if not api_key:
            return UnconfiguredPublicSearchProvider(
                "COMPANY_SEARCH_API_KEY is required when COMPANY_SEARCH_PROVIDER=brave"
            )
        return BravePublicSearchProvider(api_key=api_key)

    return UnconfiguredPublicSearchProvider(
        f"Unsupported COMPANY_SEARCH_PROVIDER '{mode}'"
    )


async def execute_company_public_search(
    payload: InternalCompanySearchRequest,
    provider: PublicSearchProvider,
    *,
    dns_resolver: DnsResolverFn = socket.getaddrinfo,
) -> InternalCompanySearchResponse:
    """Query approved public search provider, validate URLs + DNS, sanitize snippets, and score provenance."""
    composed_parts = [payload.companyName]
    if payload.roleTitle:
        composed_parts.append(payload.roleTitle)
    composed_parts.append(payload.query)
    full_query = " ".join(composed_parts)

    raw_hits = await provider.search(full_query, payload.maxResults)

    sanitized_hits: list[InternalCompanySearchHit] = []
    seen_urls: set[str] = set()
    for raw in raw_hits:
        if not is_valid_public_search_url(raw.url, check_dns=True, dns_resolver=dns_resolver):
            continue
        norm_url = raw.url.strip()
        if norm_url in seen_urls:
            continue
        seen_urls.add(norm_url)

        clean_title, title_flags = sanitize_and_detect_injection(raw.title)
        clean_snippet, snippet_flags = sanitize_and_detect_injection(raw.snippet)
        flags = sorted(set(title_flags + snippet_flags))
        if not clean_title:
            continue

        origin, tier, base_conf = classify_source_provenance(
            url=norm_url,
            official_domain=payload.officialDomain,
            title=clean_title,
            snippet=clean_snippet,
            publication_date=raw.publication_date,
        )
        conf = round(max(0.1, base_conf - (0.2 if flags else 0.0)), 4)

        sanitized_hits.append(
            InternalCompanySearchHit(
                url=norm_url,
                title=clean_title[:300],
                snippet=clean_snippet[:4000],
                publisher=raw.publisher or urlparse(norm_url).hostname,
                publicationDate=raw.publication_date,
                provenanceType=origin,
                reliabilityTier=tier,
                confidenceScore=conf,
                injectionFlags=flags,
            )
        )

    return InternalCompanySearchResponse(
        requestId=payload.requestId,
        providerUsed=provider.provider_name,
        retrievedAt=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        hits=sanitized_hits,
    )
