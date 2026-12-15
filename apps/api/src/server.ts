import http from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { closeRedisClient } from "./lib/redis.js";
import { createInterviewSessionService } from "./modules/interview-sessions/interviewSession.service.js";
import { createResumeService } from "./modules/resumes/resumes.service.js";

async function bootstrap() {
  const env = getEnv();
  const app = createApp();
  const httpServer = http.createServer(app);

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN,
      credentials: true
    }
  });

  io.on("connection", (socket) => {
    logger.info({ socketId: socket.id }, "Socket.IO client connected");
    socket.emit("system:connected", {
      service: "api",
      timestamp: new Date().toISOString()
    });
    socket.on("disconnect", (reason) => {
      logger.info({ socketId: socket.id, reason }, "Socket.IO client disconnected");
    });
  });

  httpServer.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT }, "Main API backend listening");
  });

  // Periodic retention cleanup every 6 hours (unref'd so shutdown is immediate).
  // Each sweep is isolated so one failure cannot block the others.
  const resumeService = createResumeService();
  const interviewSessionService = createInterviewSessionService();
  const retentionInterval = setInterval(() => {
    void resumeService.purgeExpiredResumes().catch((err) => {
      logger.warn({ err }, "Scheduled resume retention purge failed");
    });
    void interviewSessionService.purgeExpiredRetentionData().catch((err) => {
      logger.warn({ err }, "Scheduled interview retention purge failed");
    });
  }, 6 * 60 * 60 * 1000);
  retentionInterval.unref();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down API server...");
    clearInterval(retentionInterval);
    io.close();
    httpServer.close(async () => {
      await closeRedisClient();
      await prisma.$disconnect();
      logger.info("Shutdown complete");
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  logger.error({ err }, "Failed to start API server");
  process.exit(1);
});
