import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  AuthSessionResponse,
  CompanyQuestionSetItemDto,
  CompanyRoundType,
  InterviewQuestionFormat,
  ResumeListItemDto,
  SelectNextQuestionResponse
} from "@interviewer/shared-contracts";
import { apiFetch } from "../../lib/apiClient";

interface CompanyRoleSummary {
  id: string;
  title: string;
  normalizedRole: string;
  department: string | null;
  isSynthetic: boolean;
}

interface CompanyListItem {
  id: string;
  slug: string;
  name: string;
  officialDomain: string | null;
  isSynthetic: boolean;
  jobRoles: CompanyRoleSummary[];
  _count: {
    sources: number;
    experiences: number;
    reportedQuestions: number;
    interviewRounds: number;
  };
}

export interface QuestionSetDetail {
  id: string;
  company: { slug: string; name: string; isSynthetic: boolean };
  role: { normalizedRole: string; title: string } | null;
  resumeId: string;
  roundType: CompanyRoundType | null;
  targetDurationSec: number;
  targetQuestionCount: number;
  mandatoryTopics: string[];
  coveredTopics: string[];
  usedFallbackStrategy: boolean;
  fallbackReason: string | null;
  evidenceSummary: {
    reportedQuestionsAvailable?: number;
    reportedQuestionsSelected?: number;
    adaptedQuestionsSelected?: number;
    resumeProjectQuestionsSelected?: number;
    fallbackQuestionsSelected?: number;
    aiGeneratedQuestionsSelected?: number;
    resumeClaimsUsed?: number;
    kbQuestionsAvailable?: number;
  };
  planMetadata: {
    llmSynthesisUsed?: boolean;
    llmProviderUsed?: string | null;
    llmModelUsed?: string | null;
    llmStatusNote?: string;
  };
  createdAt: string;
  items: CompanyQuestionSetItemDto[];
}

const ALL_CATEGORIES: InterviewQuestionFormat[] = [
  "CONCEPTUAL",
  "CODING",
  "DEBUGGING",
  "OUTPUT_BASED",
  "SCENARIO",
  "ARCHITECTURE",
  "COMPARISON",
  "PROJECT_BASED"
];

const CLASSIFICATION_STYLES: Record<string, string> = {
  REPORTED_COMPANY_QUESTION: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  ADAPTED_COMPANY_QUESTION: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  RESUME_PROJECT_QUESTION: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  STANDARD_ROLE_FALLBACK: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  AI_GENERATED_SUGGESTION: "bg-rose-500/15 text-rose-300 border-rose-500/30"
};

interface CompanyIntelligenceSectionProps {
  session: AuthSessionResponse;
  onSessionRefreshed: (next: AuthSessionResponse | null) => void;
  resumes: ResumeListItemDto[];
  onError: (err: unknown) => void;
  onNotice: (msg: string | null) => void;
}

export function CompanyIntelligenceSection({
  session,
  onSessionRefreshed,
  resumes,
  onError,
  onNotice
}: CompanyIntelligenceSectionProps) {
  const [companies, setCompanies] = useState<CompanyListItem[]>([]);
  const [questionSets, setQuestionSets] = useState<QuestionSetDetail[]>([]);
  const [activeSet, setActiveSet] = useState<QuestionSetDetail | null>(null);

  const [selectedCompanySlug, setSelectedCompanySlug] = useState("");
  const [selectedRoleNormalized, setSelectedRoleNormalized] = useState("");
  const [selectedResumeId, setSelectedResumeId] = useState("");
  const [roundType, setRoundType] = useState<string>("");
  const [targetDurationMin, setTargetDurationMin] = useState(45);
  const [targetQuestionCount, setTargetQuestionCount] = useState(8);
  const [mandatoryTopicsInput, setMandatoryTopicsInput] = useState(
    "core-cs-fundamentals, jd-requirements, resume-projects"
  );
  const [selectedCategories, setSelectedCategories] = useState<InterviewQuestionFormat[]>([]);
  const [preferReported, setPreferReported] = useState(true);
  const [includeAiSynthesis, setIncludeAiSynthesis] = useState(true);
  const [generating, setGenerating] = useState(false);

  // Deterministic adaptive next-question selector preview state
  const [askedIds, setAskedIds] = useState<string[]>([]);
  const [coveredTopics, setCoveredTopics] = useState<string[]>([]);
  const [elapsedMin, setElapsedMin] = useState(0);
  const [signalPreset, setSignalPreset] = useState<
    "strong" | "vague" | "missing_edge_case" | "misconception"
  >("strong");
  const [selectorDecision, setSelectorDecision] = useState<SelectNextQuestionResponse | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [compRes, setsRes] = await Promise.all([
        apiFetch<{ items: CompanyListItem[] }>("/api/v1/companies", {
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true
        }),
        apiFetch<{ items: QuestionSetDetail[] }>("/api/v1/interview-intelligence/question-sets", {
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true
        })
      ]);
      setCompanies(compRes.items);
      setQuestionSets(setsRes.items);
      if (compRes.items.length > 0 && !selectedCompanySlug) {
        const firstCo = compRes.items[0]!;
        setSelectedCompanySlug(firstCo.slug);
        if (firstCo.jobRoles.length > 0) {
          setSelectedRoleNormalized(firstCo.jobRoles[0]!.normalizedRole);
        }
      }
      if (setsRes.items.length > 0 && !activeSet) {
        setActiveSet(setsRes.items[0]!);
      }
    } catch (err) {
      onError(err);
    }
  }, [session.accessToken, onSessionRefreshed, onError, selectedCompanySlug, activeSet]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const completed = resumes.find((r) => r.parseStatus === "COMPLETED" && r.isActive);
    if (completed && !selectedResumeId) {
      setSelectedResumeId(completed.id);
    }
  }, [resumes, selectedResumeId]);

  const selectedCompany = companies.find((c) => c.slug === selectedCompanySlug) ?? null;

  const toggleCategory = (cat: InterviewQuestionFormat) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCompanySlug || !selectedRoleNormalized || !selectedResumeId) {
      onNotice("Select a company, role, and completed parsed resume first.");
      return;
    }
    setGenerating(true);
    onNotice(null);
    try {
      const mandatoryTopics = mandatoryTopicsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const created = await apiFetch<QuestionSetDetail>(
        "/api/v1/interview-intelligence/question-sets/generate",
        {
          method: "POST",
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true,
          body: {
            resumeId: selectedResumeId,
            companySlug: selectedCompanySlug,
            roleNormalized: selectedRoleNormalized,
            roundType: roundType || undefined,
            targetDurationSec: targetDurationMin * 60,
            targetQuestionCount,
            mandatoryTopics:
              mandatoryTopics.length > 0
                ? mandatoryTopics
                : ["core-cs-fundamentals", "jd-requirements", "resume-projects"],
            categories: selectedCategories.length > 0 ? selectedCategories : undefined,
            preferReportedQuestions: preferReported,
            includeAiSynthesis,
            includeSyntheticCompanyData: true
          }
        }
      );

      setActiveSet(created);
      setQuestionSets((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setAskedIds([]);
      setCoveredTopics([]);
      setElapsedMin(0);
      setSelectorDecision(null);
      onNotice(
        `Generated ${created.items.length} questions for ${created.company.name}.`
      );
    } catch (err) {
      onError(err);
    } finally {
      setGenerating(false);
    }
  };

  const handleSimulateNext = async () => {
    if (!activeSet) return;
    try {
      const lastAskedId = askedIds.length > 0 ? askedIds[askedIds.length - 1] : undefined;
      const evalPayload =
        lastAskedId !== undefined
          ? {
              overallScoreRatio:
                signalPreset === "strong" ? 0.92 : signalPreset === "vague" ? 0.45 : 0.65,
              missingSignals:
                signalPreset === "missing_edge_case" ? ["edge-case boundary check"] : [],
              vagueAnswer: signalPreset === "vague",
              misconceptionDetected: signalPreset === "misconception",
              strongAnswer: signalPreset === "strong"
            }
          : undefined;

      const decision = await apiFetch<SelectNextQuestionResponse>(
        `/api/v1/interview-intelligence/question-sets/${activeSet.id}/next-question`,
        {
          method: "POST",
          accessToken: session.accessToken,
          onSessionRefreshed,
          retryOn401: true,
          body: {
            currentQuestionId: lastAskedId,
            askedQuestionIds: askedIds,
            coveredTopics,
            elapsedDurationSec: elapsedMin * 60,
            rubricEvaluation: evalPayload,
            allowFollowUp: true
          }
        }
      );

      setSelectorDecision(decision);
      setCoveredTopics(decision.coveredTopics);
      if (decision.decision === "NEXT_QUESTION" && decision.nextQuestion) {
        setAskedIds((prev) => [...prev, decision.nextQuestion!.id]);
        setElapsedMin((m) => m + Math.round(decision.nextQuestion!.estimatedDurationSec / 60));
      }
    } catch (err) {
      onError(err);
    }
  };

  return (
    <section className="space-y-6">
      <form
        onSubmit={(e) => void handleGenerate(e)}
        className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Phase 4B · Company-Specific Question Set Generator
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Combines verified Resume Claims, Company Experiences/JDs, and CSE Knowledge Base
              rubrics deterministically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
          >
            Refresh Data
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="company-intel-company" className="mb-1 block text-xs text-slate-400">Company</label>
            <select
              id="company-intel-company"
              value={selectedCompanySlug}
              onChange={(e) => {
                const slug = e.target.value;
                setSelectedCompanySlug(slug);
                const co = companies.find((c) => c.slug === slug);
                setSelectedRoleNormalized(co?.jobRoles[0]?.normalizedRole ?? "");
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
            <label htmlFor="company-intel-role" className="mb-1 block text-xs text-slate-400">Target Role</label>
            <select
              id="company-intel-role"
              value={selectedRoleNormalized}
              onChange={(e) => setSelectedRoleNormalized(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="">-- Select role --</option>
              {(selectedCompany?.jobRoles ?? []).map((r) => (
                <option key={r.id} value={r.normalizedRole}>
                  {r.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="company-intel-resume" className="mb-1 block text-xs text-slate-400">Analyzed Resume</label>
            <select
              id="company-intel-resume"
              value={selectedResumeId}
              onChange={(e) => setSelectedResumeId(e.target.value)}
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
            <label htmlFor="company-intel-round" className="mb-1 block text-xs text-slate-400">Round Focus (Optional)</label>
            <select
              id="company-intel-round"
              value={roundType}
              onChange={(e) => setRoundType(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="">All Rounds</option>
              <option value="CODING">CODING</option>
              <option value="SYSTEM_DESIGN">SYSTEM_DESIGN</option>
              <option value="DEBUGGING">DEBUGGING</option>
              <option value="PHONE_SCREEN">PHONE_SCREEN</option>
              <option value="ONSITE_PANEL">ONSITE_PANEL</option>
            </select>
          </div>
          <div>
            <label htmlFor="company-intel-question-count" className="mb-1 block text-xs text-slate-400">Question Count</label>
            <input
              id="company-intel-question-count"
              type="number"
              min={3}
              max={25}
              value={targetQuestionCount}
              onChange={(e) => setTargetQuestionCount(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label htmlFor="company-intel-duration" className="mb-1 block text-xs text-slate-400">Target Duration (minutes)</label>
            <input
              id="company-intel-duration"
              type="number"
              min={10}
              max={180}
              value={targetDurationMin}
              onChange={(e) => setTargetDurationMin(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        <div>
          <label htmlFor="company-intel-mandatory-topics" className="mb-1 block text-xs text-slate-400">
            Mandatory Topics (comma-separated, enforced by deterministic selector)
          </label>
          <input
            id="company-intel-mandatory-topics"
            type="text"
            value={mandatoryTopicsInput}
            onChange={(e) => setMandatoryTopicsInput(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-xs text-slate-400">Question Formats (optional filter)</span>
          <div className="flex flex-wrap gap-2">
            {ALL_CATEGORIES.map((cat) => (
              <button
                type="button"
                key={cat}
                onClick={() => toggleCategory(cat)}
                className={`rounded-md border px-2.5 py-1 text-xs ${
                  selectedCategories.includes(cat)
                    ? "border-sky-500 bg-sky-500/20 text-sky-200"
                    : "border-slate-700 bg-slate-950 text-slate-400"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-slate-300">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={preferReported}
              onChange={(e) => setPreferReported(e.target.checked)}
            />
            Prioritize genuine reported company questions
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeAiSynthesis}
              onChange={(e) => setIncludeAiSynthesis(e.target.checked)}
            />
            Allow clearly labeled AI supplementary synthesis (when Gemini configured)
          </label>
        </div>

        <button
          type="submit"
          disabled={generating}
          className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-50"
        >
          {generating ? "Generating Interview Blueprint..." : "Generate Question Set"}
        </button>
      </form>

      {questionSets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {questionSets.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setActiveSet(s);
                setAskedIds([]);
                setCoveredTopics([]);
                setElapsedMin(0);
                setSelectorDecision(null);
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs ${
                activeSet?.id === s.id
                  ? "border-sky-500 bg-sky-500/20 text-white"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-white"
              }`}
            >
              {s.company.name} · {s.role?.title ?? "Role"} ({s.items.length} Qs)
            </button>
          ))}
        </div>
      )}

      {activeSet && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                {activeSet.company.name} — {activeSet.role?.title}
              </h3>
              <span className="text-slate-400">
                {activeSet.items.length} questions · {Math.round(activeSet.targetDurationSec / 60)} min
              </span>
            </div>

            {activeSet.usedFallbackStrategy && activeSet.fallbackReason && (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">
                Standard Role Fallback Active: {activeSet.fallbackReason}
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2 text-slate-300">
              <span>Reported: {activeSet.evidenceSummary.reportedQuestionsSelected ?? 0}</span>
              <span>· Adapted: {activeSet.evidenceSummary.adaptedQuestionsSelected ?? 0}</span>
              <span>· Resume Projects: {activeSet.evidenceSummary.resumeProjectQuestionsSelected ?? 0}</span>
              <span>· Role Fallback: {activeSet.evidenceSummary.fallbackQuestionsSelected ?? 0}</span>
              <span>· AI Unverified: {activeSet.evidenceSummary.aiGeneratedQuestionsSelected ?? 0}</span>
            </div>
            {activeSet.planMetadata.llmStatusNote && (
              <p className="mt-1 text-slate-400">
                Orchestrator: {activeSet.planMetadata.llmStatusNote}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs">
            <h3 className="text-sm font-semibold text-white">
              Deterministic Adaptive Question Selector Preview
            </h3>
            <p className="mt-1 text-slate-400">
              Steps through the plan outside the LLM, enforcing mandatory topics and triggering
              adaptive follow-ups from rubric evaluation signals.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <select
                value={signalPreset}
                onChange={(e) =>
                  setSignalPreset(
                    e.target.value as "strong" | "vague" | "missing_edge_case" | "misconception"
                  )
                }
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
              >
                <option value="strong">Prev Answer: Strong (&gt;=85%)</option>
                <option value="vague">Prev Answer: Vague (&lt;60%)</option>
                <option value="missing_edge_case">Prev Answer: Missing Edge Case</option>
                <option value="misconception">Prev Answer: Misconception Detected</option>
              </select>
              <button
                type="button"
                onClick={() => void handleSimulateNext()}
                className="rounded bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-700"
              >
                Select Next Question ({askedIds.length}/{activeSet.items.length} asked, {elapsedMin} min)
              </button>
            </div>
            {selectorDecision && (
              <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1">
                <p className="font-semibold text-sky-300">
                  Decision: {selectorDecision.decision}
                  {selectorDecision.budgetExtendedForMandatoryCoverage &&
                    " (Duration Extended for Mandatory Coverage)"}
                </p>
                <p className="text-slate-300">{selectorDecision.reason}</p>
                {selectorDecision.recommendedFollowUp && (
                  <p className="text-amber-300">
                    Follow-Up ({selectorDecision.recommendedFollowUp.triggerCondition}):{" "}
                    {selectorDecision.recommendedFollowUp.prompt}
                  </p>
                )}
                {selectorDecision.nextQuestion && !selectorDecision.recommendedFollowUp && (
                  <p className="text-emerald-300">
                    Next Prompt: {selectorDecision.nextQuestion.prompt}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-3">
            {activeSet.items.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-200">Q{item.orderIndex}</span>
                    <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-300">
                      {item.questionCategory}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 font-medium ${
                        CLASSIFICATION_STYLES[item.sourceClassification] ??
                        "border-slate-700 text-slate-300"
                      }`}
                    >
                      {item.sourceClassification}
                    </span>
                  </div>
                  <span className="text-slate-400">
                    {item.reliabilityTier} · conf {item.confidenceScore} ·{" "}
                    {Math.round(item.estimatedDurationSec / 60)}m
                  </span>
                </div>

                <p className="text-sm text-white">{item.prompt}</p>

                {item.resumeEvidenceExcerpt && (
                  <p className="rounded border border-violet-500/20 bg-violet-500/10 p-2 text-violet-200">
                    Resume Evidence Excerpt: &ldquo;{item.resumeEvidenceExcerpt}&rdquo;
                  </p>
                )}

                {item.sourceUrl && (
                  <p className="text-slate-400">
                    Source:{" "}
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 hover:underline"
                    >
                      {item.sourceTitle ?? item.sourceUrl}
                    </a>
                    {item.reportedInterviewDate &&
                      ` · Interviewed ${new Date(item.reportedInterviewDate).toLocaleDateString()}`}
                  </p>
                )}

                <details className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <summary className="cursor-pointer font-medium text-slate-300">
                    Expected Answer, Evaluation Rubric & Adaptive Follow-Ups
                  </summary>
                  <div className="mt-2 space-y-2 text-slate-300">
                    <p>
                      <strong className="text-white">Expected Summary:</strong>{" "}
                      {item.expectedAnswer.summary}
                    </p>
                    <p>
                      <strong className="text-white">Evidence Requirements:</strong>{" "}
                      {item.evidenceRequirements.join("; ")}
                    </p>
                    <div>
                      <strong className="text-white">Rubric Criteria (Pass {item.evaluationRubric.passingScore}/{item.evaluationRubric.maxScore}):</strong>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {item.evaluationRubric.criteria.map((c, idx) => (
                          <li key={idx}>
                            {c.criterion} ({Math.round(c.weight * 100)}%) — Signals:{" "}
                            {c.requiredSignals.join(", ")}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </details>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
