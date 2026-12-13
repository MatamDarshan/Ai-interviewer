import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  AuthSessionResponse,
  InterviewReportDto,
  InterviewSessionDetailDto,
  ResumeListItemDto
} from "@interviewer/shared-contracts";
import { apiFetch } from "../../lib/apiClient";

const ACTIVE_SESSION_STORAGE_KEY = "ai_interviewer_active_session_id";

interface CompanyOption {
  id: string;
  slug: string;
  name: string;
  isSynthetic: boolean;
  jobRoles: Array<{ id: string; title: string; normalizedRole: string }>;
}

interface InterviewSessionSectionProps {
  session: AuthSessionResponse;
  onSessionRefreshed: (next: AuthSessionResponse | null) => void;
  resumes: ResumeListItemDto[];
  onError: (err: unknown) => void;
  onNotice: (msg: string | null) => void;
}

function formatClock(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function InterviewSessionSection({
  session,
  onSessionRefreshed,
  resumes,
  onError,
  onNotice
}: InterviewSessionSectionProps) {
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [sessionsList, setSessionsList] = useState<InterviewSessionDetailDto[]>([]);
  const [activeSession, setActiveSession] = useState<InterviewSessionDetailDto | null>(null);
  const [report, setReport] = useState<InterviewReportDto | null>(null);

  const [companySlug, setCompanySlug] = useState("");
  const [roleNormalized, setRoleNormalized] = useState("");
  const [resumeId, setResumeId] = useState("");
  const [durationMin, setDurationMin] = useState(45);
  const [questionCount, setQuestionCount] = useState(6);
  const [mandatoryTopicsInput, setMandatoryTopicsInput] = useState(
    "core-cs-fundamentals, jd-requirements, resume-projects"
  );

  const [answerText, setAnswerText] = useState("");
  const [codeSnippet, setCodeSnippet] = useState("");
  const [codeLanguage, setCodeLanguage] = useState("typescript");
  const [busy, setBusy] = useState(false);
  const [liveSec, setLiveSec] = useState(0);

  const loadSessionsAndCompanies = useCallback(async () => {
    try {
      const [coRes, sessRes] = await Promise.all([
        apiFetch<{ items: CompanyOption[] }>("/api/v1/companies", {
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true
        }),
        apiFetch<{ items: InterviewSessionDetailDto[] }>("/api/v1/interviews/sessions", {
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true
        })
      ]);
      setCompanies(coRes.items);
      setSessionsList(sessRes.items);

      if (coRes.items.length > 0 && !companySlug) {
        const first = coRes.items[0]!;
        setCompanySlug(first.slug);
        if (first.jobRoles.length > 0) {
          setRoleNormalized(first.jobRoles[0]!.normalizedRole);
        }
      }

      const savedId = window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      if (savedId && !activeSession) {
        const recovered = await apiFetch<InterviewSessionDetailDto>(
          `/api/v1/interviews/sessions/${savedId}`,
          {
            accessToken: session.accessToken,
            onSessionRefreshed,
            retryOn401: true
          }
        ).catch(() => null);
        if (recovered) {
          setActiveSession(recovered);
          setReport(recovered.report);
        }
      }
    } catch (err) {
      onError(err);
    }
  }, [session.accessToken, onSessionRefreshed, onError, companySlug, activeSession]);

  useEffect(() => {
    void loadSessionsAndCompanies();
  }, [loadSessionsAndCompanies]);

  useEffect(() => {
    const completed = resumes.find((r) => r.parseStatus === "COMPLETED" && r.isActive);
    if (completed && !resumeId) {
      setResumeId(completed.id);
    }
  }, [resumes, resumeId]);

  useEffect(() => {
    if (!activeSession) {
      setLiveSec(0);
      return;
    }
    window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, activeSession.id);
    setLiveSec(activeSession.elapsedActiveSec);
    if (activeSession.report) {
      setReport(activeSession.report);
    }
    if (activeSession.status !== "IN_PROGRESS") return;
    const timer = window.setInterval(() => {
      setLiveSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeSession]);

  const updateActiveSession = (next: InterviewSessionDetailDto) => {
    setActiveSession(next);
    setReport(next.report);
    setSessionsList((prev) => [next, ...prev.filter((s) => s.id !== next.id)]);
  };

  const handleCreateAndStart = async (e: FormEvent) => {
    e.preventDefault();
    if (!companySlug || !roleNormalized || !resumeId) {
      onNotice("Select a company, role, and completed analyzed resume first.");
      return;
    }
    setBusy(true);
    onNotice(null);
    try {
      const mandatoryTopics = mandatoryTopicsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await apiFetch<InterviewSessionDetailDto>("/api/v1/interviews/sessions", {
        method: "POST",
        accessToken: session.accessToken,
        onSessionRefreshed,
        retryOn401: true,
        body: {
          resumeId,
          companySlug,
          roleNormalized,
          targetDurationSec: durationMin * 60,
          targetQuestionCount: questionCount,
          mandatoryTopics:
            mandatoryTopics.length > 0
              ? mandatoryTopics
              : ["core-cs-fundamentals", "jd-requirements", "resume-projects"]
        }
      });

      const started = await apiFetch<InterviewSessionDetailDto>(
        `/api/v1/interviews/sessions/${created.id}/start`,
        {
          method: "POST",
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true,
          body: {}
        }
      );
      updateActiveSession(started);
      setAnswerText("");
      setCodeSnippet("");
      onNotice("Interview session created and started.");
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleLifecycle = async (action: "start" | "pause" | "resume" | "complete" | "cancel") => {
    if (!activeSession) return;
    setBusy(true);
    try {
      const updated = await apiFetch<InterviewSessionDetailDto>(
        `/api/v1/interviews/sessions/${activeSession.id}/${action}`,
        {
          method: "POST",
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true,
          body: { clientElapsedSec: liveSec }
        }
      );
      updateActiveSession(updated);
      onNotice(`Session updated: ${updated.status}`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAnswer = async (requestAssistance: "NONE" | "CLARIFICATION" | "HINT") => {
    if (!activeSession || !answerText.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ session: InterviewSessionDetailDto; duplicateIgnored: boolean }>(
        `/api/v1/interviews/sessions/${activeSession.id}/answers`,
        {
          method: "POST",
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true,
          body: {
            idempotencyKey: crypto.randomUUID(),
            answerText: answerText.trim(),
            codeSnippet: codeSnippet.trim() ? codeSnippet : undefined,
            codeLanguage: codeSnippet.trim() ? codeLanguage : undefined,
            requestAssistance,
            clientElapsedSec: liveSec
          }
        }
      );
      updateActiveSession(res.session);
      setAnswerText("");
      setCodeSnippet("");
      onNotice(
        res.duplicateIgnored
          ? "Duplicate submission safely ignored."
          : `Answer recorded (${res.session.status}).`
      );
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleFetchReport = async () => {
    if (!activeSession) return;
    setBusy(true);
    try {
      const rep = await apiFetch<InterviewReportDto>(
        `/api/v1/interviews/sessions/${activeSession.id}/report`,
        {
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true
        }
      );
      setReport(rep);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const selectedCo = companies.find((c) => c.slug === companySlug) ?? null;
  const totalBudget = activeSession
    ? activeSession.estimatedDurationSec + activeSession.extensionSec
    : 0;

  return (
    <section className="space-y-6">
      <form
        onSubmit={(e) => void handleCreateAndStart(e)}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Phase 5 · Autonomous Text-Based Interview Workspace
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Deterministic state machine enforcing mandatory topic coverage, dynamic duration
              extension, rubric scoring, and session recovery across refreshes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSessionsAndCompanies()}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
          >
            Recover / Refresh
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Company</label>
            <select
              value={companySlug}
              onChange={(e) => {
                const slug = e.target.value;
                setCompanySlug(slug);
                const co = companies.find((c) => c.slug === slug);
                setRoleNormalized(co?.jobRoles[0]?.normalizedRole ?? "");
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="">-- Select company --</option>
              {companies.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name} {c.isSynthetic ? "(Synthetic)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Role</label>
            <select
              value={roleNormalized}
              onChange={(e) => setRoleNormalized(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="">-- Select role --</option>
              {(selectedCo?.jobRoles ?? []).map((r) => (
                <option key={r.id} value={r.normalizedRole}>
                  {r.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Resume</label>
            <select
              value={resumeId}
              onChange={(e) => setResumeId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="">-- Select parsed resume --</option>
              {resumes
                .filter((r) => r.parseStatus === "COMPLETED")
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.originalFilename}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-slate-400">Duration (min)</label>
            <input
              type="number"
              min={5}
              max={180}
              value={durationMin}
              onChange={(e) => setDurationMin(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Question Target</label>
            <input
              type="number"
              min={3}
              max={25}
              value={questionCount}
              onChange={(e) => setQuestionCount(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Mandatory Topics</label>
            <input
              type="text"
              value={mandatoryTopicsInput}
              onChange={(e) => setMandatoryTopicsInput(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "Working..." : "Start New Interview Session"}
        </button>
      </form>

      {sessionsList.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {sessionsList.map((s) => (
            <button
              key={s.id}
              onClick={() => updateActiveSession(s)}
              className={`rounded-lg border px-3 py-1.5 text-xs ${
                activeSession?.id === s.id
                  ? "border-sky-500 bg-sky-500/20 text-white"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-white"
              }`}
            >
              {s.company?.name ?? "Role"} · {s.status} ({s.turns.filter((t) => t.candidateAnswerText).length}/
              {s.targetQuestionCount})
            </button>
          ))}
        </div>
      )}

      {activeSession && (
        <div className="space-y-5">
          {/* Status, Timer, Controls, Mandatory Coverage */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  {activeSession.company?.name ?? "Standard Role"} — {activeSession.role.title}
                </h3>
                <p className="mt-0.5 text-slate-400">
                  State:{" "}
                  <span
                    className={`font-semibold ${
                      activeSession.status === "COMPLETED"
                        ? "text-emerald-300"
                        : activeSession.status === "INCOMPLETE" || activeSession.status === "CANCELLED"
                          ? "text-amber-300"
                          : "text-sky-300"
                    }`}
                  >
                    {activeSession.status}
                  </span>
                  {activeSession.incompletionReason && ` · ${activeSession.incompletionReason}`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-slate-200">
                  {formatClock(liveSec)} / {formatClock(totalBudget)}
                </span>
                {activeSession.extensionSec > 0 && (
                  <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-amber-200">
                    +{Math.round(activeSession.extensionSec / 60)}m mandatory extension
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {activeSession.mandatoryTopics.map((topic) => {
                const covered = activeSession.coveredTopics.includes(topic);
                return (
                  <span
                    key={topic}
                    className={`rounded-full border px-2.5 py-0.5 ${
                      covered
                        ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                        : "border-amber-500/30 bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {covered ? "Covered" : "Required"}: {topic}
                  </span>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2">
              {activeSession.status === "READY" && (
                <button
                  onClick={() => void handleLifecycle("start")}
                  disabled={busy}
                  className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500"
                >
                  Begin Interview
                </button>
              )}
              {activeSession.status === "IN_PROGRESS" && (
                <button
                  onClick={() => void handleLifecycle("pause")}
                  disabled={busy}
                  className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  Pause
                </button>
              )}
              {(activeSession.status === "PAUSED" || activeSession.status === "INTERRUPTED") && (
                <button
                  onClick={() => void handleLifecycle("resume")}
                  disabled={busy}
                  className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500"
                >
                  Resume Session
                </button>
              )}
              {(activeSession.status === "IN_PROGRESS" ||
                activeSession.status === "PAUSED" ||
                activeSession.status === "INTERRUPTED") && (
                <>
                  <button
                    onClick={() => void handleLifecycle("complete")}
                    disabled={busy}
                    className="rounded bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500"
                  >
                    Finish & Evaluate Status
                  </button>
                  <button
                    onClick={() => void handleLifecycle("cancel")}
                    disabled={busy}
                    className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-rose-300 hover:bg-rose-500/20"
                  >
                    Cancel Session
                  </button>
                </>
              )}
              {(activeSession.status === "COMPLETED" ||
                activeSession.status === "INCOMPLETE" ||
                activeSession.status === "CANCELLED") && (
                <button
                  onClick={() => void handleFetchReport()}
                  disabled={busy}
                  className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500"
                >
                  Load Structured Report
                </button>
              )}
            </div>
          </div>

          {/* Active Question & Answer Submission */}
          {activeSession.status === "IN_PROGRESS" && activeSession.currentPromptText && (
            <div className="rounded-xl border border-sky-500/30 bg-slate-900/80 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sky-300">
                    Turn #{activeSession.currentTurnIndex} · {activeSession.currentPromptKind}
                  </span>
                  {activeSession.currentQuestionMeta && (
                    <>
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-300">
                        {activeSession.currentQuestionMeta.questionCategory}
                      </span>
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-400">
                        {activeSession.currentQuestionMeta.sourceClassification}
                      </span>
                    </>
                  )}
                </div>
                <span className="text-xs text-slate-400">
                  Progress: {activeSession.turns.filter((t) => t.candidateAnswerText).length} /{" "}
                  {activeSession.targetQuestionCount} target
                </span>
              </div>

              <p className="text-sm leading-relaxed text-white">{activeSession.currentPromptText}</p>

              <textarea
                rows={5}
                value={answerText}
                onChange={(e) => setAnswerText(e.target.value)}
                placeholder="Write a clear technical explanation referencing invariants, complexity, trade-offs, and evidence..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-white placeholder-slate-500"
              />

              {(activeSession.currentQuestionMeta?.questionCategory === "CODING" ||
                activeSession.currentQuestionMeta?.questionCategory === "DEBUGGING") && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Optional Code Solution (text mode — Phase 6 sandbox hook prepared)</span>
                    <input
                      type="text"
                      value={codeLanguage}
                      onChange={(e) => setCodeLanguage(e.target.value)}
                      className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                    />
                  </div>
                  <textarea
                    rows={4}
                    value={codeSnippet}
                    onChange={(e) => setCodeSnippet(e.target.value)}
                    placeholder="// Optional code snippet"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-emerald-200 placeholder-slate-600"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || !answerText.trim()}
                  onClick={() => void handleSubmitAnswer("NONE")}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  Submit Answer
                </button>
                <button
                  type="button"
                  disabled={busy || !answerText.trim()}
                  onClick={() => void handleSubmitAnswer("CLARIFICATION")}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  Submit & Request Clarification
                </button>
                <button
                  type="button"
                  disabled={busy || !answerText.trim()}
                  onClick={() => void handleSubmitAnswer("HINT")}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  Submit & Request Hint
                </button>
              </div>
            </div>
          )}

          {/* Turn History & Evaluation Evidence */}
          {activeSession.turns.filter((t) => t.candidateAnswerText).length > 0 && (
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs">
              <h3 className="text-sm font-semibold text-white">Turn History & Evaluations</h3>
              {activeSession.turns
                .filter((t) => t.candidateAnswerText)
                .map((t) => (
                  <div
                    key={t.id}
                    className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-4"
                  >
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-semibold text-slate-200">
                        Turn {t.turnIndex} ({t.promptKind} · {t.questionCategory})
                      </span>
                      <span
                        className={
                          t.answerStatus === "EVALUATED" ? "text-emerald-300" : "text-amber-300"
                        }
                      >
                        {t.answerStatus}
                        {t.score !== null ? ` · ${t.score}/${t.maxScore}` : ""}
                      </span>
                    </div>
                    <p className="text-slate-300">{t.candidateAnswerText}</p>
                    {t.observedEvidence.length > 0 && (
                      <p className="text-emerald-300">
                        Observed Evidence: {t.observedEvidence.join(" | ")}
                      </p>
                    )}
                    {t.aiFeedback && <p className="text-sky-200">Feedback: {t.aiFeedback}</p>}
                    {t.evaluationError && (
                      <p className="text-amber-300">
                        Evaluation degraded (answer safely stored): {t.evaluationError}
                      </p>
                    )}
                  </div>
                ))}
            </div>
          )}

          {/* Comprehensive Session Report */}
          {report && (
            <div className="space-y-4 rounded-xl border border-slate-700 bg-slate-900/80 p-6 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white">
                  Interview Session Report
                </h3>
                <span
                  className={`rounded-full border px-3 py-0.5 font-semibold ${
                    report.completionStatus === "COMPLETED"
                      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {report.completionStatus} · {report.overallScore} / {report.maxPossibleScore}
                </span>
              </div>

              <p className="text-sm text-slate-200">{report.summary}</p>
              <p className="text-slate-400">{report.provenanceNote}</p>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
                  <p className="font-semibold text-emerald-300">Observed Evidence Strengths</p>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-200">
                    {report.observedStrengths.length > 0 ? (
                      report.observedStrengths.map((s, i) => <li key={i}>{s}</li>)
                    ) : (
                      <li>No high-scoring observed evidence excerpts recorded.</li>
                    )}
                  </ul>
                </div>

                <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-3">
                  <p className="font-semibold text-sky-300">
                    AI Evaluation Insights ({report.providerUsed})
                  </p>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-200">
                    {report.aiFeedbackInsights.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {report.companyRoleGaps.length > 0 && (
                <div>
                  <p className="font-semibold text-amber-300">Company / Role Preparation Gaps</p>
                  <ul className="mt-1 list-disc pl-4 text-slate-300">
                    {report.companyRoleGaps.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                  </ul>
                </div>
              )}

              {report.recommendedLearningTopics.length > 0 && (
                <div>
                  <p className="font-semibold text-white">Recommended Learning Topics</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {report.recommendedLearningTopics.map((t, i) => (
                      <span
                        key={i}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-300"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
