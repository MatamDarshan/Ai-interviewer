# Phase 2B API Documentation — Resume Intelligence & Malware Scanning

All resume endpoints require `Authorization: Bearer <accessToken>` and role `CANDIDATE` or `ADMIN`. Candidates may only access their own resumes.

---

## Security & Validation Pipeline

1. **Upload Constraints:** `.pdf` and `.docx` only, max `MAX_RESUME_SIZE_BYTES` (default `10 MB`).
2. **Magic-Byte & Structural Checks:**
   - **PDF:** Verifies `%PDF-` signature and rejects/quarantines active constructs (`/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/AA`, `/RichMedia`, `/XFA`).
   - **DOCX:** Verifies `PK\x03\x04` signature, `[Content_Types].xml`, and `word/document.xml`, guards against zip bombs (`<= 50 MB` decompressed, `<= 1000` entries), and rejects/quarantines embedded VBA macros (`vbaProject.bin`).
3. **ClamAV Scan (`INSTREAM`):** Streams upload bytes to `clamd` (`CLAMAV_HOST:CLAMAV_PORT`). Infected or suspicious files are encrypted and isolated in `storage/quarantine/`, marked `scanStatus = INFECTED`, audited (`RESUME_MALWARE_DETECTED` / `RESUME_SUSPICIOUS_QUARANTINED`), and rejected with `422`.
4. **Encrypted Storage:** Clean files are stored AES-256-GCM encrypted in `storage/resumes/` separately from extracted text, analyses, and claims.
5. **Prompt-Injection Defense & Grounding (Python AI Service):**
   - Extracts plain text safely (`PyMuPDF` / `python-docx`), strips invisible/control characters, flags injection patterns, and wraps untrusted text inside randomized `<UNTRUSTED_RESUME_TEXT nonce="...">` delimiters with zero tool calls.
   - Gemini structured output separates `EXPLICITLY_STATED` facts from `AI_INFERRED` concepts/insights, includes confidence scores (`0.0–1.0`), and undergoes deterministic substring verification (`evidenceVerified`) against the extracted text.
6. **30-Day Retention:** `expiresAt` defaults to `createdAt + RESUME_RETENTION_DAYS` (`30` days), enforced by periodic cleanup and `POST /api/v1/admin/resumes/purge-expired`.

---

## Endpoints (`/api/v1/resumes`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/resumes` | Upload `multipart/form-data` (`file`), validate, scan, store encrypted, and analyze (`201`). Optional `?replaceResumeId=<uuid>`. |
| `POST` | `/api/v1/resumes/:id/replace` | Upload replacement file and deactivate `:id` (`replacedByResumeId`) (`201`). |
| `GET` | `/api/v1/resumes` | List candidate's non-deleted, non-expired resumes (`200`). |
| `GET` | `/api/v1/resumes/:id` | Get resume status, injection flags, `ResumeAnalysis`, and `ResumeClaim[]` (`200`). |
| `GET` | `/api/v1/resumes/:id/download` | Decrypt and download clean original resume (`200`). |
| `POST` | `/api/v1/resumes/:id/reparse` | Re-run text extraction & Gemini analysis on an existing clean resume (`200`). |
| `DELETE` | `/api/v1/resumes/:id` | Delete encrypted file and resume data (`204`). |

### Admin Retention Endpoint (`/api/v1/admin`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/admin/resumes/purge-expired` | Purge all expired resumes and encrypted/quarantined artifacts (`200`). |
