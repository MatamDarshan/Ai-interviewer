import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CodeRunnerLanguageSchema, VoiceInterviewAccessSchema, type CodeEvaluation, type CodeRunnerLanguage } from "@interviewer/shared-contracts";
import type {
  AuthSessionResponse,
  InterviewReportDto,
  InterviewSessionDetailDto,
  ResumeListItemDto,
  SubmitInterviewAnswerRequest
} from "@interviewer/shared-contracts";
import { apiFetch } from "../../lib/apiClient";
import { VoiceInterviewControls } from "./VoiceInterviewControls";

const ACTIVE_SESSION_STORAGE_KEY = "ai_interviewer_active_session_id";
const fieldStyle = "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100";
const labelStyle = "mb-2 block text-sm font-medium text-slate-700";
const secondaryButton = "rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:border-emerald-400 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50";
const primaryButton = "rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50";
const displayLabel = (value: string) => value.toLowerCase().replaceAll("_", " ").replaceAll("-", " ").replace(/^./, (letter) => letter.toUpperCase());
const topicNames: Record<string, string> = { "core-cs-fundamentals": "CS fundamentals", "jd-requirements": "Role requirements", "resume-projects": "Your projects" };
const topicLabel = (topic: string) => topicNames[topic] ?? displayLabel(topic);
const languageLabels = { python: "Python", c: "C", cpp: "C++", java: "Java", javascript: "JavaScript" };

function CodingResult({ evaluation }: { evaluation: CodeEvaluation }) {
  const { language, tests } = evaluation;
  return (
    <p className="text-sky-800">
      Coding exercise ({languageLabels[language]}) · {tests ? `${tests.passed}/${tests.total} tests passed` : "Execution unavailable"}
      {tests && Object.entries(tests.outcomes).filter(([outcome]) => outcome !== "PASSED").map(([outcome, count]) => (
        <span key={outcome}> · {count} {outcome.toLowerCase().replaceAll("_", " ")}</span>
      ))}
    </p>
  );
}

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
  onManageVoiceConsent: () => void;
  preferredResumeId?: string;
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
  onNotice,
  onManageVoiceConsent,
  preferredResumeId
}: InterviewSessionSectionProps) {
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [sessionsList, setSessionsList] = useState<InterviewSessionDetailDto[]>([]);
  const [activeSession, setActiveSession] = useState<InterviewSessionDetailDto | null>(null);
  const [report, setReport] = useState<InterviewReportDto | null>(null);

  const [practiceMode, setPracticeMode] = useState<"RESUME" | "COMPANY">("RESUME");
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
  const [sandboxLanguage, setSandboxLanguage] = useState<CodeRunnerLanguage>("python");
  const [busy, setBusy] = useState(false);
  const [liveSec, setLiveSec] = useState(0);
  const pendingSubmission = useRef<{ turnId: string; fingerprint: string; key: string } | null>(null);
  const submitting = useRef(false);
  const voiceDraftTurn = useRef<string | null>(null);
  const codingChallenge = activeSession?.codingChallenge;
  const activeTurn = activeSession?.turns.find((turn) => turn.turnIndex === activeSession.currentTurnIndex);
  const voiceSessionId = activeSession?.id;
  const answerDisabled = busy || !answerText.trim() || Boolean(codingChallenge && !codeSnippet.trim());

  const checkVoiceAccess = useCallback(async () => {
    if (!voiceSessionId || !session.candidateProfile) return false;
    const result = await apiFetch<unknown>(`/api/v1/interviews/sessions/${voiceSessionId}/voice-access`, {
      accessToken: session.accessToken, onSessionRefreshed, retryOn401: true
    });
    return VoiceInterviewAccessSchema.parse(result).allowed;
  }, [voiceSessionId, session.candidateProfile, session.accessToken, onSessionRefreshed]);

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
    const completed = resumes.find((r) => r.id === preferredResumeId && r.parseStatus === "COMPLETED" && r.isActive)
      ?? resumes.find((r) => r.parseStatus === "COMPLETED" && r.isActive);
    if (completed && !resumeId) {
      setResumeId(completed.id);
    }
  }, [resumes, resumeId, preferredResumeId]);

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
    if (!resumeId || (practiceMode === "COMPANY" && (!companySlug || !roleNormalized))) {
      onNotice("Choose an analyzed resume. Company practice also requires a company and role.");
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
          mode: practiceMode,
          ...(practiceMode === "COMPANY" ? { companySlug, roleNormalized } : {}),
          targetDurationSec: durationMin * 60,
          targetQuestionCount: questionCount,
          mandatoryTopics: practiceMode === "RESUME" ? ["resume-projects", "resume-technologies"] :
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

  const handleSubmitAnswer = async (
    requestAssistance: SubmitInterviewAnswerRequest["requestAssistance"],
    text = answerText,
    answerMode: SubmitInterviewAnswerRequest["answerMode"] = voiceDraftTurn.current === activeTurn?.id ? "VOICE" : "TEXT"
  ) => {
    if (!activeSession || !activeTurn || activeTurn.candidateAnswerText !== null ||
      busy || submitting.current || !text.trim() || (codingChallenge && !codeSnippet.trim())) return;
    const body = {
      turnId: activeTurn.id,
      answerText: text.trim(),
      answerMode,
      codeSnippet: codeSnippet.trim() ? codeSnippet : undefined,
      codeLanguage: codeSnippet.trim() ? (codingChallenge ? sandboxLanguage : codeLanguage) : undefined,
      requestAssistance
    };
    const fingerprint = JSON.stringify(body);
    if (pendingSubmission.current?.fingerprint !== fingerprint || pendingSubmission.current.turnId !== activeTurn.id) {
      pendingSubmission.current = { turnId: activeTurn.id, fingerprint, key: crypto.randomUUID() };
    }
    submitting.current = true;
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
            ...body,
            idempotencyKey: pendingSubmission.current.key,
            clientElapsedSec: liveSec
          }
        }
      );
      pendingSubmission.current = null;
      voiceDraftTurn.current = null;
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
      submitting.current = false;
      setBusy(false);
    }
  };

  const handleVoiceTranscript = (turnId: string, text: string, autoSubmit: boolean) => {
    if (activeTurn?.id !== turnId || activeSession?.status !== "IN_PROGRESS" || busy) return;
    voiceDraftTurn.current = turnId;
    setAnswerText(text);
    if (autoSubmit) void handleSubmitAnswer("NONE", text, "VOICE");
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

  const completedResumes = resumes.filter((resume) => resume.parseStatus === "COMPLETED");
  const answeredTurns = activeSession?.turns.filter((turn) => turn.candidateAnswerText) ?? [];
  const progress = activeSession ? Math.min(100, (answeredTurns.length / activeSession.targetQuestionCount) * 100) : 0;

  return (
    <section className="space-y-6">
      <details key={activeSession ? "practice-active" : "practice-setup"} open={!activeSession} className="group rounded-2xl border border-slate-200 bg-white shadow-sm">
        <summary className="cursor-pointer list-none p-5 sm:p-7">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Personalized practice</p>
              <h2 className="mt-2 text-xl font-semibold tracking-tight text-slate-900">{activeSession ? "Set up another interview" : "Make your next interview a practice run."}</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Use your analyzed resume to practice questions about your projects, technical skills, and target role.</p>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1.5 text-sm text-slate-600 group-open:hidden">Set up</span>
          </div>
        </summary>
        <form onSubmit={(e) => void handleCreateAndStart(e)} className="space-y-6 border-t border-slate-100 p-5 sm:p-7">
          {completedResumes.length === 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
              <p className="font-semibold">Your resume is the starting point.</p>
              <p>Upload a resume and wait for its analysis to finish in My resume. Then return here to start practicing.</p>
            </div>
          )}
          <fieldset><legend className={labelStyle}>What would you like to practise?</legend><div className="grid gap-3 sm:grid-cols-2">{([['RESUME', 'My resume & projects', 'Start with your own experience. No company or role needed.'], ['COMPANY', 'A specific company', 'Add company questions and role requirements.']] as const).map(([mode, title, description]) => <label key={mode} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${practiceMode === mode ? "border-emerald-500 bg-emerald-50" : "border-slate-200"}`}><input type="radio" name="practice-mode" value={mode} checked={practiceMode === mode} onChange={() => setPracticeMode(mode)} className="mt-1 accent-emerald-800" /><span><span className="block text-sm font-semibold text-slate-900">{title}</span><span className="mt-1 block text-sm leading-6 text-slate-600">{description}</span></span></label>)}</div></fieldset>
          <div>
            <label htmlFor="interview-resume" className={labelStyle}>Choose your resume</label>
            <select id="interview-resume" value={resumeId} onChange={(e) => setResumeId(e.target.value)} required className={fieldStyle}>
              <option value="">Select an analyzed resume</option>
              {completedResumes.map((resume) => <option key={resume.id} value={resume.id}>{resume.originalFilename}</option>)}
            </select>
            <p className="mt-2 text-sm text-slate-600">Questions can draw on the projects and technologies found in this resume.</p>
          </div>
          {practiceMode === "COMPANY" && (
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="interview-company" className={labelStyle}>Company to prepare for</label>
              <select id="interview-company" value={companySlug} required onChange={(e) => {
                const slug = e.target.value;
                setCompanySlug(slug);
                const company = companies.find((item) => item.slug === slug);
                setRoleNormalized(company?.jobRoles[0]?.normalizedRole ?? "");
              }} className={fieldStyle}>
                <option value="">Select a company</option>
                {companies.map((company) => <option key={company.id} value={company.slug}>{company.name}{company.isSynthetic ? " (sample company)" : ""}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="interview-role" className={labelStyle}>Target role</label>
              <select id="interview-role" value={roleNormalized} onChange={(e) => setRoleNormalized(e.target.value)} required className={fieldStyle}>
                <option value="">Select a role</option>
                {(selectedCo?.jobRoles ?? []).map((role) => <option key={role.id} value={role.normalizedRole}>{role.title}</option>)}
              </select>
            </div>
          </div>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="interview-duration" className={labelStyle}>Practice time (minutes)</label>
              <input id="interview-duration" type="number" min={5} max={180} value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} required className={fieldStyle} />
            </div>
            <div>
              <label htmlFor="interview-question-count" className={labelStyle}>Target number of questions</label>
              <input id="interview-question-count" type="number" min={3} max={25} value={questionCount} onChange={(e) => setQuestionCount(Number(e.target.value))} required className={fieldStyle} />
            </div>
          </div>
          {practiceMode === "COMPANY" && <details className="rounded-xl bg-slate-50 p-4">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Customize practice topics</summary>
            <div className="mt-4">
              <label htmlFor="interview-mandatory-topics" className={labelStyle}>Topics to cover</label>
              <input id="interview-mandatory-topics" type="text" value={mandatoryTopicsInput} onChange={(e) => setMandatoryTopicsInput(e.target.value)} aria-describedby="interview-topics-help" className={fieldStyle} />
              <p id="interview-topics-help" className="mt-2 text-sm leading-6 text-slate-600">Separate topics with commas. The default includes your projects, CS fundamentals, and role requirements.</p>
            </div>
          </details>}
          {practiceMode === "RESUME" && <p className="text-sm leading-6 text-slate-600">Questions use evidence-based templates anchored to verified excerpts from your resume. They cover your contribution, technology choices, testing, and trade-offs. No company assumptions are added. The number of questions may be reduced if there is limited resume evidence.</p>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
            <p className="text-sm text-slate-600">Answer by typing, or enable voice after you start.</p>
            <button type="submit" disabled={busy || !resumeId || (practiceMode === "COMPANY" && (!companySlug || !roleNormalized))} className={primaryButton}>{busy ? "Preparing your interview…" : "Start practice interview"}</button>
          </div>
        </form>
      </details>

      {activeSession && (
        <div className="space-y-6">
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-600">Your practice session</p>
                <h3 className="mt-2 text-lg font-semibold text-slate-900">{activeSession.role?.title ?? "Your resume & projects"}</h3>
                <p className="mt-1 text-sm text-slate-600">{activeSession.company?.name ?? "General technical practice"}</p>
              </div>
              <div className="space-y-2 text-right">
                <span className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${activeSession.status === "COMPLETED" ? "bg-emerald-50 text-emerald-800" : activeSession.status === "INCOMPLETE" || activeSession.status === "CANCELLED" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{displayLabel(activeSession.status)}</span>
                <p className="font-mono text-sm tabular-nums text-slate-600" aria-label="Elapsed time and time budget">{formatClock(liveSec)} <span className="text-slate-400">/ {formatClock(totalBudget)}</span></p>
              </div>
            </div>
            {activeSession.incompletionReason && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{activeSession.incompletionReason}</p>}
            <div>
              <div className="mb-2 flex flex-wrap justify-between gap-2 text-sm text-slate-600">
                <span>{answeredTurns.length} answers recorded</span>
                <span>{activeSession.targetQuestionCount} target questions</span>
              </div>
              <div role="progressbar" aria-label="Practice progress" aria-valuenow={answeredTurns.length} aria-valuemin={0} aria-valuemax={Math.max(answeredTurns.length, activeSession.targetQuestionCount)} className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${progress}%` }} /></div>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeSession.mandatoryTopics.map((topic) => {
                const covered = activeSession.coveredTopics.includes(topic);
                return <span key={topic} className={`rounded-full px-3 py-1.5 text-xs font-medium ${covered ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{covered ? "✓ " : ""}{topicLabel(topic)}<span className="sr-only">{covered ? ": covered" : ": still to cover"}</span></span>;
              })}
              {activeSession.extensionSec > 0 && <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs text-amber-900">+{Math.round(activeSession.extensionSec / 60)} min to cover required topics</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              {activeSession.status === "READY" && <button onClick={() => void handleLifecycle("start")} disabled={busy} className={primaryButton}>Begin interview</button>}
              {activeSession.status === "IN_PROGRESS" && <button onClick={() => void handleLifecycle("pause")} disabled={busy} className={secondaryButton}>Pause practice</button>}
              {(activeSession.status === "PAUSED" || activeSession.status === "INTERRUPTED") && <button onClick={() => void handleLifecycle("resume")} disabled={busy} className={primaryButton}>Resume practice</button>}
              {(activeSession.status === "IN_PROGRESS" || activeSession.status === "PAUSED" || activeSession.status === "INTERRUPTED") && <>
                <button onClick={() => void handleLifecycle("complete")} disabled={busy} className={secondaryButton}>Finish & review</button>
                <button onClick={() => void handleLifecycle("cancel")} disabled={busy} className="rounded-xl px-3 py-2.5 text-sm text-slate-600 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50">Cancel session</button>
              </>}
              {(activeSession.status === "COMPLETED" || activeSession.status === "INCOMPLETE" || activeSession.status === "CANCELLED") && <button onClick={() => void handleFetchReport()} disabled={busy} className={primaryButton}>{busy ? "Loading feedback…" : "View feedback report"}</button>}
            </div>
          </div>

          {activeSession.status === "IN_PROGRESS" && activeSession.currentPromptText && (
            <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
              <div className="space-y-5 bg-emerald-50/60 p-5 sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-800">Question {activeSession.currentTurnIndex} · {displayLabel(activeSession.currentPromptKind)}</p>
                  {activeSession.currentQuestionMeta && <span className="rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-medium text-emerald-800">{displayLabel(activeSession.currentQuestionMeta.questionCategory)}</span>}
                </div>
                <p className="text-lg font-medium leading-8 text-slate-900 sm:text-xl">{activeSession.currentPromptText}</p>
                {activeSession.currentQuestionMeta && <p className="text-xs text-slate-600">Question source: {displayLabel(activeSession.currentQuestionMeta.sourceClassification)}</p>}
              </div>
              <div className="space-y-5 p-5 sm:p-7">
                <div>
                  <label htmlFor="interview-answer" className={labelStyle}>Your answer</label>
                  <textarea id="interview-answer" aria-label="Interview answer" rows={6} maxLength={20000} value={answerText} onChange={(e) => {
                    if (!e.target.value.trim()) voiceDraftTurn.current = null;
                    setAnswerText(e.target.value);
                  }} placeholder="Talk through your approach, explain your choices, and use a concrete example from your work." className={`${fieldStyle} resize-y leading-7 placeholder:text-slate-400`} />
                  <p className="mt-2 text-sm text-slate-600">Take your time. Explain what you did, why you chose that approach, and what you learned.</p>
                </div>
                {activeTurn?.candidateAnswerText === null && session.candidateProfile && <VoiceInterviewControls key={activeSession.id} turnId={activeTurn.id} prompt={activeSession.currentPromptText} busy={busy} requiresCode={Boolean(codingChallenge)} checkVoiceAccess={checkVoiceAccess} onManageConsent={onManageVoiceConsent} onTranscript={handleVoiceTranscript} />}
                {(activeSession.currentQuestionMeta?.questionCategory === "CODING" || activeSession.currentQuestionMeta?.questionCategory === "DEBUGGING") && (
                  <div className="space-y-4">
                    {codingChallenge && <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
                      <h3 className="font-semibold text-slate-900">Coding exercise · {codingChallenge.title}</h3>
                      <p>{codingChallenge.prompt}</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="min-w-0 rounded-lg bg-white p-3"><p className="font-medium">Example input</p><pre className="mt-2 whitespace-pre-wrap break-words text-xs">{codingChallenge.exampleInput}</pre></div>
                        <div className="min-w-0 rounded-lg bg-white p-3"><p className="font-medium">Example output</p><pre className="mt-2 whitespace-pre-wrap break-words text-xs">{codingChallenge.exampleOutput}</pre></div>
                      </div>
                      <p className="text-xs text-slate-600">Read from stdin and write to stdout. Use a Main class for Java.</p>
                    </div>}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label htmlFor="interview-code" className="text-sm font-medium text-slate-700">{codingChallenge ? "Your program · graded on submission" : "Code snippet (optional)"}</label>
                      {codingChallenge ? <select aria-label="Programming language" value={sandboxLanguage} onChange={(e) => setSandboxLanguage(CodeRunnerLanguageSchema.parse(e.target.value))} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700">{CodeRunnerLanguageSchema.options.map((language) => <option key={language} value={language}>{languageLabels[language]}</option>)}</select> : <input aria-label="Programming language" type="text" value={codeLanguage} onChange={(e) => setCodeLanguage(e.target.value)} className="w-36 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700" />}
                    </div>
                    <textarea id="interview-code" rows={codingChallenge ? 10 : 4} maxLength={25000} spellCheck={false} value={codeSnippet} onChange={(e) => setCodeSnippet(e.target.value)} placeholder={codingChallenge ? "Enter your complete program" : "Optional code snippet"} className={`${fieldStyle} font-mono leading-6`} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
                  <button type="button" disabled={answerDisabled} onClick={() => void handleSubmitAnswer("NONE")} className={primaryButton}>{busy ? "Saving your answer…" : "Submit answer"}</button>
                  <button type="button" disabled={answerDisabled} onClick={() => void handleSubmitAnswer("CLARIFICATION")} className={secondaryButton}>Submit & ask for clarification</button>
                  <button type="button" disabled={answerDisabled} onClick={() => void handleSubmitAnswer("HINT")} className={secondaryButton}>Submit & ask for a hint</button>
                </div>
              </div>
            </div>
          )}

          {report && (
            <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-700">Keep improving</p><h3 className="mt-2 text-xl font-semibold text-slate-900">Your interview feedback</h3></div>
                <div className="rounded-xl bg-emerald-50 px-5 py-3 text-right"><p className="text-2xl font-semibold tabular-nums text-emerald-900">{report.overallScore}<span className="text-sm font-normal text-emerald-700"> / {report.maxPossibleScore}</span></p><p className="mt-1 text-xs text-emerald-700">{displayLabel(report.completionStatus)}</p></div>
              </div>
              <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">Evaluation provider: {report.providerUsed}{report.providerUsed.toLowerCase().includes("mock") ? " — demonstration feedback, not a real AI assessment." : ""}</p>
              <p className="text-base leading-7 text-slate-700">{report.summary}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-5"><h4 className="font-semibold text-emerald-900">What you did well</h4><ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-700">{report.observedStrengths.length > 0 ? report.observedStrengths.map((strength, index) => <li key={index}>{strength}</li>) : <li>No high-scoring evidence was recorded in this session.</li>}</ul></div>
                <div className="rounded-xl border border-sky-100 bg-sky-50/60 p-5"><h4 className="font-semibold text-sky-900">Feedback on your answers</h4><ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-700">{report.aiFeedbackInsights.map((insight, index) => <li key={index}>{insight}</li>)}</ul></div>
              </div>
              {report.companyRoleGaps.length > 0 && <div><h4 className="font-semibold text-slate-900">Where to focus next</h4><ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">{report.companyRoleGaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul></div>}
              {report.recommendedLearningTopics.length > 0 && <div><h4 className="font-semibold text-slate-900">Topics to revisit</h4><div className="mt-3 flex flex-wrap gap-2">{report.recommendedLearningTopics.map((topic, index) => <span key={index} className="rounded-full bg-slate-100 px-3 py-1.5 text-sm text-slate-700">{topicLabel(topic)}</span>)}</div></div>}
              <details className="border-t border-slate-100 pt-4"><summary className="cursor-pointer text-sm font-medium text-slate-600">Evaluation details</summary><div className="mt-3 space-y-3 text-sm leading-6 text-slate-600"><p>{report.provenanceNote}</p><p>Evaluation provider: {report.providerUsed}</p>{report.questionAssessments.map((assessment) => assessment.codeEvaluation && <div key={assessment.turnIndex}><p className="font-medium text-slate-700">Question {assessment.turnIndex}</p><CodingResult evaluation={assessment.codeEvaluation} /></div>)}</div></details>
            </div>
          )}

          {answeredTurns.length > 0 && (
            <details className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <summary className="cursor-pointer text-base font-semibold text-slate-900">Review your answers <span className="ml-2 text-sm font-normal text-slate-600">({answeredTurns.length})</span></summary>
              <div className="mt-5 space-y-4">{answeredTurns.map((turn) => <div key={turn.id} className="space-y-3 rounded-xl border border-slate-200 p-4 text-sm leading-6">
                <div className="flex flex-wrap justify-between gap-2"><p className="font-semibold text-slate-900">Question {turn.turnIndex} · {displayLabel(turn.questionCategory)}</p><span className={turn.answerStatus === "EVALUATED" ? "text-emerald-700" : "text-amber-800"}>{displayLabel(turn.answerStatus)}{turn.score !== null ? ` · ${turn.score}/${turn.maxScore}` : ""}</span></div>
                <p className="whitespace-pre-wrap text-slate-600">{turn.candidateAnswerText}</p>
                {turn.codeEvaluation && <CodingResult evaluation={turn.codeEvaluation} />}
                {turn.observedEvidence.length > 0 && <p className="text-emerald-800"><span className="font-medium">Evidence in your answer:</span> {turn.observedEvidence.join(" · ")}</p>}
                {turn.aiFeedback && <p className="rounded-lg bg-sky-50 p-3 text-sky-900"><span className="font-medium">Feedback:</span> {turn.aiFeedback}</p>}
                {turn.evaluationProvider && <p className="text-xs text-slate-600">Evaluation provider: {turn.evaluationProvider}{turn.evaluationProvider.toLowerCase().includes("mock") ? " — demonstration feedback, not a real AI assessment." : ""}</p>}
                {turn.evaluationError && <p className="text-amber-800">Your answer was saved, but evaluation was limited: {turn.evaluationError}</p>}
              </div>)}</div>
            </details>
          )}
        </div>
      )}

      <details className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <summary className="cursor-pointer text-base font-semibold text-slate-900">Previous practice sessions <span className="ml-2 text-sm font-normal text-slate-600">({sessionsList.length})</span></summary>
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-600">Continue a session or revisit its feedback.</p><button type="button" onClick={() => void loadSessionsAndCompanies()} className={secondaryButton}>Refresh sessions</button></div>
          {sessionsList.length === 0 ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Your practice sessions will appear here after you start.</p> : <div className="grid gap-3 sm:grid-cols-2">{sessionsList.map((item) => <button key={item.id} onClick={() => updateActiveSession(item)} aria-pressed={activeSession?.id === item.id} className={`rounded-xl border p-4 text-left transition ${activeSession?.id === item.id ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white hover:border-emerald-300 hover:bg-slate-50"}`}><span className="block text-sm font-semibold text-slate-900">{item.role?.title ?? "Resume practice"}</span><span className="mt-1 block text-sm text-slate-600">{item.company?.name ?? "Technical practice"}</span><span className="mt-3 block text-xs font-medium text-emerald-800">{displayLabel(item.status)} · {item.turns.filter((turn) => turn.candidateAnswerText).length}/{item.targetQuestionCount} answers</span></button>)}</div>}
        </div>
      </details>
    </section>
  );
}
