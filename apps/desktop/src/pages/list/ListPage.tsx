/**
 * The reminders list mode.
 *
 * Owns its own data: fetches on mount and whenever `refreshKey` changes
 * (App.tsx bumps it after a capture save so an open list reflects the new
 * row immediately).
 *
 * Per-row lifecycle actions: Done, Snooze (presets), Edit (inline re-parse of
 * the raw text through the same parser as capture; the time only moves when
 * the time words change), Delete. After any mutation
 * it refetches and calls `onMutate` so App can re-sync the notification
 * scheduler (fire times may have changed).
 */

import { parseReminder } from "@linodea/parser";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  byScheduledAt,
  clearReminderFireRecord,
  deleteReminderNode,
  editKeepsTiming,
  isActionable,
  isCountdown,
  listReminderNodes,
  showCountdownTimer,
  updateReminderNode,
  updateReminderNodeStatus,
} from "@/entities/reminder";
import type { LanguageId } from "@/features/language";
import type { ReminderNode } from "@linodea/types";
import type { Strings } from "@/shared/i18n";
import { formatDateTime, isTauriRuntime } from "@/shared/lib";

type RowMode = "snooze" | "edit";
interface RowAction {
  id: string;
  mode: RowMode;
}

export function ListPage({
  language,
  onMutate,
  refreshKey,
  strings,
}: {
  /** Parser tie-break preference, mirrored from capture, used for inline edit. */
  language: LanguageId;
  /** Called after any successful mutation so App can re-sync the scheduler. */
  onMutate?: () => void;
  /** Bumping this triggers a refetch — used after a save in capture mode. */
  refreshKey: number;
  strings: Strings;
}) {
  const [reminders, setReminders] = useState<ReminderNode[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [busyId, setBusyId] = useState<string>();
  const [rowAction, setRowAction] = useState<RowAction | null>(null);
  const [editText, setEditText] = useState("");

  const refresh = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setIsLoading(true);
    try {
      const all = await listReminderNodes();
      // Missed reminders sort to the top (they need attention), then the rest
      // by scheduled time.
      setReminders(
        all
          .filter(isActionable)
          .sort((a, b) => {
            const aMissed = a.status === "missed" ? 0 : 1;
            const bMissed = b.status === "missed" ? 0 : 1;
            if (aMissed !== bMissed) return aMissed - bMissed;
            return byScheduledAt(a, b);
          }),
      );
    } catch {
      // Silent.
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  // Live parse of the edit text so Save can be blocked when there's no time.
  const editParsedAt = useMemo(
    () =>
      editText.trim()
        ? parseReminder(editText, { preferredLanguage: language }).draft.scheduledAt
        : undefined,
    [editText, language],
  );

  async function runMutation(id: string, mutate: () => Promise<unknown>) {
    if (!isTauriRuntime()) return;
    setBusyId(id);
    try {
      await mutate();
      setRowAction(null);
      await refresh();
      onMutate?.();
    } catch {
      // Silent.
    } finally {
      setBusyId(undefined);
    }
  }

  function handleMarkDone(reminder: ReminderNode) {
    const completedAt = new Date().toISOString();
    void runMutation(reminder.id, () =>
      updateReminderNodeStatus({
        id: reminder.id,
        status: "done",
        updatedAt: completedAt,
        completedAt,
      }),
    );
  }

  function handleSnooze(reminder: ReminderNode, snoozedUntil: string) {
    // Clear the fire dedupe so an already-fired reminder re-fires at the new
    // time. Fire-and-forget: it only needs to land before the new snoozedUntil.
    void clearReminderFireRecord(reminder.id);
    void runMutation(reminder.id, () =>
      updateReminderNodeStatus({
        id: reminder.id,
        status: "snoozed",
        updatedAt: new Date().toISOString(),
        snoozedUntil,
      }),
    );
  }

  function handleDelete(reminder: ReminderNode) {
    void runMutation(reminder.id, () => deleteReminderNode(reminder.id));
  }

  function handleSaveEdit(reminder: ReminderNode) {
    const now = new Date();
    const parsed = parseReminder(editText, { now, preferredLanguage: language });
    if (!parsed.draft.scheduledAt) return;
    const scheduledAt = parsed.draft.scheduledAt;

    // The time words are unchanged (a title fix, a tag), so the reminder keeps
    // its time, repeat, snooze and fire record — re-parsing "1 hour" would
    // otherwise move it to an hour from this save. A missed reminder is the
    // exception: re-saving it is how it gets a fresh time.
    if (
      reminder.status !== "missed" &&
      editKeepsTiming(reminder, editText, { now, preferredLanguage: language })
    ) {
      void runMutation(reminder.id, () =>
        updateReminderNode({
          id: reminder.id,
          title: parsed.draft.title,
          rawInput: parsed.rawInput,
          scheduledAt: reminder.scheduledAt,
          timezone: reminder.timezone,
          type: parsed.draft.type,
          tags: parsed.draft.tags,
          checklist: parsed.draft.checklist,
          recurrence: reminder.recurrence,
          updatedAt: new Date().toISOString(),
        }),
      );
      return;
    }

    void runMutation(reminder.id, async () => {
      await updateReminderNode({
        id: reminder.id,
        title: parsed.draft.title,
        rawInput: parsed.rawInput,
        scheduledAt,
        timezone: parsed.draft.timezone,
        type: parsed.draft.type,
        tags: parsed.draft.tags,
        checklist: parsed.draft.checklist,
        recurrence: parsed.draft.recurrence,
        updatedAt: new Date().toISOString(),
      });
      // Editing re-specifies the reminder, so revive it: a missed/snoozed one
      // returns to `pending` (the edit command deliberately doesn't touch
      // status), and clearing the fire record lets it fire fresh at the new time.
      await clearReminderFireRecord(reminder.id);
      if (reminder.status !== "pending") {
        await updateReminderNodeStatus({
          id: reminder.id,
          status: "pending",
          updatedAt: new Date().toISOString(),
        });
      }
      // A countdown that got a new time restarts its on-screen timer, which
      // would otherwise keep counting to the old one.
      const targetMs = Date.parse(scheduledAt);
      if (parsed.countdown && targetMs > Date.now()) {
        showCountdownTimer(parsed.draft.title, targetMs);
      }
    });
  }

  function beginEdit(reminder: ReminderNode) {
    setEditText(reminder.rawInput);
    setRowAction({ id: reminder.id, mode: "edit" });
  }

  const missedCount = reminders.filter((r) => r.status === "missed").length;
  // Captured once per render (the list re-fetches on focus / mode / backstop
  // sync, same cadence the `missed` tag relies on), used to tag past-due rows.
  const now = Date.now();

  return (
    <section className="mt-3 rounded-2xl border border-[var(--lin-border)] bg-[var(--lin-bg)] px-4 py-3 shadow-2xl backdrop-blur transition-colors">
      <header className="mb-2 flex items-center justify-between px-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--lin-text-dim)]">
          {strings.list.queued}
        </p>
        <p className="text-xs text-[var(--lin-text-mute)]">
          {missedCount > 0 ? (
            <>
              <span className="font-semibold text-[var(--lin-danger)]">
                {strings.list.missedCount(missedCount)}
              </span>
              {" · "}
            </>
          ) : null}
          {strings.list.pending(reminders.length - missedCount)}
        </p>
      </header>
      {isLoading && reminders.length === 0 ? (
        <p className="px-1 py-6 text-center text-sm text-[var(--lin-text-mute)]">
          {strings.list.loading}
        </p>
      ) : reminders.length === 0 ? (
        <p className="px-1 py-6 text-center text-sm text-[var(--lin-text-mute)]">
          {strings.list.empty}
        </p>
      ) : (
        <ul className="max-h-[280px] overflow-y-auto">
          {reminders.map((reminder, index) => {
            const isBusy = busyId === reminder.id;
            const active = rowAction?.id === reminder.id ? rowAction.mode : null;
            const rowBorder = index > 0 ? "border-t border-[var(--lin-border)]" : "";

            if (active === "edit") {
              return (
                <li className={`flex items-center gap-2 px-1 py-2 ${rowBorder}`} key={reminder.id}>
                  <input
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    autoFocus
                    className="min-w-0 flex-1 rounded-md border border-[var(--lin-border)] bg-[var(--lin-bg-hover)] px-2 py-1 text-sm text-[var(--lin-text)] outline-none"
                    onChange={(event) => setEditText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && editParsedAt) handleSaveEdit(reminder);
                      if (event.key === "Escape") setRowAction(null);
                    }}
                    placeholder={strings.list.editPlaceholder}
                    spellCheck={false}
                    value={editText}
                  />
                  <RowButton
                    disabled={isBusy || !editParsedAt}
                    label={strings.list.save}
                    onClick={() => handleSaveEdit(reminder)}
                  />
                  <RowButton
                    label={strings.list.cancel}
                    onClick={() => setRowAction(null)}
                  />
                </li>
              );
            }

            if (active === "snooze") {
              return (
                <li className={`flex items-center gap-2 px-1 py-2 ${rowBorder}`} key={reminder.id}>
                  <span className="min-w-0 flex-1 truncate text-xs text-[var(--lin-text-dim)]">
                    {strings.list.snooze}
                  </span>
                  <RowButton
                    disabled={isBusy}
                    label={strings.list.snooze10m}
                    onClick={() => handleSnooze(reminder, snoozePreset("10m"))}
                  />
                  <RowButton
                    disabled={isBusy}
                    label={strings.list.snooze1h}
                    onClick={() => handleSnooze(reminder, snoozePreset("1h"))}
                  />
                  <RowButton
                    disabled={isBusy}
                    label={strings.list.snoozeTomorrow}
                    onClick={() => handleSnooze(reminder, snoozePreset("tomorrow"))}
                  />
                  <RowButton
                    label={strings.list.cancel}
                    onClick={() => setRowAction(null)}
                  />
                </li>
              );
            }

            return (
              <li className={`flex items-center gap-2 px-1 py-2 ${rowBorder}`} key={reminder.id}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--lin-text)]">
                    {reminder.title}
                  </p>
                  <p className="flex items-center gap-1.5 truncate text-xs text-[var(--lin-text-dim)]">
                    {reminder.status === "missed" ? (
                      <StatusLabel color="var(--lin-danger)" text={strings.list.missed} />
                    ) : isOverdue(reminder, now) ? (
                      <StatusLabel color="var(--lin-warning)" text={strings.list.overdue} />
                    ) : isCountdown(reminder) ? (
                      <StatusLabel color="var(--lin-text)" text={strings.timer.caption} />
                    ) : null}
                    <span className="truncate">
                      {formatDateTime(reminder.snoozedUntil ?? reminder.scheduledAt)}
                    </span>
                  </p>
                  {reminder.recurrence ? (
                    <p className="truncate text-xs text-[var(--lin-text-mute)]">
                      ↻ {strings.recurrence.describe(reminder.recurrence)}
                    </p>
                  ) : null}
                </div>
                <RowButton
                  disabled={isBusy}
                  label={isBusy ? "..." : strings.list.done}
                  onClick={() => handleMarkDone(reminder)}
                />
                <RowButton
                  disabled={isBusy}
                  label={strings.list.snooze}
                  onClick={() => setRowAction({ id: reminder.id, mode: "snooze" })}
                />
                <RowButton
                  disabled={isBusy}
                  label={strings.list.edit}
                  onClick={() => beginEdit(reminder)}
                />
                <RowButton
                  danger
                  disabled={isBusy}
                  label={strings.list.delete}
                  onClick={() => handleDelete(reminder)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * A reminder past its (effective) fire time that's still awaiting the user —
 * an unacknowledged fire (acknowledge-to-complete leaves it `pending`, never
 * auto-`done`), or one about to fire. Distinct from `missed` (which is the
 * app-was-off case); tagged "Overdue" so a fire the user didn't catch stays
 * visible instead of blending in with upcoming reminders.
 */
function isOverdue(reminder: ReminderNode, now: number): boolean {
  if (reminder.status === "missed") return false;
  const due = new Date(reminder.snoozedUntil ?? reminder.scheduledAt).getTime();
  return Number.isFinite(due) && due < now;
}

/**
 * A state word leading the row's time: `Missed · 26 Sep, 08.00`. Missed and
 * Overdue win over Countdown — once a countdown is late, lateness is the news.
 */
function StatusLabel({ color, text }: { color: string; text: string }) {
  return (
    <>
      <span className="flex-none font-medium" style={{ color }}>
        {text}
      </span>
      <span aria-hidden className="flex-none">
        ·
      </span>
    </>
  );
}

function RowButton({
  danger,
  disabled,
  label,
  onClick,
}: {
  danger?: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  const tint = danger
    ? "text-[var(--lin-danger)] hover:bg-[var(--lin-danger-bg)]"
    : "text-[var(--lin-text)] hover:bg-[var(--lin-bg-hover)]";
  return (
    <button
      className={`h-7 shrink-0 rounded-md border border-[var(--lin-border)] px-2 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${tint}`}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {label}
    </button>
  );
}

/** Compute an ISO `snoozedUntil` for a preset, relative to now (local time). */
function snoozePreset(preset: "10m" | "1h" | "tomorrow"): string {
  const now = new Date();
  if (preset === "10m") return new Date(now.getTime() + 10 * 60_000).toISOString();
  if (preset === "1h") return new Date(now.getTime() + 60 * 60_000).toISOString();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return tomorrow.toISOString();
}
