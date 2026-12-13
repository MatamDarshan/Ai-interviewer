import crypto from "node:crypto";
import {
  AiServiceHealthResponseSchema,
  InternalCompanySearchResponseSchema,
  InternalEchoResponseSchema,
  InternalEvaluateAnswerResponseSchema,
  InternalGenerateCompanyQuestionsResponseSchema,
  InternalGenerateReportResponseSchema,
  InternalKbChunkIndexResponseSchema,
  InternalKbHybridRetrieveResponseSchema,
  InternalKbRetrieveResponseSchema,
  InternalPhraseQuestionResponseSchema,
  InternalResumeAnalyzeResponseSchema,
  type AiServiceHealthResponse,
  type DependencyHealth,
  type InternalCompanySearchRequest,
  type InternalCompanySearchResponse,
  type InternalEchoResponse,
  type InternalEvaluateAnswerRequest,
  type InternalEvaluateAnswerResponse,
  type InternalGenerateCompanyQuestionsRequest,
  type InternalGenerateCompanyQuestionsResponse,
  type InternalGenerateReportRequest,
  type InternalGenerateReportResponse,
  type InternalPhraseQuestionRequest,
  type InternalPhraseQuestionResponse,
  type InternalKbChunkIndexRequest,
  type InternalKbChunkIndexResponse,
  type InternalKbHybridRetrieveRequest,
  type InternalKbHybridRetrieveResponse,
  type InternalKbRetrieveRequest,
  type InternalKbRetrieveResponse,
  type InternalResumeAnalyzeResponse
} from "@interviewer/shared-contracts";
import { getEnv } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { buildInternalAuthHeaders } from "../lib/hmac.js";

export async function checkAiServiceHealth(
  correlationId: string
): Promise<{ dependency: DependencyHealth; payload?: AiServiceHealthResponse }> {
  const env = getEnv();
  const start = performance.now();
  try {
    const response = await fetch(`${env.AI_SERVICE_URL}/health`, {
      method: "GET",
      headers: {
        "x-correlation-id": correlationId
      },
      signal: AbortSignal.timeout(3000)
    });

    if (!response.ok) {
      return {
        dependency: {
          status: "unhealthy",
          latencyMs: Math.round(performance.now() - start),
          detail: `HTTP ${response.status}`
        }
      };
    }

    const raw = await response.json();
    const parsed = AiServiceHealthResponseSchema.parse(raw);
    return {
      dependency: {
        status: parsed.status,
        latencyMs: Math.round(performance.now() - start)
      },
      payload: parsed
    };
  } catch (err) {
    return {
      dependency: {
        status: "unhealthy",
        latencyMs: Math.round(performance.now() - start),
        detail: err instanceof Error ? err.message : "AI service unreachable"
      }
    };
  }
}

export async function sendInternalEcho(
  message: string,
  correlationId: string
): Promise<InternalEchoResponse> {
  const env = getEnv();
  const path = "/internal/v1/echo";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    message
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`AI service echo failed (${response.status}): ${text}`);
  }

  const json = await response.json();
  return InternalEchoResponseSchema.parse(json);
}

export async function analyzeResumeWithAiService(params: {
  resumeId: string;
  mimeType:
    | "application/pdf"
    | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  filename: string;
  contentBuffer: Buffer;
  correlationId: string;
}): Promise<InternalResumeAnalyzeResponse> {
  const env = getEnv();
  const path = "/internal/v1/resumes/analyze";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    resumeId: params.resumeId,
    mimeType: params.mimeType,
    filename: params.filename,
    contentBase64: params.contentBuffer.toString("base64")
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId: params.correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(60000)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, "AI_ANALYSIS_FAILED", detail);
  }

  return InternalResumeAnalyzeResponseSchema.parse(json);
}

export async function indexKbDocumentWithAiService(
  payload: Omit<InternalKbChunkIndexRequest, "requestId">,
  correlationId: string
): Promise<InternalKbChunkIndexResponse> {
  const env = getEnv();
  const path = "/internal/v1/kb/index";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    ...payload
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(60000)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, "KB_INDEX_FAILED", detail);
  }

  return InternalKbChunkIndexResponseSchema.parse(json);
}

export async function retrieveKbWithAiService(
  payload: Omit<InternalKbRetrieveRequest, "requestId">,
  correlationId: string
): Promise<InternalKbRetrieveResponse> {
  const env = getEnv();
  const path = "/internal/v1/kb/retrieve";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    ...payload
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(15000)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, "KB_RETRIEVE_FAILED", detail);
  }

  return InternalKbRetrieveResponseSchema.parse(json);
}

export async function retrieveKbHybridWithAiService(
  payload: Omit<InternalKbHybridRetrieveRequest, "requestId">,
  correlationId: string
): Promise<InternalKbHybridRetrieveResponse> {
  const env = getEnv();
  const path = "/internal/v1/kb/retrieve-hybrid";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    ...payload
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(20000)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, "KB_HYBRID_RETRIEVE_FAILED", detail);
  }

  return InternalKbHybridRetrieveResponseSchema.parse(json);
}

export async function deleteKbDocumentChunksWithAiService(
  documentId: string,
  correlationId: string
): Promise<void> {
  const env = getEnv();
  const path = `/internal/v1/kb/documents/${documentId}`;
  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "DELETE",
    path,
    body: "",
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "DELETE",
    headers: authHeaders,
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    const text = await response.text();
    throw new AppError(response.status, "KB_DELETE_CHUNKS_FAILED", text);
  }
}

export async function searchCompanyPublicSourcesWithAiService(
  payload: Omit<InternalCompanySearchRequest, "requestId">,
  correlationId: string
): Promise<InternalCompanySearchResponse> {
  const env = getEnv();
  const path = "/internal/v1/company/search";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    ...payload
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(20000)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, "COMPANY_SEARCH_FAILED", detail);
  }

  return InternalCompanySearchResponseSchema.parse(json);
}

export async function generateCompanyQuestionsWithAiService(
  payload: Omit<InternalGenerateCompanyQuestionsRequest, "requestId">,
  correlationId: string
): Promise<InternalGenerateCompanyQuestionsResponse> {
  const env = getEnv();
  const path = "/internal/v1/company/questions/generate";
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    ...payload
  });

  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path,
    body,
    correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(45000)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, "QUESTION_GENERATION_FAILED", detail);
  }

  return InternalGenerateCompanyQuestionsResponseSchema.parse(json);
}

async function postInternalAiEndpoint<TRes>(params: {
  path: string;
  payload: Record<string, unknown>;
  schema: { parse: (val: unknown) => TRes };
  errorCode: string;
  timeoutMs: number;
  correlationId: string;
}): Promise<TRes> {
  const env = getEnv();
  const body = JSON.stringify({
    requestId: crypto.randomUUID(),
    ...params.payload
  });
  const authHeaders = buildInternalAuthHeaders({
    secret: env.INTERNAL_SERVICE_HMAC_SECRET,
    method: "POST",
    path: params.path,
    body,
    correlationId: params.correlationId
  });

  const response = await fetch(`${env.AI_SERVICE_URL}${params.path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders
    },
    body,
    signal: AbortSignal.timeout(params.timeoutMs)
  });

  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String(json.detail)
        : `AI service returned HTTP ${response.status}`;
    throw new AppError(response.status, params.errorCode, detail);
  }
  return params.schema.parse(json);
}

export async function phraseQuestionWithAiService(
  payload: Omit<InternalPhraseQuestionRequest, "requestId">,
  correlationId: string
): Promise<InternalPhraseQuestionResponse> {
  return postInternalAiEndpoint({
    path: "/internal/v1/interview/phrase-question",
    payload,
    schema: InternalPhraseQuestionResponseSchema,
    errorCode: "QUESTION_PHRASE_FAILED",
    timeoutMs: 15000,
    correlationId
  });
}

export async function evaluateAnswerWithAiService(
  payload: Omit<InternalEvaluateAnswerRequest, "requestId">,
  correlationId: string
): Promise<InternalEvaluateAnswerResponse> {
  return postInternalAiEndpoint({
    path: "/internal/v1/interview/evaluate-answer",
    payload,
    schema: InternalEvaluateAnswerResponseSchema,
    errorCode: "ANSWER_EVALUATION_FAILED",
    timeoutMs: 30000,
    correlationId
  });
}

export async function generateReportWithAiService(
  payload: Omit<InternalGenerateReportRequest, "requestId">,
  correlationId: string
): Promise<InternalGenerateReportResponse> {
  return postInternalAiEndpoint({
    path: "/internal/v1/interview/generate-report",
    payload,
    schema: InternalGenerateReportResponseSchema,
    errorCode: "REPORT_GENERATION_FAILED",
    timeoutMs: 30000,
    correlationId
  });
}
