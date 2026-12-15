import net from "node:net";
import type { DependencyHealth } from "@interviewer/shared-contracts";
import { getEnv } from "../config/env.js";

function elapsed(start: number): number {
  return Math.round(performance.now() - start);
}

export async function checkCodeRunnerHealth(): Promise<DependencyHealth> {
  const env = getEnv();
  if (!env.CODE_RUNNER_URL) {
    return { status: "healthy", latencyMs: null, detail: "not configured" };
  }
  const start = performance.now();
  try {
    const response = await fetch(new URL("/health", env.CODE_RUNNER_URL), {
      redirect: "error",
      signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) {
      return {
        status: "unhealthy",
        latencyMs: elapsed(start),
        detail: `HTTP ${response.status}`
      };
    }
    return { status: "healthy", latencyMs: elapsed(start) };
  } catch (err) {
    return {
      status: "unhealthy",
      latencyMs: elapsed(start),
      detail: err instanceof Error ? err.name : "Unknown code-runner error"
    };
  }
}

export async function checkClamAvHealth(): Promise<DependencyHealth> {
  const env = getEnv();
  if (!env.CLAMAV_ENABLED) {
    return { status: "healthy", latencyMs: null, detail: "disabled" };
  }
  const start = performance.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT });
    let settled = false;
    const finish = (status: "healthy" | "unhealthy", detail?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ status, latencyMs: elapsed(start), detail });
    };
    const timer = setTimeout(() => finish("unhealthy", "connection timeout"), 2500);
    timer.unref();
    socket.once("connect", () => {
      clearTimeout(timer);
      finish("healthy");
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      finish("unhealthy", err.name);
    });
  });
}
