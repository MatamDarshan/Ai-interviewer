import type { ResumeDetailDto, ResumeListItemDto } from "@interviewer/shared-contracts";

interface ResumeSectionProps {
  resumes: ResumeListItemDto[];
  selectedResume: ResumeDetailDto | null;
  uploadingResume: boolean;
  onUpload: (file: File | null, replaceId?: string) => void;
  onSelect: (resumeId: string) => void;
  onReparse: (resumeId: string) => void;
  onDelete: (resumeId: string) => void;
  onStartPractice?: () => void;
}

function resumeStatus(resume: ResumeListItemDto): string {
  if (resume.scanStatus === "INFECTED") return "File blocked";
  if (resume.scanStatus === "FAILED") return "Scan needs attention";
  if (resume.scanStatus === "PENDING") return "Checking file";
  if (resume.parseStatus === "FAILED") return "Analysis needs attention";
  if (resume.parseStatus === "COMPLETED") return "Ready for practice";
  return "Analyzing resume";
}

function FileIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 3v6h6M8 13h8M8 17h5" />
    </svg>
  );
}

export function ResumeSection({
  resumes,
  selectedResume,
  uploadingResume,
  onUpload,
  onSelect,
  onReparse,
  onDelete,
  onStartPractice
}: ResumeSectionProps) {
  const analysis = selectedResume?.analysis;
  const projects = analysis?.explicitData.projects ?? [];
  const technologies = [...new Set([
    ...(analysis?.explicitData.technologies.map((technology) => technology.label) ?? []),
    ...(analysis?.explicitData.programmingLanguages.map((language) => language.label) ?? []),
    ...projects.flatMap((project) => project.technologies)
  ])];
  const readyForPractice = selectedResume?.isActive && selectedResume.scanStatus === "CLEAN" && selectedResume.parseStatus === "COMPLETED" && analysis;

  return (
    <section className="space-y-7" aria-labelledby="resume-heading">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">Your starting point</p>
        <h2 id="resume-heading" className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Great practice starts with your experience.</h2>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-600">Upload your resume to prepare for questions about the projects you built and the technologies you used.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><FileIcon /></span>
            <div>
              <h3 className="text-base font-semibold text-slate-900">{selectedResume ? "Update your resume" : "Upload your resume"}</h3>
              <p className="mt-1 text-sm text-slate-600">PDF or DOCX · up to 10 MB</p>
            </div>
          </div>
          <div className="mt-6 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-5 py-7 text-center">
            <p className="text-sm font-medium text-slate-800">{selectedResume ? "Have a newer version?" : "Bring your projects into the conversation."}</p>
            <p className="mx-auto mt-2 max-w-sm break-words text-sm leading-6 text-slate-600">
              {selectedResume ? `Uploading will replace ${selectedResume.originalFilename}.` : "Choose a resume to find your projects, skills, and interview topics."}
            </p>
            <label className={`relative mt-5 inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 focus-within:ring-4 focus-within:ring-emerald-200 ${uploadingResume ? "cursor-wait opacity-60" : ""}`}>
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0L7 9m5-5 5 5M4 16v4h16v-4" /></svg>
              {uploadingResume ? "Analyzing resume…" : "Choose resume"}
              <input
                type="file"
                aria-label={selectedResume ? "Upload a replacement resume" : "Upload your resume"}
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                disabled={uploadingResume}
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  onUpload(file, selectedResume?.id);
                  event.target.value = "";
                }}
                className="sr-only"
              />
            </label>
            {uploadingResume && <p role="status" className="mt-3 text-sm text-emerald-800">Checking your file and finding your interview topics…</p>}
          </div>
          <p className="mt-4 text-xs leading-5 text-slate-600">Your file is scanned for safety, encrypted, and retained for 30 days.</p>
        </div>

        <aside className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8" aria-label="How resume-based practice works">
          <h3 className="text-base font-semibold text-slate-900">From resume to interview-ready</h3>
          <ol className="mt-6 space-y-6">
            {[
              ["Share your experience", "Upload the resume you plan to use for your interviews."],
              ["Review your interview topics", "Check the projects and technologies found in your resume."],
              ["Practice explaining your work", "Answer personalized questions, then review your feedback."]
            ].map(([title, description], index) => (
              <li key={title} className="flex gap-3.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{index + 1}</span>
                <div><p className="text-sm font-semibold text-slate-800">{title}</p><p className="mt-1 text-sm leading-6 text-slate-600">{description}</p></div>
              </li>
            ))}
          </ol>
        </aside>
      </div>

      {selectedResume && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-start justify-between gap-5 border-b border-slate-100 p-6 sm:p-8">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Resume review</p>
              <h3 className="mt-2 text-xl font-semibold text-slate-900">Your experience. Your interview topics.</h3>
              <p className="mt-2 break-all text-sm text-slate-600">{selectedResume.originalFilename}</p>
            </div>
            {readyForPractice && onStartPractice && (
              <button type="button" onClick={onStartPractice} className="inline-flex shrink-0 items-center gap-3 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800">
                Set up my interview <span aria-hidden="true">→</span>
              </button>
            )}
          </div>

          <div className="space-y-7 p-6 sm:p-8">
            {selectedResume.parseError && (
              <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">Analysis notice: {selectedResume.parseError}</p>
            )}
            {selectedResume.quarantineReason && (
              <p role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm leading-6 text-rose-900">File notice: {selectedResume.quarantineReason}</p>
            )}
            {!analysis && <p role="status" className="rounded-xl bg-slate-50 p-5 text-sm leading-6 text-slate-600">{resumeStatus(selectedResume)}. Your projects and technologies will appear here when analysis is complete.</p>}

            {analysis && (
              <>
                <p className="max-w-3xl text-sm leading-7 text-slate-600">{analysis.summary}</p>
                <div className="grid items-start gap-7 lg:grid-cols-[1.5fr_1fr]">
                  <div>
                    <div className="mb-4 flex items-center gap-2.5"><h4 className="text-base font-semibold text-slate-900">Projects to talk about</h4><span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">{projects.length}</span></div>
                    {projects.length === 0 ? <p className="rounded-xl bg-slate-50 p-5 text-sm leading-6 text-slate-600">No projects were identified. If your resume includes projects, try re-analyzing it or uploading a clearer version.</p> : (
                      <div className="space-y-4">
                        {projects.map((project, index) => (
                          <article key={`${project.name}-${index}`} className="rounded-xl border border-slate-200 p-5">
                            <h5 className="font-semibold text-slate-900">{project.name}</h5>
                            <p className="mt-2 text-sm leading-6 text-slate-600">{project.summary}</p>
                            <div className="mt-4 flex flex-wrap gap-2">{project.technologies.map((technology) => <span key={technology} className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">{technology}</span>)}</div>
                            {(project.technicalConceptsExplicit.length > 0 || project.technicalConceptsInferred.length > 0) && (
                              <details className="mt-4 border-t border-slate-100 pt-3 text-sm">
                                <summary className="cursor-pointer font-medium text-slate-600">Explore related topics</summary>
                                {project.technicalConceptsExplicit.length > 0 && <p className="mt-3 leading-6 text-slate-600"><span className="font-medium text-slate-800">From your resume: </span>{project.technicalConceptsExplicit.join(", ")}</p>}
                                {project.technicalConceptsInferred.length > 0 && <p className="mt-3 leading-6 text-slate-600"><span className="font-medium text-slate-800">AI-suggested topics: </span>{project.technicalConceptsInferred.map((item) => item.concept).join(", ")}</p>}
                              </details>
                            )}
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rounded-xl bg-slate-50 p-5 sm:p-6">
                    <h4 className="text-base font-semibold text-slate-900">Your technology toolkit</h4>
                    <p className="mt-2 text-sm leading-6 text-slate-600">Technologies and languages identified in your resume and projects.</p>
                    <div className="mt-5 flex flex-wrap gap-2">{technologies.length ? technologies.map((technology) => <span key={technology} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700">{technology}</span>) : <p className="text-sm text-slate-600">No technologies were identified yet.</p>}</div>
                    {analysis.explicitData.skills.length > 0 && <div className="mt-6 border-t border-slate-200 pt-5"><h5 className="text-sm font-semibold text-slate-800">Other skills</h5><p className="mt-2 text-sm leading-7 text-slate-600">{analysis.explicitData.skills.map((skill) => skill.label).join(" · ")}</p></div>}
                  </div>
                </div>
                <details className="rounded-xl border border-slate-200">
                  <summary className="cursor-pointer px-5 py-4 text-sm font-medium text-slate-700">Review extraction evidence ({selectedResume.claims.length} details)</summary>
                  <div className="space-y-3 border-t border-slate-100 p-5">
                    <p className="text-sm leading-6 text-slate-600">Check what is stated in your resume and what the AI inferred. Inferred details may need clarification during practice.</p>
                    {selectedResume.claims.map((claim) => (
                      <div key={claim.id} className="rounded-xl bg-slate-50 p-4 text-sm">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <p className="font-medium leading-6 text-slate-800">{claim.statement}</p>
                          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${claim.sourceType === "EXPLICITLY_STATED" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{claim.sourceType === "EXPLICITLY_STATED" ? "From your resume" : "AI inferred"}</span>
                        </div>
                        <p className="mt-2 leading-6 text-slate-600">&ldquo;{claim.evidenceExcerpt}&rdquo;</p>
                        <p className="mt-3 text-xs text-slate-600">{claim.claimType.toLowerCase().replaceAll("_", " ")} · {Math.round(claim.confidenceScore * 100)}% confidence · {claim.evidenceVerified ? "Evidence verified" : "Unverified excerpt"}</p>
                      </div>
                    ))}
                  </div>
                </details>
              </>
            )}
            <p className="text-xs leading-6 text-slate-600">Retained until {new Date(selectedResume.expiresAt).toLocaleDateString()}.{selectedResume.injectionFlags.length > 0 && ` Content review flags: ${selectedResume.injectionFlags.join(", ")}.`}</p>
          </div>
        </div>
      )}

      {resumes.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <h3 className="text-base font-semibold text-slate-900">Your resumes</h3>
          <p className="mt-1 text-sm text-slate-600">Choose a file to review its projects and interview topics.</p>
          <div className="mt-5 space-y-3">
            {resumes.map((resume) => (
              <div key={resume.id} className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 ${selectedResume?.id === resume.id ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200"}`}>
                <button type="button" onClick={() => onSelect(resume.id)} aria-pressed={selectedResume?.id === resume.id} className="flex min-w-0 flex-1 items-start gap-3 text-left">
                  <span className="mt-1 shrink-0 text-slate-400"><FileIcon className="h-5 w-5" /></span>
                  <span className="min-w-0"><span className="block break-all text-sm font-semibold text-slate-800">{resume.originalFilename}</span><span className="mt-1 block text-xs leading-5 text-slate-600">{resume.isActive ? "Current resume" : "Previous version"} · {resumeStatus(resume)}</span></span>
                </button>
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => onReparse(resume.id)} aria-label={`Re-analyze ${resume.originalFilename}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">Re-analyze</button>
                  <button type="button" onClick={() => onDelete(resume.id)} aria-label={`Delete ${resume.originalFilename}`} className="rounded-lg px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50">Delete</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
