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
  company: { slug: string; name: string; isSynthetic: boolean } | null;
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
  REPORTED_COMPANY_QUESTION: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ADAPTED_COMPANY_QUESTION: "bg-sky-50 text-sky-800 border-sky-200",
  RESUME_PROJECT_QUESTION: "bg-emerald-50 text-emerald-800 border-emerald-200",
  STANDARD_ROLE_FALLBACK: "bg-amber-50 text-amber-800 border-amber-200",
  AI_GENERATED_SUGGESTION: "bg-violet-50 text-violet-800 border-violet-200"
};

const SOURCE_LABELS: Record<string, string> = {
  REPORTED_COMPANY_QUESTION: "Reported company question",
  ADAPTED_COMPANY_QUESTION: "Adapted company question",
  RESUME_PROJECT_QUESTION: "From your resume",
  STANDARD_ROLE_FALLBACK: "General role practice",
  AI_GENERATED_SUGGESTION: "AI suggestion · unverified"
};

const formatLabel = (value: string) =>
  value.toLowerCase().replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());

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
        `Generated ${created.items.length} questions for ${created.company?.name ?? "resume practice"}.`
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
        className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-emerald-700">Company preparation</p>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
              Practice with a company in mind
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Build a question set using your resume projects, the role and available company
              interview material. Review questions and answer guidance at your own pace.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            Refresh
          </button>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="company-intel-company" className="mb-2 block text-sm font-medium text-slate-700">Company</label>
            <select
              id="company-intel-company"
              value={selectedCompanySlug}
              onChange={(e) => {
                const slug = e.target.value;
                setSelectedCompanySlug(slug);
                const co = companies.find((c) => c.slug === slug);
                setSelectedRoleNormalized(co?.jobRoles[0]?.normalizedRole ?? "");
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            >
              <option value="">Choose a company</option>
              {companies.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name} {c.isSynthetic ? "(example data)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="company-intel-role" className="mb-2 block text-sm font-medium text-slate-700">Target role</label>
            <select
              id="company-intel-role"
              value={selectedRoleNormalized}
              onChange={(e) => setSelectedRoleNormalized(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            >
              <option value="">Choose a role</option>
              {(selectedCompany?.jobRoles ?? []).map((r) => (
                <option key={r.id} value={r.normalizedRole}>
                  {r.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="company-intel-resume" className="mb-2 block text-sm font-medium text-slate-700">Your resume</label>
            <select
              id="company-intel-resume"
              value={selectedResumeId}
              onChange={(e) => setSelectedResumeId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            >
              <option value="">Choose an analyzed resume</option>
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

        {!resumes.some((resume) => resume.parseStatus === "COMPLETED") && (
          <p className="rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
            Upload your resume and wait for its analysis to finish before creating a question set.
            Your projects and technologies help personalize the questions.
          </p>
        )}
        {selectedCompany?.isSynthetic && (
          <p className="text-sm leading-6 text-slate-600">This company uses example data. Its questions are practice material, not verified reports of real company interviews.</p>
        )}
        <details className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">
            Customize your question set <span className="ml-2 font-normal text-slate-600">{targetQuestionCount} questions · {targetDurationMin} minutes</span>
          </summary>
          <div className="mt-5 space-y-5">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="company-intel-round" className="mb-2 block text-sm font-medium text-slate-700">Interview round</label>
            <select
              id="company-intel-round"
              value={roundType}
              onChange={(e) => setRoundType(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            >
              <option value="">All rounds</option>
              <option value="CODING">Coding</option>
              <option value="SYSTEM_DESIGN">System design</option>
              <option value="DEBUGGING">Debugging</option>
              <option value="PHONE_SCREEN">Phone screen</option>
              <option value="ONSITE_PANEL">Onsite panel</option>
            </select>
          </div>
          <div>
            <label htmlFor="company-intel-question-count" className="mb-2 block text-sm font-medium text-slate-700">Number of questions</label>
            <input
              id="company-intel-question-count"
              type="number"
              min={3}
              max={25}
              value={targetQuestionCount}
              onChange={(e) => setTargetQuestionCount(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            />
          </div>
          <div>
            <label htmlFor="company-intel-duration" className="mb-2 block text-sm font-medium text-slate-700">Duration in minutes</label>
            <input
              id="company-intel-duration"
              type="number"
              min={10}
              max={180}
              value={targetDurationMin}
              onChange={(e) => setTargetDurationMin(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            />
          </div>
        </div>

        <div>
          <label htmlFor="company-intel-mandatory-topics" className="mb-2 block text-sm font-medium text-slate-700">
            Topics to include (separate with commas)
          </label>
          <input
            id="company-intel-mandatory-topics"
            type="text"
            value={mandatoryTopicsInput}
            onChange={(e) => setMandatoryTopicsInput(e.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-sm text-slate-900 shadow-sm focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
          />
        </div>

        <div>
          <span className="mb-2 block text-sm font-medium text-slate-700">Question formats · optional</span>
          <div className="flex flex-wrap gap-2">
            {ALL_CATEGORIES.map((cat) => (
              <button
                type="button"
                key={formatLabel(cat)}
                onClick={() => toggleCategory(cat)}
                aria-pressed={selectedCategories.includes(cat)}
                className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
                  selectedCategories.includes(cat)
                    ? "border-emerald-600 bg-emerald-50 font-medium text-emerald-800"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                }`}
              >
                {formatLabel(cat)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 text-sm text-slate-600">
          <label className="flex items-center gap-2">
            <input
              className="h-4 w-4 accent-emerald-700"
              type="checkbox"
              checked={preferReported}
              onChange={(e) => setPreferReported(e.target.checked)}
            />
            Prioritize reported company questions when available
          </label>
          <label className="flex items-center gap-2">
            <input
              className="h-4 w-4 accent-emerald-700"
              type="checkbox"
              checked={includeAiSynthesis}
              onChange={(e) => setIncludeAiSynthesis(e.target.checked)}
            />
            Include clearly labeled AI suggestions when available
          </label>
        </div>

          </div>
        </details>
        <button
          type="submit"
          disabled={generating || !selectedCompanySlug || !selectedRoleNormalized || !selectedResumeId}
          className="w-full rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-slate-900 shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {generating ? "Creating your question set…" : "Create question set"}
        </button>
      </form>

      {questionSets.length > 0 && (
        <div>
          <h3 className="mb-3 text-sm font-semibold text-slate-700">Your saved question sets</h3>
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
              aria-pressed={activeSet?.id === s.id}
              className={`max-w-full rounded-xl border px-4 py-3 text-left text-sm ${
                activeSet?.id === s.id
                  ? "border-emerald-600 bg-emerald-50 font-medium text-emerald-900"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
              }`}
            >
              {s.company?.name ?? "Resume practice"} · {s.role?.title ?? "Role"} ({s.items.length} Qs)
            </button>
          ))}
          </div>
        </div>
      )}

      {activeSet && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {activeSet.company?.name ?? "Resume practice"} — {activeSet.role?.title}
              </h3>
              <span className="text-slate-600">
                {activeSet.items.length} questions · {Math.round(activeSet.targetDurationSec / 60)} min
              </span>
            </div>

            {activeSet.company?.isSynthetic && (
              <p className="mt-3 text-sm text-amber-800">Example company data · use this set for practice.</p>
            )}
            {activeSet.usedFallbackStrategy && activeSet.fallbackReason && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                General role questions are included: {activeSet.fallbackReason}
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-600">
              <span>Reported: {activeSet.evidenceSummary.reportedQuestionsSelected ?? 0}</span>
              <span>· Adapted: {activeSet.evidenceSummary.adaptedQuestionsSelected ?? 0}</span>
              <span>· From your resume: {activeSet.evidenceSummary.resumeProjectQuestionsSelected ?? 0}</span>
              <span>· General role: {activeSet.evidenceSummary.fallbackQuestionsSelected ?? 0}</span>
              <span>· AI suggestions (unverified): {activeSet.evidenceSummary.aiGeneratedQuestionsSelected ?? 0}</span>
            </div>
            {activeSet.planMetadata.llmStatusNote && (
              <p className="mt-2 text-slate-600">
                Generation note: {activeSet.planMetadata.llmStatusNote}
              </p>
            )}
          </div>

          <details className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 text-sm">
            <summary className="cursor-pointer font-medium text-slate-700">
              Explore the question sequence
            </summary>
            <p className="mt-2 text-slate-600">
              Preview how the next question changes with a simulated answer quality.
              This preview does not record or evaluate your answers.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <select
                aria-label="Simulated previous answer quality"
                value={signalPreset}
                onChange={(e) =>
                  setSignalPreset(
                    e.target.value as "strong" | "vague" | "missing_edge_case" | "misconception"
                  )
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 sm:w-auto"
              >
                <option value="strong">Strong answer (85% or more)</option>
                <option value="vague">Vague answer (under 60%)</option>
                <option value="missing_edge_case">Missing an edge case</option>
                <option value="misconception">Contains a misconception</option>
              </select>
              <button
                type="button"
                onClick={() => void handleSimulateNext()}
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                Preview next question ({askedIds.length}/{activeSet.items.length} selected, {elapsedMin} min)
              </button>
            </div>
            {selectorDecision && (
              <div className="mt-3 rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm leading-6 space-y-1">
                <p className="font-semibold text-emerald-900">
                  {formatLabel(selectorDecision.decision)}
                  {selectorDecision.budgetExtendedForMandatoryCoverage &&
                    " · Extra time for required topics"}
                </p>
                <p className="text-slate-600">{selectorDecision.reason}</p>
                {selectorDecision.recommendedFollowUp && (
                  <p className="text-amber-800">
                    Follow-up ({formatLabel(selectorDecision.recommendedFollowUp.triggerCondition)}):{" "}
                    {selectorDecision.recommendedFollowUp.prompt}
                  </p>
                )}
                {selectorDecision.nextQuestion && !selectorDecision.recommendedFollowUp && (
                  <p className="text-emerald-900">
                    Next question: {selectorDecision.nextQuestion.prompt}
                  </p>
                )}
              </div>
            )}
          </details>

          <div className="space-y-4">
            {activeSet.items.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 text-sm space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-700">Q{item.orderIndex}</span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">
                      {formatLabel(item.questionCategory)}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-1 font-medium ${
                        CLASSIFICATION_STYLES[item.sourceClassification] ??
                        "border-slate-200 text-slate-600"
                      }`}
                    >
                      {SOURCE_LABELS[item.sourceClassification] ?? formatLabel(item.sourceClassification)}
                    </span>
                  </div>
                  <span className="text-slate-600">
                    {formatLabel(item.reliabilityTier)} · confidence {Math.round(item.confidenceScore * 100)}% ·{" "}
                    {Math.round(item.estimatedDurationSec / 60)}m
                  </span>
                </div>

                <p className="text-base font-medium leading-7 text-slate-900">{item.prompt}</p>

                {item.resumeEvidenceExcerpt && (
                  <p className="rounded-xl border-l-2 border-emerald-500 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">
                    Connected to your resume: &ldquo;{item.resumeEvidenceExcerpt}&rdquo;
                  </p>
                )}

                {item.sourceUrl && (
                  <p className="text-slate-600">
                    Source:{" "}
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-700 underline decoration-sky-200 underline-offset-2 hover:decoration-sky-700"
                    >
                      {item.sourceTitle ?? item.sourceUrl}
                    </a>
                    {item.reportedInterviewDate &&
                      ` · Interviewed ${new Date(item.reportedInterviewDate).toLocaleDateString()}`}
                  </p>
                )}

                <details className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <summary className="cursor-pointer font-medium text-slate-700">
                    Answer guidance and evaluation criteria
                  </summary>
                  <div className="mt-4 space-y-4 leading-6 text-slate-600">
                    <p>
                      <strong className="text-slate-800">What a strong answer covers:</strong>{" "}
                      {item.expectedAnswer.summary}
                    </p>
                    <p>
                      <strong className="text-slate-800">Evidence to explain:</strong>{" "}
                      {item.evidenceRequirements.join("; ")}
                    </p>
                    <div>
                      <strong className="text-slate-800">Evaluation criteria (pass {item.evaluationRubric.passingScore}/{item.evaluationRubric.maxScore}):</strong>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {item.evaluationRubric.criteria.map((c, idx) => (
                          <li key={idx}>
                            {c.criterion} ({Math.round(c.weight * 100)}%) · Look for:{" "}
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
