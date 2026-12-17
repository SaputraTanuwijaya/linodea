/**
 * I/O seam over the Tauri updater/process plugins.
 *
 * Same reason `entities/reminder/api/commands.ts` exists: the hook stays a
 * state machine and every native call sits behind one mockable boundary.
 */

import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

import { releaseApiUrl } from "@/shared/config";

export type { Update };

/** Resolves to `null` when the running version is already the latest. */
export function checkForUpdate(): Promise<Update | null> {
  return check();
}

/**
 * Fetch the payload without applying it. Split from `installUpdate` on purpose:
 * downloading is invisible and can happen whenever, while installing restarts
 * the app — so only the restart needs the user's consent, and by then the bytes
 * are already on disk and the click is instant.
 */
export function downloadUpdate(update: Update): Promise<void> {
  return update.download();
}

/**
 * Apply an already-downloaded update, then relaunch. `relaunch()` replaces the
 * process, so nothing after this call runs on the success path.
 */
export async function installUpdate(update: Update): Promise<void> {
  await update.install();
  await relaunch();
}

/**
 * The release text for `version`, from the GitHub release itself. Best-effort:
 * resolves to null on any failure (offline, rate-limited, no such release,
 * empty body), never throws, and gives up after 10 s.
 */
export async function fetchReleaseNotes(version: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(releaseApiUrl(version), {
      headers: { Accept: "application/vnd.github+json" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const release = (await response.json()) as { body?: unknown };
    return typeof release.body === "string" && release.body.trim() !== ""
      ? release.body
      : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Best-effort: the version line is cosmetic, so a failure reads as "unknown". */
export async function readCurrentVersion(): Promise<string | null> {
  try {
    return await getVersion();
  } catch {
    return null;
  }
}
