/**
 * Settings category navigator. Only the selected feature panel is mounted.
 * Fully usable from the keyboard: see `model/useSettingsKeyboard.ts`.
 */

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { isTauriRuntime } from "@/shared/lib";
import type { SettingsBundle } from "@/shared/settings";

import { useSettingsKeyboard } from "./model/useSettingsKeyboard";
import { SETTINGS_SECTIONS } from "./sectionRegistry";

const SECTION_IDS = SETTINGS_SECTIONS.map(({ id }) => id);

function leaveSettings() {
  if (!isTauriRuntime()) return;
  void invoke("enter_capture_mode").catch(() => undefined);
}

export function SettingsPage({
  bundle,
  focusSectionId,
}: {
  bundle: SettingsBundle;
  focusSectionId?: string | null;
}) {
  // With no target section, open the one asking for attention (an update
  // ready to install), so the menu's dot leads somewhere; else the first.
  const defaultSection =
    SETTINGS_SECTIONS.find((section) => section.badge?.(bundle))?.id ??
    SETTINGS_SECTIONS[0]?.id ??
    "";
  const [activeSectionId, setActiveSectionId] = useState(
    isKnownSection(focusSectionId) ? focusSectionId : defaultSection,
  );

  useEffect(() => {
    if (isKnownSection(focusSectionId)) setActiveSectionId(focusSectionId);
  }, [focusSectionId]);

  const activeSection = useMemo(
    () =>
      SETTINGS_SECTIONS.find(({ id }) => id === activeSectionId) ??
      SETTINGS_SECTIONS[0],
    [activeSectionId],
  );

  const navRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const keyboard = useSettingsKeyboard({
    navRef,
    panelRef,
    sectionIds: SECTION_IDS,
    activeSectionId: activeSection?.id ?? "",
    onSelectSection: setActiveSectionId,
    onExit: leaveSettings,
  });

  if (!activeSection) return null;

  const ActiveSection = activeSection.Component;

  return (
    <section
      className="settings-keyboard mt-3 grid h-[600px] grid-cols-[156px_minmax(0,1fr)] overflow-hidden rounded-lg border border-[var(--lin-border)] bg-[var(--lin-bg)] shadow-2xl transition-colors"
      onKeyDown={keyboard.onKeyDown}
    >
      <nav
        aria-label={bundle.strings.menu.settings}
        className="flex flex-col border-r border-[var(--lin-border)] bg-[var(--lin-bg-hover)] px-2 py-3"
        ref={navRef}
      >
        <p className="px-2 pb-2 text-xs font-semibold text-[var(--lin-text)]">
          {bundle.strings.menu.settings}
        </p>
        <div className="grid gap-1">
          {SETTINGS_SECTIONS.map((section) => {
            const active = section.id === activeSection.id;
            const badged = section.badge?.(bundle) ?? false;
            return (
              <button
                aria-current={active ? "page" : undefined}
                className={`flex w-full items-center justify-between gap-2 rounded-md border-l-2 px-2.5 py-2 text-left text-xs transition ${
                  active
                    ? "border-[var(--lin-text)] bg-[var(--lin-bg)] font-medium text-[var(--lin-text)]"
                    : "border-transparent text-[var(--lin-text-dim)] hover:bg-[var(--lin-bg)] hover:text-[var(--lin-text)]"
                }`}
                data-section-id={section.id}
                key={section.id}
                onClick={() => setActiveSectionId(section.id)}
                type="button"
              >
                <span className="truncate">{section.title(bundle.strings)}</span>
                {badged ? (
                  <span
                    aria-label={bundle.strings.update.badgeLabel}
                    className="h-2 w-2 shrink-0 rounded-full bg-[var(--lin-accent)]"
                    role="img"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="mt-auto px-2 pt-3 text-[10px] leading-4 text-[var(--lin-text-mute)]">
          {bundle.strings.settings.keyboardHint}
        </p>
      </nav>

      <div className="min-w-0 overflow-y-auto px-5 py-5" ref={panelRef}>
        <header className="border-b border-[var(--lin-border)] pb-4">
          <h1 className="text-base font-semibold text-[var(--lin-text)]">
            {activeSection.title(bundle.strings)}
          </h1>
          <p className="mt-1 max-w-[44ch] text-xs leading-5 text-[var(--lin-text-dim)]">
            {activeSection.hint(bundle.strings)}
          </p>
        </header>
        <div className="pt-4">
          <ActiveSection bundle={bundle} />
        </div>
      </div>
    </section>
  );
}

function isKnownSection(sectionId: string | null | undefined): sectionId is string {
  return Boolean(
    sectionId && SETTINGS_SECTIONS.some(({ id }) => id === sectionId),
  );
}
