import type { ResumeDetailDto, ResumeListItemDto } from "@interviewer/shared-contracts";

interface ResumeSectionProps {
  resumes: ResumeListItemDto[];
  selectedResume: ResumeDetailDto | null;
  uploadingResume: boolean;
  onUpload: (file: File | null, replaceId?: string) => void;
  onSelect: (resumeId: string) => void;
  onReparse: (resumeId: string) => void;
  onDelete: (resumeId: string) => void;
}

export function ResumeSection({
  resumes,
  selectedResume,
  uploadingResume,
  onUpload,
  onSelect,
  onReparse,
  onDelete
}: ResumeSectionProps) {
  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-sm font-semibold text-white">
          Upload Resume (PDF or DOCX, max 10 MB)
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Validated for magic bytes, scanned with ClamAV, encrypted at rest, and retained for 30 days.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={uploadingResume}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              onUpload(f, selectedResume?.id);
              e.target.value = "";
            }}
            className="text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-600 file:px-3.5 file:py-2 file:text-xs file:font-medium file:text-white hover:file:bg-sky-500"
          />
          {uploadingResume && (
            <span className="text-xs text-sky-300">Scanning and analyzing...</span>
          )}
        </div>
      </div>

      {resumes.length > 0 && (
        <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="text-sm font-semibold text-white">Uploaded Resumes</h2>
          {resumes.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
            >
              <button
                onClick={() => onSelect(r.id)}
                className="text-left font-medium text-sky-300 hover:underline"
              >
                {r.originalFilename} {r.isActive ? "(Active)" : "(Replaced)"}
              </button>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Scan: {r.scanStatus}</span>
                <span className="text-slate-400">Parse: {r.parseStatus}</span>
                <button
                  onClick={() => onReparse(r.id)}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                >
                  Re-analyze
                </button>
                <button
                  onClick={() => onDelete(r.id)}
                  className="rounded border border-rose-500/40 bg-rose-950/40 px-2 py-1 text-rose-200 hover:bg-rose-900/50"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedResume && (
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Extracted Resume Review — {selectedResume.originalFilename}
            </h2>
            <p className="text-xs text-slate-400">
              Expires {new Date(selectedResume.expiresAt).toLocaleDateString()} ·{" "}
              {selectedResume.injectionFlags.length > 0
                ? `Prompt-injection flags: ${selectedResume.injectionFlags.join(", ")}`
                : "No prompt-injection flags"}
            </p>
          </div>

          {selectedResume.parseError && (
            <p className="rounded bg-amber-950/40 p-2.5 text-xs text-amber-200">
              Parse notice: {selectedResume.parseError}
            </p>
          )}

          {selectedResume.analysis && (
            <div className="space-y-4">
              <p className="text-xs text-slate-300">{selectedResume.analysis.summary}</p>
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  Explicitly Stated vs. AI-Inferred Claims ({selectedResume.claims.length})
                </h3>
                <div className="space-y-2">
                  {selectedResume.claims.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-200">
                          [{c.claimType}] {c.statement}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            c.sourceType === "EXPLICITLY_STATED"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {c.sourceType} · conf {c.confidenceScore} ·{" "}
                          {c.evidenceVerified ? "Evidence Verified" : "Unverified Excerpt"}
                        </span>
                      </div>
                      <p className="mt-1 italic text-slate-400">
                        Evidence: &ldquo;{c.evidenceExcerpt}&rdquo;
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
