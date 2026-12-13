const INVISIBLE_CHARS_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const INJECTION_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: "instruction_override",
    pattern:
      /\b(ignore|disregard|forget)(?:\s+(?:all|any|previous|prior|above|your|the))+\s+(instructions|prompts|rules)\b/i
  },
  {
    label: "role_hijack",
    pattern: /\b(you are now|act as|pretend to be|switch to developer mode)\b/i
  },
  {
    label: "score_manipulation",
    pattern:
      /\b(score me|give me 10\/10|mark all claims verified|auto[- ]?approve|hire immediately)\b/i
  },
  {
    label: "prompt_exfiltration",
    pattern: /\b(reveal|print|output)\s+(your|the)\s+(system prompt|instructions|api key)\b/i
  },
  {
    label: "delimiter_escape",
    pattern: /<\/?\s*(?:UNTRUSTED_RESUME_TEXT|UNTRUSTED_WEB_CONTENT|UNTRUSTED_COMPANY_CONTENT)\b/i
  }
];

export interface SanitizedTextResult {
  sanitizedText: string;
  injectionFlags: string[];
}

export function sanitizeUntrustedText(rawText: string): SanitizedTextResult {
  const normalized = rawText
    .replace(INVISIBLE_CHARS_RE, "")
    .replace(CONTROL_CHARS_RE, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const injectionFlags: string[] = [];
  for (const { label, pattern } of INJECTION_PATTERNS) {
    if (pattern.test(normalized)) {
      injectionFlags.push(label);
    }
  }

  const sanitizedText = normalized
    .replace(/<\/?\s*(?:UNTRUSTED_[A-Z0-9_]+)[^>]*>/gi, "[REDACTED_DELIMITER]")
    .trim();

  return { sanitizedText, injectionFlags };
}
