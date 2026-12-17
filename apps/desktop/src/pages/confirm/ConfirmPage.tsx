/**
 * The custom Linodea confirmation window (label "confirm").
 *
 * Rust shows this small, centered, always-on-top window when the app needs a
 * yes/no decision that must survive the main window being hidden:
 *   - "quit"         — quitting stops all reminders, so ask first.
 *   - "autostart"    — first-run prompt to enable launch-on-boot (recommended).
 *   - "autostartOff" — confirm turning OFF launch-on-startup in Settings
 *                      (reduces reliability the same way quitting does).
 *
 * Every kind here is triggered while the app already owns the foreground.
 * Windows will not bring a prompt forward for a background process, so
 * background news (a ready update) is badged, never prompted.
 *
 * Themed + i18n like the rest of the app, so it replaces the native OS dialog
 * (which read as an error/system alert and broke the app's visual language).
 * The action itself lives in the main window: this page only renders the choice
 * and emits `linodea:confirm-result` for `App` to act on.
 */

import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState } from "react";

import { getStoredLanguage } from "@/features/language";
import { CONFIRM_EVENT, CONFIRM_RESULT_EVENT } from "@/shared/config";
import { stringsFor } from "@/shared/i18n";
import { directionForKey, useTauriEvent } from "@/shared/lib";

type ConfirmKind = "quit" | "autostart" | "autostartOff";

interface ConfirmPayload {
  kind: ConfirmKind;
}

export function ConfirmPage() {
  const [kind, setKind] = useState<ConfirmKind | null>(null);
  const strings = useMemo(() => stringsFor(getStoredLanguage()), []);

  useTauriEvent<ConfirmPayload>(CONFIRM_EVENT, (payload) => setKind(payload.kind));

  // Startup race: if `show_confirm` fired before the listener above was ready
  // (the first-run autostart prompt), drain the kind Rust stashed.
  useEffect(() => {
    let mounted = true;
    void invoke<ConfirmKind | null>("take_pending_confirm")
      .then((pending) => {
        if (mounted && pending) setKind(pending);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  // Per-kind copy + which button is the recommended (emphasized, Enter) one.
  const view = useMemo(() => {
    if (kind === "quit") {
      return {
        title: strings.quitConfirm.title,
        body: strings.quitConfirm.body,
        primaryLabel: strings.quitConfirm.cancel, // "Keep running" — recommended
        primaryConfirmed: false,
        secondaryLabel: strings.quitConfirm.confirm, // "Quit anyway"
        secondaryDestructive: true,
      };
    }
    if (kind === "autostart") {
      return {
        title: strings.autostartPrompt.title,
        body: strings.autostartPrompt.body,
        primaryLabel: strings.autostartPrompt.enable, // "Yes" — recommended
        primaryConfirmed: true,
        secondaryLabel: strings.autostartPrompt.notNow,
        secondaryDestructive: false,
      };
    }
    if (kind === "autostartOff") {
      return {
        title: strings.disableAutostartConfirm.title,
        body: strings.disableAutostartConfirm.body,
        primaryLabel: strings.disableAutostartConfirm.keepOn, // recommended
        primaryConfirmed: false,
        secondaryLabel: strings.disableAutostartConfirm.turnOff,
        secondaryDestructive: true,
      };
    }
    return null;
  }, [kind, strings]);

  function resolve(confirmed: boolean) {
    if (kind) void emit(CONFIRM_RESULT_EVENT, { kind, confirmed });
    setKind(null);
    void invoke("dismiss_confirm").catch(() => undefined);
  }

  const secondaryRef = useRef<HTMLButtonElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // Keyboard: the recommended button has focus when the pop-up opens. Arrows
  // or WASD move between the two buttons (left/up = the left one), Enter
  // presses the highlighted one, Escape = the safe/decline outcome (never
  // quits, never enables) so an accidental dismiss can't do the surprising
  // thing.
  useEffect(() => {
    if (!view) return;
    const active = view;
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        resolve(false);
        return;
      }
      if (event.key === "Enter") {
        // preventDefault stops the browser's own click on the focused button,
        // so the choice resolves exactly once.
        event.preventDefault();
        if (document.activeElement === secondaryRef.current) {
          resolve(!active.primaryConfirmed);
        } else {
          resolve(active.primaryConfirmed);
        }
        return;
      }
      const direction = directionForKey(event.key);
      if (!direction) return;
      event.preventDefault();
      const target =
        direction === "left" || direction === "up"
          ? secondaryRef.current
          : primaryRef.current;
      target?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  if (!view) return null;

  return (
    <main className="keyboard-nav flex h-screen w-screen items-stretch bg-transparent p-2">
      <div className="flex w-full flex-col justify-between gap-3 rounded-2xl border border-[var(--lin-border)] bg-[var(--lin-bg)] px-5 py-4 shadow-2xl">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--lin-text)]">{view.title}</p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--lin-text-dim)]">
            {view.body}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            className={
              view.secondaryDestructive
                ? "h-8 rounded-md bg-[var(--lin-danger-fill)] px-3 text-xs font-medium text-white transition hover:bg-[var(--lin-danger-fill-hover)]"
                : "h-8 rounded-md border border-[var(--lin-border)] px-3 text-xs font-medium text-[var(--lin-text)] transition hover:bg-[var(--lin-bg-hover)]"
            }
            onClick={() => resolve(!view.primaryConfirmed)}
            ref={secondaryRef}
            type="button"
          >
            {view.secondaryLabel}
          </button>
          <button
            autoFocus
            className="h-8 rounded-md bg-[var(--lin-accent)] px-3 text-xs font-semibold text-[var(--lin-bg)] transition hover:opacity-90"
            onClick={() => resolve(view.primaryConfirmed)}
            ref={primaryRef}
            type="button"
          >
            {view.primaryLabel}
          </button>
        </div>
      </div>
    </main>
  );
}
