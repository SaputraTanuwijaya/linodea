/**
 * Keyboard-only navigation for the Settings page.
 *
 * Two zones: the sidebar of sections and the panel of controls.
 *   Sidebar: Up/Down (W/S) switch section; Right (D) or Enter step into the
 *            panel; Esc leaves Settings for the capture bar.
 *   Panel:   arrows / WASD move to the nearest control in that direction;
 *            Left (A) with nothing further left returns to the sidebar;
 *            Enter presses the focused button (the browser's own behavior);
 *            Esc returns to the sidebar.
 *
 * Fields keep their own keys: in a text field WASD types and Left/Right move
 * the caret, leaving the field only from its first/last character. A number
 * field takes no letters and its value is typed, so it moves like a button.
 * A dropdown moves like a button too; Enter opens its list, where the arrows
 * and Enter pick an option as usual.
 *
 * Tab and the mouse keep working as before; this only adds to them.
 */

import { useCallback, useEffect, type KeyboardEvent, type RefObject } from "react";

import { directionForKey, isLetterKey } from "@/shared/lib";

import { pickInDirection } from "./spatialFocus";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** Inputs where letters type and Left/Right move the caret. */
const TEXT_INPUT_TYPES = new Set([
  "text",
  "password",
  "search",
  "email",
  "url",
  "tel",
]);

type FieldKind = "text" | "select" | null;

function fieldKind(element: HTMLElement): FieldKind {
  if (element instanceof HTMLSelectElement) return "select";
  if (element instanceof HTMLTextAreaElement) return "text";
  if (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type)) {
    return "text";
  }
  return null;
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function focusElement(element: HTMLElement) {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest" });
}

/** Whether Left/Right would leave the field: nothing selected, caret at that end. */
function caretAtEdge(
  field: HTMLInputElement | HTMLTextAreaElement,
  direction: "left" | "right" | "up" | "down",
): boolean {
  const { selectionStart, selectionEnd, value } = field;
  if (selectionStart === null || selectionStart !== selectionEnd) return selectionStart === null;
  return direction === "left" ? selectionStart === 0 : selectionStart === value.length;
}

/** Open a dropdown's list; the browser then handles arrows and Enter in it. */
function openPicker(select: HTMLSelectElement) {
  try {
    select.showPicker();
  } catch {
    // An engine without showPicker(): Alt+Down still opens the list.
  }
}

export function useSettingsKeyboard({
  navRef,
  panelRef,
  sectionIds,
  activeSectionId,
  onSelectSection,
  onExit,
}: {
  navRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  sectionIds: string[];
  activeSectionId: string;
  onSelectSection: (id: string) => void;
  onExit: () => void;
}) {
  const navButton = useCallback(
    (id: string) =>
      navRef.current?.querySelector<HTMLElement>(`[data-section-id="${id}"]`) ?? null,
    [navRef],
  );

  const focusSidebar = useCallback(() => {
    const button = navButton(activeSectionId);
    if (button) focusElement(button);
  }, [activeSectionId, navButton]);

  // Opening Settings puts the keyboard on the sidebar, so the first key works.
  useEffect(() => {
    focusSidebar();
    // Only on open: later section changes move focus themselves.
  }, []);

  // Safety net: if focus ever falls to the page itself (a control that was
  // focused re-rendered away), the next navigation key lands on the sidebar
  // instead of doing nothing.
  useEffect(() => {
    function onWindowKeyDown(event: globalThis.KeyboardEvent) {
      if (document.activeElement !== document.body) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (!directionForKey(event.key) && event.key !== "Enter" && event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      focusSidebar();
    }
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [focusSidebar]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement;
      const nav = navRef.current;
      const panel = panelRef.current;
      if (!nav || !panel) return;
      const inNav = nav.contains(target);

      if (event.key === "Escape") {
        event.preventDefault();
        if (inNav) onExit();
        else focusSidebar();
        return;
      }

      const direction = directionForKey(event.key);

      if (inNav) {
        if (event.key === "Enter" || direction === "right") {
          event.preventDefault();
          const first = focusables(panel)[0];
          if (first) focusElement(first);
          return;
        }
        if (direction === "up" || direction === "down") {
          event.preventDefault();
          const index = sectionIds.indexOf(activeSectionId);
          const nextId = sectionIds[index + (direction === "down" ? 1 : -1)];
          if (!nextId) return;
          onSelectSection(nextId);
          // The button exists already; only its styling changes on select.
          const button = navButton(nextId);
          if (button) focusElement(button);
          return;
        }
        if (direction === "left") event.preventDefault();
        return;
      }

      if (!panel.contains(target)) return;
      const kind = fieldKind(target);

      if (kind === "select" && event.key === "Enter") {
        event.preventDefault();
        openPicker(target as HTMLSelectElement);
        return;
      }
      if (!direction) return;

      const sideways = direction === "left" || direction === "right";
      if (kind === "text") {
        if (isLetterKey(event.key)) return;
        if (sideways && !caretAtEdge(target as HTMLInputElement, direction)) return;
      }

      event.preventDefault();
      const candidates = focusables(panel).filter((element) => element !== target);
      const index = pickInDirection(
        target.getBoundingClientRect(),
        candidates.map((element) => element.getBoundingClientRect()),
        direction,
      );
      if (index >= 0) focusElement(candidates[index]);
      else if (direction === "left") focusSidebar();
    },
    [activeSectionId, focusSidebar, navButton, navRef, onExit, onSelectSection, panelRef, sectionIds],
  );

  return { onKeyDown };
}
