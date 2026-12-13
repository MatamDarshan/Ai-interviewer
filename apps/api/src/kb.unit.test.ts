import { describe, expect, it } from "vitest";
import { IngestKbDocumentRequestSchema, KbSearchRequestSchema } from "@interviewer/shared-contracts";
import { CORE_CSE_DOMAINS } from "./modules/kb/kb.seed.js";

describe("Phase 3A KB domain coverage, provenance, and URL audit", () => {
  it("defines all 8 required core CSE domains", () => {
    const slugs = new Set(CORE_CSE_DOMAINS.map((d) => d.slug));
    for (const required of [
      "dsa",
      "dbms",
      "os",
      "computer-networks",
      "oop",
      "software-engineering",
      "computer-architecture",
      "programming-languages"
    ]) {
      expect(slugs.has(required)).toBe(true);
    }
  });

  it("enforces valid source attribution and rejects fabricated/unsafe source URLs on SOURCE_BACKED", () => {
    expect(() =>
      IngestKbDocumentRequestSchema.parse({
        domainSlug: "dbms",
        title: "Unsourced doc",
        contentOrigin: "SOURCE_BACKED",
        sourceType: "CURATED_SAMPLE",
        content: "B+ trees keep all records in leaf nodes linked together."
      })
    ).toThrow(/sourceName/);

    expect(() =>
      IngestKbDocumentRequestSchema.parse({
        domainSlug: "dbms",
        title: "Wrong sourceType",
        contentOrigin: "SOURCE_BACKED",
        sourceName: "Textbook",
        sourceType: "AI_SYNTHESIZED",
        content: "B+ trees keep all records in leaf nodes linked together."
      })
    ).toThrow(/AI_SYNTHESIZED/);

    for (const badUrl of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "http://localhost:8080/fake",
      "https://fabricated.local/notes",
      "https://fake.invalid/spec",
      "https://intranet/doc"
    ]) {
      expect(() =>
        IngestKbDocumentRequestSchema.parse({
          domainSlug: "dbms",
          title: "Bad URL doc",
          contentOrigin: "SOURCE_BACKED",
          sourceName: "Sample",
          sourceUrl: badUrl,
          sourceType: "CURATED_SAMPLE",
          content: "B+ trees keep all records in leaf nodes linked together."
        })
      ).toThrow();
    }

    // OFFICIAL_SPEC requires sourceUrl
    expect(() =>
      IngestKbDocumentRequestSchema.parse({
        domainSlug: "computer-networks",
        title: "RFC 9293 TCP",
        contentOrigin: "SOURCE_BACKED",
        sourceName: "IETF RFC 9293",
        sourceType: "OFFICIAL_SPEC",
        content: "Transmission Control Protocol specification for reliable streams."
      })
    ).toThrow(/sourceUrl/);

    const valid = IngestKbDocumentRequestSchema.parse({
      domainSlug: "computer-networks",
      title: "RFC 9293 TCP",
      contentOrigin: "SOURCE_BACKED",
      sourceName: "IETF RFC 9293",
      sourceUrl: "https://www.rfc-editor.org/rfc/rfc9293",
      sourceType: "OFFICIAL_SPEC",
      content: "Transmission Control Protocol specification for reliable streams."
    });
    expect(valid.sourceUrl).toBe("https://www.rfc-editor.org/rfc/rfc9293");
  });

  it("prevents AI_GENERATED content from carrying external verification or source attribution", () => {
    expect(() =>
      IngestKbDocumentRequestSchema.parse({
        domainSlug: "dbms",
        title: "Mismatched AI doc",
        contentOrigin: "AI_GENERATED",
        sourceType: "CURATED_TEXTBOOK",
        content: "AI generated explanation without AI_SYNTHESIZED source type."
      })
    ).toThrow(/AI_SYNTHESIZED/);

    expect(() =>
      IngestKbDocumentRequestSchema.parse({
        domainSlug: "dbms",
        title: "Verified AI doc (invalid)",
        contentOrigin: "AI_GENERATED",
        sourceType: "AI_SYNTHESIZED",
        verifiedAt: "2026-12-13T00:00:00Z",
        content: "AI generated note falsely claiming external verification timestamp."
      })
    ).toThrow(/external verification/);

    expect(() =>
      IngestKbDocumentRequestSchema.parse({
        domainSlug: "dbms",
        title: "Sourced AI doc (invalid)",
        contentOrigin: "AI_GENERATED",
        sourceName: "MIT Press",
        sourceType: "AI_SYNTHESIZED",
        content: "AI generated note falsely claiming textbook attribution."
      })
    ).toThrow();

    const searchWithVersion = KbSearchRequestSchema.parse({
      query: "B+ tree indexing",
      domainSlug: "dbms",
      version: 2,
      verifiedOnly: true
    });
    expect(searchWithVersion.version).toBe(2);
  });
});
