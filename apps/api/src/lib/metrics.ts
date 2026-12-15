import type { NextFunction, Request, Response } from "express";
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry
} from "prom-client";

export const metricsRegistry = new Registry();

collectDefaultMetrics({
  register: metricsRegistry,
  prefix: "interviewer_"
});

const httpRequestsTotal = new Counter({
  name: "interviewer_http_requests_total",
  help: "Total HTTP requests handled by the API",
  labelNames: ["method", "route", "status"] as const,
  registers: [metricsRegistry]
});

const httpRequestDurationSeconds = new Histogram({
  name: "interviewer_http_request_duration_seconds",
  help: "HTTP request latency in seconds",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry]
});

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  res.once("finish", () => {
    const elapsedSeconds = Number(process.hrtime.bigint() - start) / 1_000_000_000;
    const route = req.route?.path
      ? `${req.baseUrl}${req.route.path}`
      : req.path.startsWith("/api/v1/")
        ? "unmatched"
        : req.path;
    const labels = {
      method: req.method,
      route,
      status: String(res.statusCode)
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, elapsedSeconds);
  });
  next();
}

export async function renderMetrics(): Promise<string> {
  return metricsRegistry.metrics();
}
