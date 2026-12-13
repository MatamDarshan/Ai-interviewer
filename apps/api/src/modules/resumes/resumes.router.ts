import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { getEnv } from "../../config/env.js";
import { BadRequestError } from "../../lib/errors.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import type { RequestMeta } from "../auth/auth.service.js";
import { createResumeService, type ResumeServiceDeps } from "./resumes.service.js";

const UuidSchema = z.string().uuid();

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export function createResumesRouter(deps: ResumeServiceDeps = {}): Router {
  const router = Router();
  const service = createResumeService(deps);
  const env = getEnv();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: env.MAX_RESUME_SIZE_BYTES,
      files: 1
    }
  });

  const handleUploadMiddleware = (req: Request, res: Response, next: NextFunction) => {
    upload.single("file")(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          next(
            new BadRequestError(
              `File exceeds maximum allowed size of ${env.MAX_RESUME_SIZE_BYTES} bytes`,
              "FILE_TOO_LARGE"
            )
          );
          return;
        }
        next(new BadRequestError(err.message, "UPLOAD_ERROR"));
        return;
      }
      next(err);
    });
  };

  router.use(requireAuth, requireRole("CANDIDATE", "ADMIN"));

  router.post("/", handleUploadMiddleware, async (req, res, next) => {
    try {
      if (!req.file) {
        throw new BadRequestError("Missing resume file field 'file'", "MISSING_FILE");
      }
      const replaceResumeId =
        typeof req.query.replaceResumeId === "string"
          ? UuidSchema.parse(req.query.replaceResumeId)
          : undefined;

      const detail = await service.uploadResume({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        originalFilename: req.file.originalname,
        declaredMime: req.file.mimetype,
        buffer: req.file.buffer,
        replaceResumeId,
        meta: extractMeta(req)
      });
      res.status(201).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/replace", handleUploadMiddleware, async (req, res, next) => {
    try {
      const targetId = UuidSchema.parse(req.params.id);
      if (!req.file) {
        throw new BadRequestError("Missing resume file field 'file'", "MISSING_FILE");
      }
      const detail = await service.uploadResume({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        originalFilename: req.file.originalname,
        declaredMime: req.file.mimetype,
        buffer: req.file.buffer,
        replaceResumeId: targetId,
        meta: extractMeta(req)
      });
      res.status(201).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.get("/", async (req, res, next) => {
    try {
      const items = await service.listMyResumes(req.auth!.userId);
      res.status(200).json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const resumeId = UuidSchema.parse(req.params.id);
      const detail = await service.getResumeDetail({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        resumeId
      });
      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/download", async (req, res, next) => {
    try {
      const resumeId = UuidSchema.parse(req.params.id);
      const result = await service.downloadResume({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        resumeId,
        meta: extractMeta(req)
      });
      res.setHeader("content-type", result.mimeType);
      res.setHeader("content-disposition", `attachment; filename="${result.filename}"`);
      res.setHeader("x-content-type-options", "nosniff");
      res.status(200).send(result.buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/reparse", async (req, res, next) => {
    try {
      const resumeId = UuidSchema.parse(req.params.id);
      const detail = await service.reparseResume({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        resumeId,
        meta: extractMeta(req)
      });
      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const resumeId = UuidSchema.parse(req.params.id);
      await service.deleteResume({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        resumeId,
        meta: extractMeta(req)
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
