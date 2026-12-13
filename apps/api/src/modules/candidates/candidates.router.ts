import { Router, type Request } from "express";
import {
  RecordConsentRequestSchema,
  UpdateCandidateProfileRequestSchema
} from "@interviewer/shared-contracts";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import type { RequestMeta } from "../auth/auth.service.js";
import {
  getMyCandidateProfile,
  listMyConsents,
  recordMyConsent,
  updateMyCandidateProfile
} from "./candidates.service.js";

function extractMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent"),
    correlationId: req.correlationId
  };
}

export function createCandidatesRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireRole("CANDIDATE", "ADMIN"));

  router.get("/me", async (req, res, next) => {
    try {
      const profile = await getMyCandidateProfile(req.auth!.userId);
      res.status(200).json(profile);
    } catch (err) {
      next(err);
    }
  });

  router.patch("/me", async (req, res, next) => {
    try {
      const input = UpdateCandidateProfileRequestSchema.parse(req.body);
      const updated = await updateMyCandidateProfile({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        input,
        meta: extractMeta(req)
      });
      res.status(200).json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.get("/me/consents", async (req, res, next) => {
    try {
      const consents = await listMyConsents(req.auth!.userId);
      res.status(200).json(consents);
    } catch (err) {
      next(err);
    }
  });

  router.post("/me/consents", async (req, res, next) => {
    try {
      const input = RecordConsentRequestSchema.parse(req.body);
      const consent = await recordMyConsent({
        userId: req.auth!.userId,
        actorRole: req.auth!.role,
        input,
        meta: extractMeta(req)
      });
      res.status(201).json(consent);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
