/**
 * Updates section UI.
 *
 * The panel body only — SettingsPage renders the title and hint above it.
 * Once a newer version is found, its release notes show under the buttons so
 * the user can see what the restart brings before choosing it.
 */

import { openUrl } from "@tauri-apps/plugin-opener";

import { releasePageUrl } from "@/shared/config";
import type { Strings } from "@/shared/i18n";
import { isTauriRuntime } from "@/shared/lib";

import { parseReleaseNotes, type InlineSpan } from "../model/releaseNotes";
import type { AppUpdateController, AppUpdateState } from "../model/types";

export function AppUpdateSection({
  controller,
  strings,
}: {
  controller: AppUpdateController;
  strings: Strings;
}) {
  const { phase, supported, currentVersion, nextVersion } = controller.state;
  const offering =
    nextVersion !== null &&
    (phase === "downloading" || phase === "ready" || phase === "installing");
  const busy =
    phase === "checking" || phase === "downloading" || phase === "installing";

  return (
    <div className="grid gap-3">
      <div className="rounded-xl border border-[var(--lin-border)] bg-[var(--lin-bg-hover)] px-3 py-2.5">
        <p className="text-sm text-[var(--lin-text)]">
          {statusText(controller, strings)}
        </p>
        {currentVersion ? (
          <p className="mt-0.5 text-xs text-[var(--lin-text-mute)]">
            {strings.update.currentVersion(currentVersion)}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          className="rounded-md bg-[var(--lin-accent)] px-3 py-2 text-xs font-medium text-[var(--lin-bg)] disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!supported || busy}
          onClick={() => void controller.check()}
          type="button"
        >
          {phase === "checking"
            ? strings.update.checking
            : strings.update.checkButton}
        </button>

        {/* Only offered once the payload is on disk, so the click is instant. */}
        {phase === "ready" ? (
          <button
            className="rounded-md border border-[var(--lin-border)] px-3 py-2 text-xs font-medium text-[var(--lin-text)] transition hover:bg-[var(--lin-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void controller.install()}
            type="button"
          >
            {strings.update.installButton}
          </button>
        ) : null}
      </div>

      {offering ? (
        <ReleaseNotes state={controller.state} strings={strings} version={nextVersion} />
      ) : null}
    </div>
  );
}

function ReleaseNotes({
  state,
  strings,
  version,
}: {
  state: AppUpdateState;
  strings: Strings;
  version: string;
}) {
  const blocks = state.notes ? parseReleaseNotes(state.notes) : [];

  return (
    <section className="grid gap-2 border-t border-[var(--lin-border)] pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-[var(--lin-text)]">
          {strings.update.whatsNew(version)}
        </h2>
        <button
          data-focus="text"
          className="shrink-0 text-xs text-[var(--lin-text-dim)] underline-offset-2 hover:text-[var(--lin-text)] hover:underline"
          onClick={() => {
            if (isTauriRuntime()) void openUrl(releasePageUrl(version));
          }}
          type="button"
        >
          {strings.update.openReleasePage}
        </button>
      </div>

      {blocks.length > 0 ? (
        <div className="grid gap-2 text-xs leading-5 text-[var(--lin-text-dim)]">
          {blocks.map((block, index) => {
            if (block.kind === "heading") {
              return (
                <p className="pt-1 font-medium text-[var(--lin-text)]" key={index}>
                  <Spans spans={block.spans} />
                </p>
              );
            }
            if (block.kind === "bullets") {
              return (
                <ul className="grid list-disc gap-1 pl-4" key={index}>
                  {block.items.map((item, itemIndex) => (
                    <li key={itemIndex}>
                      <Spans spans={item} />
                    </li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={index}>
                <Spans spans={block.spans} />
              </p>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-[var(--lin-text-mute)]">
          {state.notesLoading
            ? strings.update.notesLoading
            : strings.update.notesUnavailable}
        </p>
      )}
    </section>
  );
}

function Spans({ spans }: { spans: InlineSpan[] }) {
  return (
    <>
      {spans.map((span, index) =>
        span.kind === "code" ? (
          <code
            className="rounded bg-[var(--lin-bg-hover)] px-1 py-px font-mono text-[11px] text-[var(--lin-text)]"
            key={index}
          >
            {span.text}
          </code>
        ) : span.kind === "bold" ? (
          <strong className="font-medium text-[var(--lin-text)]" key={index}>
            {span.text}
          </strong>
        ) : (
          <span key={index}>{span.text}</span>
        ),
      )}
    </>
  );
}

function statusText(
  { state }: AppUpdateController,
  strings: Strings,
): string {
  if (!state.supported) return strings.update.unavailable;
  switch (state.phase) {
    case "checking":
      return strings.update.checking;
    case "downloading":
      return strings.update.downloading(state.nextVersion ?? "");
    case "ready":
      return strings.update.ready(state.nextVersion ?? "");
    case "installing":
      return strings.update.installing;
    case "upToDate":
      return strings.update.upToDate;
    case "error":
      return strings.update.error;
    case "idle":
      // Nothing checked yet this session — the version line below carries the
      // only fact we actually have.
      return strings.update.notCheckedYet;
  }
}
