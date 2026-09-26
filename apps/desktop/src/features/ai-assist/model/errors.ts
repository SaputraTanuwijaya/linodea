import type { Strings } from "@/shared/i18n";

/**
 * The line shown for a failed AI request. The code is appended so a screenshot
 * of the message says which failure it was, not just that one happened.
 */
export function aiErrorText(strings: Strings, code: string): string {
  return `${aiErrorMessage(strings, code)} (${code})`;
}

function aiErrorMessage(strings: Strings, code: string): string {
  const { errors } = strings.ai;
  switch (code) {
    case "invalid_key":
      return errors.invalidKey;
    case "key_not_allowed":
      return errors.keyNotAllowed;
    case "region_unsupported":
      return errors.region;
    case "missing_key":
      return errors.missingKey;
    case "quota_exceeded":
      return errors.quota;
    case "timeout":
      return errors.timeout;
    case "network":
      return errors.network;
    case "unsupported_model":
      return errors.model;
    case "provider_error":
      return errors.provider;
    case "invalid_response":
      return errors.invalidResponse;
    case "credential_error":
      return errors.credential;
    case "unavailable":
      return strings.ai.unavailable;
    default:
      return errors.generic;
  }
}
