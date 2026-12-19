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
import { LocalVoiceInterview } from "./features/interview/LocalVoiceInterview";
import { ResumeSection } from "./features/resumes/ResumeSection";
import { AppIcon } from "./components/AppIcon";
import { WelcomePanel } from "./components/WelcomePanel";
import { API_BASE_URL, ApiClientError, apiFetch } from "./lib/apiClient";

type ActiveTab =
  | "overview"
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
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : status === "degraded" || status === "REVIEWER"
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-sky-50 text-sky-800 border-sky-200";

  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium uppercase ${styles}`}>
      {status}
    </span>
  );
}

function DependencyRow({ name, dep }: { name: string; dep: DependencyHealth }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div>
        <p className="text-sm font-medium text-slate-800">{name}</p>
        {dep.detail && <p className="mt-0.5 text-sm text-rose-700">{dep.detail}</p>}
      </div>
      <div className="flex items-center gap-3">
        {typeof dep.latencyMs === "number" && (
          <span className="text-sm text-slate-600">{dep.latencyMs} ms</span>
        )}
        <StatusBadge status={dep.status} />
      </div>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<ActiveTab>("overview");
  const [interviewChannel, setInterviewChannel] = useState<"text" | "voice">("voice");
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [health, setHealth] = useState<ApiHealthResponse | null>(null);
  const [echoResult, setEchoResult] = useState<InternalEchoResponse | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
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
  const [resumesLoading, setResumesLoading] = useState(true);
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
    setResumesLoading(true);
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
    } finally {
      setResumesLoading(false);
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
      setResumesLoading(true);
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
    setAuthBusy(true);
    try {
      const path = authMode === "register" ? "/api/v1/auth/register" : "/api/v1/auth/login";
      const body =
        authMode === "register" ? { email, password, fullName } : { email, password };
      const raw = await apiFetch<unknown>(path, { method: "POST", body });
      const parsed = AuthSessionResponseSchema.parse(raw);
      setSession(parsed);
      setPassword("");
      setTab(parsed.candidateProfile ? "resumes" : "auth");
      setNotice(authMode === "register" ? "Account registered and signed in." : "Signed in.");
    } catch (err) {
      handleError(err);
    } finally {
      setAuthBusy(false);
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
      setTab("overview");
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
    if (!session) {
      setError("Sign in as an administrator to test the internal AI bridge.");
      return;
    }
    try {
      const result = await apiFetch<InternalEchoResponse>("/api/v1/system/ai-ping", {
        method: "POST",
        accessToken: session.accessToken,
        onSessionRefreshed: setSession,
        retryOn401: true,
        body: { message: "web-console-ping" }
      });
      setEchoResult(InternalEchoResponseSchema.parse(result));
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-emerald-800 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>
      <div className="min-h-screen">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <button type="button" onClick={() => setTab("overview")} className="flex min-w-0 items-center gap-3 text-left" aria-label="AI Autonomous Interviewer home">
            <span className="rounded-xl bg-emerald-900 p-2.5 text-white"><AppIcon name="spark" className="h-6 w-6" /></span>
            <div><h1 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">AI Autonomous Interviewer</h1><p className="mt-0.5 text-xs tracking-wide text-slate-500">A space to prepare for what’s next.</p></div>
          </button>
          <div className="flex items-center gap-3">
            {session ? <>
              <button aria-label="My profile" onClick={() => setTab("candidate")} className="secondary-button !px-3 !py-2"><AppIcon name="user" className="h-4 w-4" /><span className="hidden sm:inline">My profile</span></button>
              <button onClick={() => void handleLogout(false)} className="text-sm font-medium text-slate-600 hover:text-slate-900">Sign out</button>
            </> : <button onClick={() => setTab("auth")} className="secondary-button !px-4 !py-2">Sign In<AppIcon name="arrow" className="h-4 w-4" /></button>}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-5 pb-8 pt-5 sm:px-8 sm:pt-6">
      <nav aria-label="Primary" className="mb-7 flex flex-wrap gap-1.5 sm:mb-8">
        {([
          ["overview", "Overview", "home"],
          ["resumes", "My resume", "resume"],
          ["live-interview", "Interview practice", "practice"],
          ["company-prep", "Company prep", "company"]
        ] as const).map(([id, label, icon]) => <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined} className={`nav-item ${tab === id ? "nav-item-active" : ""}`}><AppIcon name={icon} className="h-4 w-4 shrink-0" />{label}</button>)}
      </nav>
      <main id="main-content" tabIndex={-1} className="min-w-0 outline-none">
      {tab === "overview" && <WelcomePanel signedIn={Boolean(session)} onStart={() => setTab(session ? "resumes" : "auth")} onPractice={() => setTab("live-interview")} />}
      {tab !== "overview" && tab !== "resumes" && <div className="mb-7">
        <p className="eyebrow">{tab === "auth" || tab === "candidate" ? "Your account" : tab === "admin" || tab === "diagnostics" ? "Workspace tools" : "Your preparation workspace"}</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{{ auth: session ? "Account & sessions" : "A better answer starts here.", candidate: "Profile & privacy", resumes: "Your experience, in focus.", "company-prep": "Prepare for a specific company.", "live-interview": "Make room for practice.", admin: "Administration", diagnostics: "Service health" }[tab]}</h2>
      </div>}
      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="rounded px-1 text-rose-700 hover:text-slate-900"
          >
            ×
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mb-5 flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800"
        >
          <span>{notice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setNotice(null)}
            className="rounded px-1 text-emerald-800 hover:text-slate-900"
          >
            ×
          </button>
        </div>
      )}

      {tab === "auth" && (
        <section className="space-y-6">
          {!session ? (
            <div className="grid gap-8 lg:grid-cols-[1fr_1.1fr]">
            <div className="hidden rounded-2xl bg-[#eaf2ed] p-7 sm:p-10 lg:block">
              <span className="inline-flex rounded-xl bg-white p-3 text-emerald-800"><AppIcon name="resume" className="h-7 w-7" /></span>
              <h3 className="mt-6 max-w-sm text-3xl font-semibold leading-tight tracking-tight text-slate-900">Start with the work<br />you already know.</h3>
              <p className="mt-4 max-w-sm text-base leading-7 text-slate-600">Your projects give you something to talk about. We help you practise explaining the decisions, technologies, and ideas behind them.</p>
              <ol className="mt-8 space-y-5">{["Upload and review your resume", "Practise questions about your experience", "Learn from your interview feedback"].map((label, index) => <li key={label} className="flex items-center gap-3 text-sm text-slate-700"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-emerald-900/15 text-xs font-bold text-emerald-800">{index + 1}</span>{label}</li>)}</ol>
            </div>
            <form
              onSubmit={(e) => void handleAuthSubmit(e)}
              className="space-y-5 rounded-2xl border border-slate-200 bg-white p-7 sm:p-10"
            >
              <div><h3 className="text-xl font-semibold text-slate-900">{authMode === "login" ? "Welcome back" : "Create your account"}</h3><p className="mt-2 text-sm leading-6 text-slate-600">{authMode === "login" ? "Sign in to continue your interview preparation." : "Keep your resume and interview practice in one place."}</p></div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setAuthMode("login")}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    authMode === "login" ? "bg-emerald-800 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode("register")}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    authMode === "register" ? "bg-emerald-800 text-white" : "bg-slate-100 text-slate-700"
                  }`}
                >
                  Register Candidate
                </button>
              </div>

              {authMode === "register" && (
                <div>
                  <label htmlFor="auth-full-name" className="mb-1 block text-sm text-slate-600">Full Name</label>
                  <input
                    id="auth-full-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1 block text-sm text-slate-600">Email</label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1 block text-sm text-slate-600">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={authMode === "login" ? "current-password" : "new-password"}
                  minLength={8}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              {authMode === "register" && <p className="text-xs leading-5 text-slate-500">Use at least 8 characters, including uppercase and lowercase letters and a number.</p>}
              <button
                type="submit"
                disabled={authBusy}
                className="primary-button w-full justify-center disabled:opacity-60"
              >
                {authBusy ? "Please wait…" : authMode === "register" ? "Create Account" : "Sign In"}
              </button>
            </form>
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Active Sessions</h2>
                  <p className="text-sm text-slate-600">
                    Manage the devices where you are signed in.
                  </p>
                </div>
                <button
                  onClick={() => void handleLogout(true)}
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-sm text-rose-800 hover:bg-rose-100"
                >
                  Revoke All Sessions
                </button>
              </div>
              <div className="space-y-2">
                {activeSessions.length === 0 && (
                  <p className="rounded-lg border border-dashed border-slate-200 px-3.5 py-4 text-sm text-slate-600">
                    No active sessions to show.
                  </p>
                )}
                {activeSessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <p className="break-all font-mono text-xs text-slate-600">{s.id}</p>
                      <p className="text-slate-600">{s.userAgent ?? "Unknown client"}</p>
                    </div>
                    <span className="text-slate-600">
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
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center sm:py-16"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800"><AppIcon name="practice" className="h-7 w-7" /></span><h3 className="mt-5 text-xl font-semibold text-slate-900">Keep your profile up to date</h3><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">Sign in as a candidate to manage your profile and privacy consents.</p><button onClick={() => setTab("auth")} className="primary-button mt-6">Sign in to get started<AppIcon name="arrow" /></button></div>
          ) : (
            <>
              <form
                onSubmit={(e) => void handleProfileSave(e)}
                className="space-y-4 rounded-xl border border-slate-200 bg-white p-6"
              >
                <h2 className="text-sm font-semibold text-slate-900">Candidate Profile</h2>
                <div>
                  <label htmlFor="profile-full-name" className="mb-1 block text-sm text-slate-600">Full Name</label>
                  <input
                    id="profile-full-name"
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="profile-years" className="mb-1 block text-sm text-slate-600">Years Experience</label>
                    <input
                      id="profile-years"
                      type="number"
                      step="0.5"
                      min="0"
                      max="70"
                      value={editYearsExp}
                      onChange={(e) => setEditYearsExp(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-target-roles" className="mb-1 block text-sm text-slate-600">
                      Target Roles (comma-separated)
                    </label>
                    <input
                      id="profile-target-roles"
                      type="text"
                      value={editTargetRoles}
                      onChange={(e) => setEditTargetRoles(e.target.value)}
                      placeholder="Backend Engineer, Systems Engineer"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800"
                >
                  Save Profile
                </button>
              </form>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="text-sm font-semibold text-slate-900">Privacy & Consent Records</h2>
                <p className="text-sm text-slate-600">
                  Local voice interviews require microphone permission. The local model processes the audio in memory, and the voice session clears when it ends.
                </p>
                {CONSENT_TYPES.map((type) => {
                  const latest = latestConsents[type];
                  const granted = latest?.granted ?? false;
                  return (
                    <div
                      key={type}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-4"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-800">{{ DATA_PROCESSING: "Resume and answer processing", TRANSCRIPT_RETENTION: "Save interview transcripts", MICROPHONE_STREAMING: "Use microphone for voice practice" }[type]}</p>
                        <p className="text-sm text-slate-600">
                          {latest
                            ? `${latest.granted ? "Granted" : "Revoked"} on ${new Date(latest.grantedAt).toLocaleString()}`
                            : "Not yet recorded"}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => void handleConsentToggle(type, true)}
                          className={`rounded px-3 py-1 text-sm ${
                            granted
                              ? "bg-emerald-700 text-white"
                              : "border border-slate-300 bg-slate-100 text-slate-700"
                          }`}
                        >
                          Grant
                        </button>
                        <button
                          onClick={() => void handleConsentToggle(type, false)}
                          className={`rounded px-3 py-1 text-sm ${
                            latest && !granted
                              ? "bg-rose-700 text-white"
                              : "border border-slate-300 bg-slate-100 text-slate-700"
                          }`}
                        >
                          Revoke
                        </button>
                      </div>
                    </div>
                  );
                })}
                {consents.length > 0 && (
                  <p className="pt-1 text-sm text-slate-600">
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
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center sm:py-16"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800"><AppIcon name="resume" className="h-7 w-7" /></span><h3 className="mt-5 text-xl font-semibold text-slate-900">Bring your projects into the conversation</h3><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">Sign in as a candidate to upload and review your resumes.</p><button onClick={() => setTab("auth")} className="primary-button mt-6">Sign in to get started<AppIcon name="arrow" /></button></div>
        ) : (
          <ResumeSection
            resumes={resumes}
            selectedResume={selectedResume}
            uploadingResume={uploadingResume}
            onUpload={(f, replaceId) => void handleResumeUpload(f, replaceId)}
            onSelect={(id) => void handleSelectResume(id)}
            onReparse={(id) => void handleReparseResume(id)}
            onDelete={(id) => void handleDeleteResume(id)}
            onStartPractice={() => setTab("live-interview")}
          />
        )
      )}

      {tab === "company-prep" && (
        !session ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center sm:py-16"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800"><AppIcon name="practice" className="h-7 w-7" /></span><h3 className="mt-5 text-xl font-semibold text-slate-900">Add a company to your preparation</h3><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">Please sign in first to configure company-specific question sets.</p><button onClick={() => setTab("auth")} className="primary-button mt-6">Sign in to get started<AppIcon name="arrow" /></button></div>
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
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center sm:py-16"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800"><AppIcon name="practice" className="h-7 w-7" /></span><h3 className="mt-5 text-xl font-semibold text-slate-900">Your next interview starts with practice</h3><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">Please sign in first to start or recover an interview session.</p><button onClick={() => setTab("auth")} className="primary-button mt-6">Sign in to get started<AppIcon name="arrow" /></button></div>
        ) : (
          <div className="space-y-5">
            {session.candidateProfile && <div role="group" aria-label="Interview mode" className="flex flex-wrap gap-2">
              <button type="button" className="rounded-lg border border-slate-300 px-4 py-2 aria-pressed:bg-emerald-100" aria-pressed={interviewChannel === "text"} onClick={() => setInterviewChannel("text")}>Text and coding</button>
              <button type="button" className="rounded-lg border border-slate-300 px-4 py-2 aria-pressed:bg-emerald-100" aria-pressed={interviewChannel === "voice"} onClick={() => setInterviewChannel("voice")}>Local voice</button>
            </div>}
            {session.candidateProfile && interviewChannel === "voice" ? <LocalVoiceInterview
              key={session.user.id}
              resume={selectedResume}
              resumeLoading={resumesLoading}
              allowed={consents.find((consent) => consent.candidateId === session.candidateProfile?.id &&
                consent.sessionId === null && consent.consentType === "MICROPHONE_STREAMING")?.granted === true}
              onManageConsent={() => setTab("candidate")}
            /> : <InterviewSessionSection
            session={session}
            onSessionRefreshed={setSession}
            resumes={resumes}
            onError={handleError}
            onNotice={setNotice}
            preferredResumeId={selectedResume?.id}
          />}
          </div>
        )
      )}

      {tab === "admin" && (
        <section className="space-y-6">
          {!session || session.user.role !== "ADMIN" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
              Admin role required to access user management, system configuration, and audit logs.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="mb-3 text-sm font-semibold text-slate-900">Users & RBAC</h2>
                <div className="space-y-2">
                  {adminUsers.length === 0 && (
                    <p className="rounded-lg border border-dashed border-slate-200 px-3.5 py-4 text-sm text-slate-600">
                      No users loaded. Refresh after signing in as an administrator.
                    </p>
                  )}
                  {adminUsers.map((u) => (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium text-slate-800">{u.email}</p>
                        <p className="text-slate-600">{u.id}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Role for ${u.email}`}
                          value={u.role}
                          onChange={(e) =>
                            void handleAdminRoleChange(u.id, e.target.value as UserRole)
                          }
                          className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-sm text-slate-800"
                        >
                          <option value="CANDIDATE">CANDIDATE</option>
                          <option value="REVIEWER">REVIEWER</option>
                          <option value="ADMIN">ADMIN</option>
                        </select>
                        <button
                          onClick={() => void handleAdminStatusToggle(u.id, !u.isActive)}
                          className={`rounded px-2.5 py-1 text-sm ${
                            u.isActive
                              ? "bg-emerald-50 text-emerald-800"
                              : "bg-rose-50 text-rose-700"
                          }`}
                        >
                          {u.isActive ? "Active" : "Disabled"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="mb-3 text-sm font-semibold text-slate-900">
                  Recent Audit Logs ({auditLogs.length})
                </h2>
                <div
                  className="max-h-72 space-y-2 overflow-y-auto"
                  tabIndex={0}
                  aria-label="Recent audit logs"
                >
                  {auditLogs.length === 0 && (
                    <p className="rounded-lg border border-dashed border-slate-200 px-3.5 py-4 text-sm text-slate-600">
                      No audit events recorded yet.
                    </p>
                  )}
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded border border-slate-200 bg-slate-50 p-2.5 text-sm"
                    >
                      <div className="flex justify-between text-slate-700">
                        <span className="font-semibold">{log.action}</span>
                        <span className="text-slate-600">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-600">
                        {log.resourceType} {log.resourceId ?? ""}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="mb-2 text-sm font-semibold text-slate-900">
                  System Config Entries ({systemConfigs.length})
                </h2>
                <pre className="overflow-x-auto rounded bg-white p-3 text-sm text-slate-700">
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
              className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {loadingHealth ? "Checking..." : "Refresh Health"}
            </button>
          </div>
          {loadingHealth && !health && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600"
            >
              Checking dependency health…
            </div>
          )}
          {!loadingHealth && !health && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
              Health data is unavailable. Refresh to retry against the API.
            </div>
          )}
          {health && (
            <div className="space-y-3">
              <DependencyRow name="PostgreSQL (Prisma)" dep={health.dependencies.postgres} />
              <DependencyRow name="Redis (Locks & Queues)" dep={health.dependencies.redis} />
              <DependencyRow name="Qdrant (Vector DB)" dep={health.dependencies.qdrant} />
              <DependencyRow name="Python AI Service (FastAPI)" dep={health.dependencies.aiService} />
              {health.dependencies.codeRunner && (
                <DependencyRow name="Coding Sandbox Runner" dep={health.dependencies.codeRunner} />
              )}
              {health.dependencies.clamav && (
                <DependencyRow name="ClamAV Malware Scanner" dep={health.dependencies.clamav} />
              )}
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium text-slate-800">
                  Signed Node ↔ Python AI Service Bridge Check
                </h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Verifies HMAC-SHA256 authenticated internal communication.
                </p>
              </div>
              <button
                onClick={() => void testAiBridge()}
                className="rounded-lg border border-slate-300 bg-slate-100 px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-200"
              >
                Test AI Ping
              </button>
            </div>
            {echoResult && (
              <pre className="mt-4 overflow-x-auto rounded-lg bg-white p-3 text-sm text-emerald-800">
                {JSON.stringify(echoResult, null, 2)}
              </pre>
            )}
          </div>
        </section>
      )}
      </main>
      <footer className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6 text-xs text-slate-600">
        <p>AI Autonomous Interviewer <span className="mx-2 text-slate-600">/</span> Built around your experience.</p>
        <details className="relative"><summary className="cursor-pointer rounded px-2 py-2 font-medium text-slate-600 hover:text-slate-900">Account & tools</summary><div className="absolute bottom-full right-0 z-20 mb-2 min-w-52 space-y-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <button className="tool-menu-item" onClick={() => setTab("auth")}>{session ? "Account & sessions" : "Sign in / Create account"}</button>
          {session && <button className="tool-menu-item" onClick={() => setTab("candidate")}>Profile & privacy</button>}
          {session?.user.role === "ADMIN" && <button className="tool-menu-item" onClick={() => setTab("admin")}>Admin & Audit</button>}
          <button className="tool-menu-item" onClick={() => setTab("diagnostics")}>System Diagnostics</button>
        </div></details>
      </footer>
      </div>
      </div>
    </>
  );
}
