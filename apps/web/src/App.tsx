import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiHealthResponseSchema,
  AuthSessionResponseSchema,
  InternalEchoResponseSchema,
  type ApiHealthResponse,
  type AuditLogDto,
  type AuthSessionItem,
  type AuthSessionResponse,
  type CandidateConsentDto,
  type CandidateProfileDto,
  type ConsentType,
  type DependencyHealth,
  type InternalEchoResponse,
  type ResumeDetailDto,
  type ResumeListItemDto,
  type SystemConfigDto,
  type UserRole,
  type UserSummary
} from "@interviewer/shared-contracts";
import { CompanyIntelligenceSection } from "./features/company-intelligence/CompanyIntelligenceSection";
import { InterviewSessionSection } from "./features/interview/InterviewSessionSection";
import { ResumeSection } from "./features/resumes/ResumeSection";
import { API_BASE_URL, ApiClientError, apiFetch } from "./lib/apiClient";

type ActiveTab =
  | "diagnostics"
  | "auth"
  | "candidate"
  | "resumes"
  | "company-prep"
  | "live-interview"
  | "admin";

const CONSENT_TYPES: ConsentType[] = [
  "DATA_PROCESSING",
  "TRANSCRIPT_RETENTION",
  "MICROPHONE_STREAMING"
];

function StatusBadge({ status }: { status: string }) {
  const styles =
    status === "healthy" || status === "ADMIN" || status === "ACTIVE"
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : status === "degraded" || status === "REVIEWER"
        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
        : "bg-sky-500/15 text-sky-300 border-sky-500/30";

  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium uppercase ${styles}`}>
      {status}
    </span>
  );
}

function DependencyRow({ name, dep }: { name: string; dep: DependencyHealth }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-3">
      <div>
        <p className="text-sm font-medium text-slate-200">{name}</p>
        {dep.detail && <p className="mt-0.5 text-xs text-rose-400">{dep.detail}</p>}
      </div>
      <div className="flex items-center gap-3">
        {typeof dep.latencyMs === "number" && (
          <span className="text-xs text-slate-400">{dep.latencyMs} ms</span>
        )}
        <StatusBadge status={dep.status} />
      </div>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<ActiveTab>("auth");
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [health, setHealth] = useState<ApiHealthResponse | null>(null);
  const [echoResult, setEchoResult] = useState<InternalEchoResponse | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [activeSessions, setActiveSessions] = useState<AuthSessionItem[]>([]);

  const [profile, setProfile] = useState<CandidateProfileDto | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editYearsExp, setEditYearsExp] = useState("");
  const [editTargetRoles, setEditTargetRoles] = useState("");
  const [consents, setConsents] = useState<CandidateConsentDto[]>([]);
  const [latestConsents, setLatestConsents] = useState<Partial<Record<ConsentType, CandidateConsentDto>>>({});

  const [resumes, setResumes] = useState<ResumeListItemDto[]>([]);
  const [selectedResume, setSelectedResume] = useState<ResumeDetailDto | null>(null);
  const [uploadingResume, setUploadingResume] = useState(false);

  const [adminUsers, setAdminUsers] = useState<UserSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [systemConfigs, setSystemConfigs] = useState<SystemConfigDto[]>([]);

  const handleError = (err: unknown) => {
    if (err instanceof ApiClientError) {
      setError(`[${err.code}] ${err.message}`);
    } else {
      setError(err instanceof Error ? err.message : "Unexpected error");
    }
  };

  const fetchHealth = useCallback(async () => {
    setLoadingHealth(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/health/ready`);
      const json = await res.json();
      setHealth(ApiHealthResponseSchema.parse(json));
    } catch (err) {
      handleError(err);
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  const loadSessions = useCallback(async (token: string) => {
    try {
      const res = await apiFetch<{ sessions: AuthSessionItem[] }>("/api/v1/auth/sessions", {
        accessToken: token,
        onSessionRefreshed: setSession,
        retryOn401: true
      });
      setActiveSessions(res.sessions);
    } catch (err) {
      handleError(err);
    }
  }, []);

  const loadCandidateData = useCallback(async (token: string) => {
    try {
      const [prof, cons] = await Promise.all([
        apiFetch<CandidateProfileDto>("/api/v1/candidates/me", {
          accessToken: token,
          onSessionRefreshed: setSession,
          retryOn401: true
        }),
        apiFetch<{
          latestByType: Partial<Record<ConsentType, CandidateConsentDto>>;
          history: CandidateConsentDto[];
        }>("/api/v1/candidates/me/consents", {
          accessToken: token,
          onSessionRefreshed: setSession,
          retryOn401: true
        })
      ]);
      setProfile(prof);
      setEditFullName(prof.fullName);
      setEditYearsExp(prof.yearsExperience !== null ? String(prof.yearsExperience) : "");
      setEditTargetRoles(prof.targetRoles.join(", "));
      setLatestConsents(cons.latestByType);
      setConsents(cons.history);
    } catch (err) {
      handleError(err);
    }
  }, []);

  const loadResumes = useCallback(async (token: string) => {
    try {
      const res = await apiFetch<{ items: ResumeListItemDto[] }>("/api/v1/resumes", {
        accessToken: token,
        onSessionRefreshed: setSession,
        retryOn401: true
      });
      setResumes(res.items);
      const firstActive = res.items.find((r) => r.isActive) ?? res.items[0];
      if (firstActive) {
        const detail = await apiFetch<ResumeDetailDto>(`/api/v1/resumes/${firstActive.id}`, {
          accessToken: token,
          onSessionRefreshed: setSession,
          retryOn401: true
        });
        setSelectedResume(detail);
      } else {
        setSelectedResume(null);
      }
    } catch (err) {
      handleError(err);
    }
  }, []);

  const loadAdminData = useCallback(async (token: string) => {
    try {
      const [usersRes, logsRes, cfgRes] = await Promise.all([
        apiFetch<{ items: UserSummary[]; total: number }>("/api/v1/admin/users?limit=25", {
          accessToken: token,
          onSessionRefreshed: setSession,
          retryOn401: true
        }),
        apiFetch<{ items: AuditLogDto[]; total: number }>("/api/v1/admin/audit-logs?limit=25", {
          accessToken: token,
          onSessionRefreshed: setSession,
          retryOn401: true
        }),
        apiFetch<{ items: SystemConfigDto[] }>("/api/v1/admin/config", {
          accessToken: token,
          onSessionRefreshed: setSession,
          retryOn401: true
        })
      ]);
      setAdminUsers(usersRes.items);
      setAuditLogs(logsRes.items);
      setSystemConfigs(cfgRes.items);
    } catch (err) {
      handleError(err);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  useEffect(() => {
    if (!session) {
      setActiveSessions([]);
      setProfile(null);
      setConsents([]);
      setResumes([]);
      setSelectedResume(null);
      setAdminUsers([]);
      setAuditLogs([]);
      return;
    }
    void loadSessions(session.accessToken);
    if (session.candidateProfile) {
      void loadCandidateData(session.accessToken);
      void loadResumes(session.accessToken);
    }
    if (session.user.role === "ADMIN") {
      void loadAdminData(session.accessToken);
    }
  }, [session, loadSessions, loadCandidateData, loadResumes, loadAdminData]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const path = authMode === "register" ? "/api/v1/auth/register" : "/api/v1/auth/login";
      const body =
        authMode === "register" ? { email, password, fullName } : { email, password };
      const raw = await apiFetch<unknown>(path, { method: "POST", body });
      const parsed = AuthSessionResponseSchema.parse(raw);
      setSession(parsed);
      setPassword("");
      setNotice(authMode === "register" ? "Account registered and signed in." : "Signed in.");
    } catch (err) {
      handleError(err);
    }
  };

  const handleLogout = async (all = false) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch<void>(all ? "/api/v1/auth/logout-all" : "/api/v1/auth/logout", {
        method: "POST",
        accessToken: session?.accessToken ?? null,
        body: {}
      });
      setSession(null);
      setNotice(all ? "Logged out from all active sessions." : "Logged out.");
    } catch (err) {
      handleError(err);
    }
  };

  const handleProfileSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setError(null);
    setNotice(null);
    try {
      const targetRoles = editTargetRoles
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);
      const updated = await apiFetch<CandidateProfileDto>("/api/v1/candidates/me", {
        method: "PATCH",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true,
        body: {
          fullName: editFullName,
          yearsExperience: editYearsExp.trim() === "" ? null : Number(editYearsExp),
          targetRoles
        }
      });
      setProfile(updated);
      setNotice("Candidate profile updated.");
    } catch (err) {
      handleError(err);
    }
  };

  const handleConsentToggle = async (consentType: ConsentType, granted: boolean) => {
    if (!session) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch<CandidateConsentDto>("/api/v1/candidates/me/consents", {
        method: "POST",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true,
        body: { consentType, granted }
      });
      await loadCandidateData(session.accessToken);
      setNotice(`Consent ${consentType} recorded as ${granted ? "granted" : "revoked"}.`);
    } catch (err) {
      handleError(err);
    }
  };

  const handleResumeUpload = async (file: File | null, replaceId?: string) => {
    if (!session || !file) return;
    setUploadingResume(true);
    setError(null);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const path = replaceId ? `/api/v1/resumes/${replaceId}/replace` : "/api/v1/resumes";
      const detail = await apiFetch<ResumeDetailDto>(path, {
        method: "POST",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true,
        body: formData
      });
      setSelectedResume(detail);
      await loadResumes(session.accessToken);
      setNotice(
        detail.parseStatus === "COMPLETED"
          ? "Resume scanned, encrypted, and analyzed."
          : `Resume stored (${detail.parseStatus}): ${detail.parseError ?? "Pending analysis"}`
      );
    } catch (err) {
      handleError(err);
    } finally {
      setUploadingResume(false);
    }
  };

  const handleSelectResume = async (resumeId: string) => {
    if (!session) return;
    setError(null);
    try {
      const detail = await apiFetch<ResumeDetailDto>(`/api/v1/resumes/${resumeId}`, {
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true
      });
      setSelectedResume(detail);
    } catch (err) {
      handleError(err);
    }
  };

  const handleDeleteResume = async (resumeId: string) => {
    if (!session) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch<void>(`/api/v1/resumes/${resumeId}`, {
        method: "DELETE",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true
      });
      await loadResumes(session.accessToken);
      setNotice("Resume deleted.");
    } catch (err) {
      handleError(err);
    }
  };

  const handleReparseResume = async (resumeId: string) => {
    if (!session) return;
    setError(null);
    setNotice(null);
    try {
      const detail = await apiFetch<ResumeDetailDto>(`/api/v1/resumes/${resumeId}/reparse`, {
        method: "POST",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true
      });
      setSelectedResume(detail);
      await loadResumes(session.accessToken);
      setNotice(`Resume re-analysis status: ${detail.parseStatus}`);
    } catch (err) {
      handleError(err);
    }
  };

  const handleAdminRoleChange = async (userId: string, role: UserRole) => {
    if (!session) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/users/${userId}/role`, {
        method: "PATCH",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true,
        body: { role }
      });
      await loadAdminData(session.accessToken);
      setNotice("User role updated.");
    } catch (err) {
      handleError(err);
    }
  };

  const handleAdminStatusToggle = async (userId: string, isActive: boolean) => {
    if (!session) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/users/${userId}/status`, {
        method: "PATCH",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true,
        body: { isActive }
      });
      await loadAdminData(session.accessToken);
      setNotice(`User ${isActive ? "activated" : "deactivated"}.`);
    } catch (err) {
      handleError(err);
    }
  };

  const testAiBridge = async () => {
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/system/ai-ping`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "web-console-ping" })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setEchoResult(InternalEchoResponseSchema.parse(await res.json()));
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-400">
            Phase 5 · Autonomous Technical Interview Engine
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-white">
            AI Autonomous Interviewer
          </h1>
        </div>
        {session && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-300">{session.user.email}</span>
            <StatusBadge status={session.user.role} />
            <button
              onClick={() => void handleLogout(false)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              Logout
            </button>
          </div>
        )}
      </header>

      <nav className="mb-6 flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            ["auth", "Auth & Sessions"],
            ["candidate", "Candidate Profile & Consents"],
            ["resumes", "Resumes & Analysis"],
            ["company-prep", "Company Interview Prep"],
            ["live-interview", "Live Interview"],
            ["admin", "Admin & Audit"],
            ["diagnostics", "System Diagnostics"]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
              tab === id
                ? "bg-sky-600 text-white"
                : "bg-slate-900 text-slate-400 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <div className="mb-5 rounded-lg border border-rose-500/40 bg-rose-950/40 p-3.5 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-5 rounded-lg border border-emerald-500/40 bg-emerald-950/40 p-3.5 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {tab === "auth" && (
        <section className="space-y-6">
          {!session ? (
            <form
              onSubmit={(e) => void handleAuthSubmit(e)}
              className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
            >
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAuthMode("login")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    authMode === "login" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode("register")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    authMode === "register" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  Register Candidate
                </button>
              </div>

              {authMode === "register" && (
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-slate-400">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  Password (min 8 chars, upper, lower, digit)
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>

              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
              >
                {authMode === "register" ? "Create Account" : "Sign In"}
              </button>
            </form>
          ) : (
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-white">Active Sessions</h2>
                  <p className="text-xs text-slate-400">
                    Token rotation & reuse protection enabled via HTTP-only cookie.
                  </p>
                </div>
                <button
                  onClick={() => void handleLogout(true)}
                  className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-900/50"
                >
                  Revoke All Sessions
                </button>
              </div>
              <div className="space-y-2">
                {activeSessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-mono text-slate-300">{s.id}</p>
                      <p className="text-slate-500">{s.userAgent ?? "Unknown client"}</p>
                    </div>
                    <span className="text-slate-400">
                      Expires {new Date(s.expiresAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {tab === "candidate" && (
        <section className="space-y-6">
          {!session || !profile ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
              Sign in as a candidate to manage your profile and privacy consents.
            </div>
          ) : (
            <>
              <form
                onSubmit={(e) => void handleProfileSave(e)}
                className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
              >
                <h2 className="text-sm font-semibold text-white">Candidate Profile</h2>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">Years Experience</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="70"
                      value={editYearsExp}
                      onChange={(e) => setEditYearsExp(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      Target Roles (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={editTargetRoles}
                      onChange={(e) => setEditTargetRoles(e.target.value)}
                      placeholder="Backend Engineer, Systems Engineer"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
                >
                  Save Profile
                </button>
              </form>

              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
                <h2 className="text-sm font-semibold text-white">Privacy & Consent Records</h2>
                <p className="text-xs text-slate-400">
                  Raw audio retention is disabled by policy. Consents are append-only and audited.
                </p>
                {CONSENT_TYPES.map((type) => {
                  const latest = latestConsents[type];
                  const granted = latest?.granted ?? false;
                  return (
                    <div
                      key={type}
                      className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3"
                    >
                      <div>
                        <p className="text-xs font-semibold text-slate-200">{type}</p>
                        <p className="text-xs text-slate-500">
                          {latest
                            ? `${latest.granted ? "Granted" : "Revoked"} on ${new Date(latest.grantedAt).toLocaleString()}`
                            : "Not yet recorded"}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => void handleConsentToggle(type, true)}
                          className={`rounded px-3 py-1 text-xs ${
                            granted
                              ? "bg-emerald-600 text-white"
                              : "border border-slate-700 bg-slate-800 text-slate-300"
                          }`}
                        >
                          Grant
                        </button>
                        <button
                          onClick={() => void handleConsentToggle(type, false)}
                          className={`rounded px-3 py-1 text-xs ${
                            latest && !granted
                              ? "bg-rose-600 text-white"
                              : "border border-slate-700 bg-slate-800 text-slate-300"
                          }`}
                        >
                          Revoke
                        </button>
                      </div>
                    </div>
                  );
                })}
                {consents.length > 0 && (
                  <p className="pt-1 text-xs text-slate-500">
                    Total recorded consent events: {consents.length}
                  </p>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {tab === "resumes" && (
        !session || !profile ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            Sign in as a candidate to upload and review your resumes.
          </div>
        ) : (
          <ResumeSection
            resumes={resumes}
            selectedResume={selectedResume}
            uploadingResume={uploadingResume}
            onUpload={(f, replaceId) => void handleResumeUpload(f, replaceId)}
            onSelect={(id) => void handleSelectResume(id)}
            onReparse={(id) => void handleReparseResume(id)}
            onDelete={(id) => void handleDeleteResume(id)}
          />
        )
      )}

      {tab === "company-prep" && (
        !session ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            Please sign in first to configure company-specific question sets.
          </div>
        ) : (
          <CompanyIntelligenceSection
            session={session}
            onSessionRefreshed={setSession}
            resumes={resumes}
            onError={handleError}
            onNotice={setNotice}
          />
        )
      )}

      {tab === "live-interview" && (
        !session ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            Please sign in first to start or recover an interview session.
          </div>
        ) : (
          <InterviewSessionSection
            session={session}
            onSessionRefreshed={setSession}
            resumes={resumes}
            onError={handleError}
            onNotice={setNotice}
          />
        )
      )}

      {tab === "admin" && (
        <section className="space-y-6">
          {!session || session.user.role !== "ADMIN" ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
              Admin role required to access user management, system configuration, and audit logs.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
                <h2 className="mb-3 text-sm font-semibold text-white">Users & RBAC</h2>
                <div className="space-y-2">
                  {adminUsers.map((u) => (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-medium text-slate-200">{u.email}</p>
                        <p className="text-slate-500">{u.id}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={u.role}
                          onChange={(e) =>
                            void handleAdminRoleChange(u.id, e.target.value as UserRole)
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                        >
                          <option value="CANDIDATE">CANDIDATE</option>
                          <option value="REVIEWER">REVIEWER</option>
                          <option value="ADMIN">ADMIN</option>
                        </select>
                        <button
                          onClick={() => void handleAdminStatusToggle(u.id, !u.isActive)}
                          className={`rounded px-2.5 py-1 text-xs ${
                            u.isActive
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {u.isActive ? "Active" : "Disabled"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
                <h2 className="mb-3 text-sm font-semibold text-white">
                  Recent Audit Logs ({auditLogs.length})
                </h2>
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded border border-slate-800 bg-slate-950/60 p-2.5 text-xs"
                    >
                      <div className="flex justify-between text-slate-300">
                        <span className="font-semibold">{log.action}</span>
                        <span className="text-slate-500">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-400">
                        {log.resourceType} {log.resourceId ?? ""}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
                <h2 className="mb-2 text-sm font-semibold text-white">
                  System Config Entries ({systemConfigs.length})
                </h2>
                <pre className="overflow-x-auto rounded bg-slate-950 p-3 text-xs text-slate-300">
                  {JSON.stringify(systemConfigs, null, 2)}
                </pre>
              </div>
            </>
          )}
        </section>
      )}

      {tab === "diagnostics" && (
        <section className="space-y-6">
          <div className="flex justify-end">
            <button
              onClick={() => void fetchHealth()}
              disabled={loadingHealth}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {loadingHealth ? "Checking..." : "Refresh Health"}
            </button>
          </div>
          {health && (
            <div className="space-y-3">
              <DependencyRow name="PostgreSQL (Prisma)" dep={health.dependencies.postgres} />
              <DependencyRow name="Redis (Locks & Queues)" dep={health.dependencies.redis} />
              <DependencyRow name="Qdrant (Vector DB)" dep={health.dependencies.qdrant} />
              <DependencyRow name="Python AI Service (FastAPI)" dep={health.dependencies.aiService} />
            </div>
          )}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium text-slate-200">
                  Signed Node ↔ Python AI Service Bridge Check
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Verifies HMAC-SHA256 authenticated internal communication.
                </p>
              </div>
              <button
                onClick={() => void testAiBridge()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Test AI Ping
              </button>
            </div>
            {echoResult && (
              <pre className="mt-4 overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-emerald-300">
                {JSON.stringify(echoResult, null, 2)}
              </pre>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
