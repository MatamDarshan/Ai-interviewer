# Retention and Privacy Policy Implementation

Retention windows are configured in `.env`:

| Variable | Default | Applies to |
| :-- | :-- | :-- |
| `RAW_AUDIO_RETENTION` | `false` | Raw microphone audio; disabled by default |
| `RESUME_RETENTION_DAYS` | `30` | Uploaded resume files and extracted text |
| `TRANSCRIPT_RETENTION_DAYS` | `90` | Per-turn transcript text and code snippets |
| `REPORT_RETENTION_DAYS` | `90` | Report free text and AI commentary |
| `AUTH_TOKEN_RETENTION_DAYS` | `30` | Expired/revoked refresh-token records |

## Automated purge

`apps/api/src/server.ts` starts a 6-hour unref'd timer that runs:

- `resumeService.purgeExpiredResumes()` — deletes expired encrypted files and resume records.
- `interviewSessionService.purgeExpiredRetentionData()` — clears expired turn text/code/AI feedback, scrubs old report content while preserving structured provenance, and deletes old refresh-token rows.

Every purge writes an `INTERVIEW_RETENTION_PURGED` audit log entry with counts when any data changed.

## Manual purge

An administrator can trigger the interview/token purge on demand:

```bash
curl -X POST \
  -H "authorization: Bearer <admin-access-token>" \
  http://127.0.0.1:4000/api/v1/admin/retention/purge
```

Response example:

```json
{
  "transcriptsPurged": 2,
  "reportsPurged": 1,
  "authTokensPurged": 7
}
```

The per-session `retentionExpiresAt` trigger is cleared after a purge so the same batch is not repeatedly processed. Reports that were already scrubbed are skipped via the provenance note marker.

## Consent

Candidates must explicitly grant microphone streaming, transcript retention, and data processing consents before voice/transcript features are used. Consent records are auditable and can be revoked from the Candidate Profile view.

## Operational notes

- Backups must respect the same retention schedule; delete expired backup objects according to the maximum configured window (`max(RESUME_RETENTION_DAYS, TRANSCRIPT_RETENTION_DAYS, REPORT_RETENTION_DAYS, AUTH_TOKEN_RETENTION_DAYS)`).
- Raw audio is not retained by default. Enabling `RAW_AUDIO_RETENTION=true` requires a documented lawful basis and a shorter storage policy.
- Qdrant vector points are deleted when their source KB documents or resumes are removed; verify deletion during disaster-recovery rebuilds.
