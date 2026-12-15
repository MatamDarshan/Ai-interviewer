import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: `Route ${req.method} ${req.path} not found`,
      correlationId: req.correlationId
    }
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request or contract validation failed",
        correlationId: req.correlationId,
        details: err.issues
      }
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        correlationId: req.correlationId,
        ...(err.details !== undefined ? { details: err.details } : {})
      }
    });
    return;
  }

  logger.error(
    {
      err,
      correlationId: req.correlationId,
      method: req.method,
      path: req.path
    },
    "Unhandled API error"
  );

  // Never expose internal exception text to clients in production; it can
  // leak connection strings, filesystem paths, provider details, or stack data.
  const isProduction = process.env.NODE_ENV === "production";
  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: isProduction
        ? "An unexpected error occurred. Contact support with the correlation ID."
        : err instanceof Error
          ? err.message
          : "Unexpected error",
      correlationId: req.correlationId
    }
  });
}
