import { describe, expect, it } from "vitest";

import { stringsFor } from "@/shared/i18n";

import { aiErrorText } from "./errors";

// Every code `ai.rs` can return that has something specific to tell the user.
// `invalid_request` is deliberately absent: it has no user-side fix, so it
// falls back to the generic message with its code attached.
const SPECIFIC_CODES = [
  "invalid_key",
  "key_not_allowed",
  "region_unsupported",
  "missing_key",
  "quota_exceeded",
  "timeout",
  "network",
  "unsupported_model",
  "provider_error",
  "invalid_response",
  "credential_error",
  "unavailable",
];

describe("aiErrorText", () => {
  for (const language of ["en", "id"] as const) {
    const strings = stringsFor(language);
    const generic = strings.ai.errors.generic;

    it(`gives every specific code its own message (${language})`, () => {
      const messages = SPECIFIC_CODES.map((code) => aiErrorText(strings, code));
      for (const message of messages) expect(message).not.toContain(generic);
      expect(new Set(messages).size).toBe(SPECIFIC_CODES.length);
    });

    it(`names the code so a screenshot identifies the failure (${language})`, () => {
      expect(aiErrorText(strings, "invalid_key")).toBe(
        `${strings.ai.errors.invalidKey} (invalid_key)`,
      );
      expect(aiErrorText(strings, "internal")).toBe(`${generic} (internal)`);
    });
  }
});
