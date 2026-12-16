import {
  normalizeTag,
  MAX_TAGS_PER_REMINDER,
  type IanaTimezone,
  type IsoDateTimeString,
  type ParserIssue,
  type ParsedReminderDraft,
  type Recurrence,
  type ReminderParseResult,
  type ReminderType,
} from "@linodea/types";
import {
  CHECKLIST_CONJUNCTIONS,
  CHECKLIST_CUES,
  DATE_WORDS,
  ID_TIME_MARKERS,
  NUMBER_WORDS,
  numberWordValue,
  TYPE_COOLDOWN_WORDS,
  TYPE_DEADLINE_WORDS,
  TYPE_FOLLOWUP_WORDS,
  TYPE_PREP_WORDS,
  wordsOf,
  type LangTag,
  type VocabularyEntry,
} from "./vocabularies.js";
import { findFuzzyTokenMatch, fuzzyMatch, tokenize } from "./fuzzy.js";

/**
 * Short-vocabulary fuzzy guard: cap edit distance at 1 regardless of word
 * length. The default threshold allows distance 2 on words >4 chars, which is
 * too permissive for short, false-match-prone vocabularies (time markers,
 * conjunctions) where real words sit within distance 2 of a keyword. Distance
 * 1 catches the common single-error typos (`pagy→pagi`, `dna→dan`) while
 * keeping precision high.
 */
const distanceOneOnly = () => 1;

/**
 * Minimum length for a vocabulary word to be eligible for FUZZY matching.
 *
 * Distance-1 on a 4-letter word is not typo tolerance, it is a collision — the
 * neighbourhood of a short word is full of *other real words*, not typos:
 *
 *   `lusa` ← `lupa`   "jangan lupa" (don't forget), the commonest phrase in an
 *                     Indonesian reminder, silently scheduled two days late
 *   `bawa` ← `baca`   "baca laporan" lost its whole title to a checklist
 *   `buka` ← `buku`   "beli buku" lost the book
 *   `open` ← `oven`   "check the oven" — one of the app's own placeholders
 *   `open` ← `pen`    "buy a pen"
 *
 * At 5+ letters a one-edit neighbour is far more likely to be a genuine typo
 * than a different word, so fuzzy stays on there (`besok`, `tomorrow`, `bring`,
 * `siapin`, `prepare`, `sebelum`, `deadline`). Short words still match exactly;
 * only the *guessing* is withdrawn.
 *
 * This applies to the scanners that sweep the whole input and consume text —
 * date words, checklist cues, type cues. The Indonesian time markers and the
 * checklist conjunctions keep their short-word fuzzy because they are already
 * positionally guarded (adjacent to `jam N`, and interior-only respectively),
 * which is the constraint short vocabularies actually need.
 */
const MIN_FUZZY_LENGTH = 5;

/** Vocabulary words long enough to risk a fuzzy match. See MIN_FUZZY_LENGTH. */
function fuzzyCandidates(vocab: readonly VocabularyEntry[]): string[] {
  return vocab
    .map((entry) => entry.word)
    .filter((word) => word.length >= MIN_FUZZY_LENGTH);
}

export type { LangTag, VocabularyEntry } from "./vocabularies.js";

/**
 * Optional language hint for the parser. When set to "en" or "id", an
 * otherwise-ambiguous fuzzy match (e.g., a typo that fits both an English
 * and an Indonesian vocabulary entry at the same edit distance) resolves
 * toward the preferred language if exactly one candidate matches. "auto"
 * (the default) preserves the historical behavior: ties stay ambiguous.
 *
 * Important: this is a TIE-BREAKER, not a mode switch. Linodea remains
 * bilingual-first — preferred-language inputs still parse fully regardless
 * of the user's preference (e.g., `tomorrow jam 8` works in either mode).
 */
export type PreferredLanguage = LangTag | "auto";

export interface ParseReminderOptions {
  now?: Date | string;
  timezone?: IanaTimezone;
  preferredLanguage?: PreferredLanguage;
}

/**
 * Resolve a fuzzy-ambiguous result toward a preferred language. Returns the
 * single matching vocabulary entry if exactly one candidate has the
 * preferred language tag, otherwise null (leave the ambiguity surfaced).
 */
export function resolveByLanguage<T extends VocabularyEntry>(
  candidates: readonly string[],
  vocabulary: readonly T[],
  preferredLanguage: PreferredLanguage | undefined,
): T | null {
  if (!preferredLanguage || preferredLanguage === "auto") return null;
  const matching = candidates
    .map((word) => vocabulary.find((entry) => entry.word === word))
    .filter(
      (entry): entry is T =>
        entry !== undefined && entry.lang === preferredLanguage,
    );
  return matching.length === 1 ? matching[0] : null;
}

interface TextSegment {
  start: number;
  end: number;
}

interface DateTimeParse {
  scheduledAt?: IsoDateTimeString;
  segments: TextSegment[];
  issues: ParserIssue[];
  hasScheduledAt: boolean;
  hasDate: boolean;
  hasTime: boolean;
  recurrence?: Recurrence;
}

interface ChecklistParse {
  titleSource: string;
  checklist: string[];
}

interface TimeParts {
  hour: number;
  minute: number;
}

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function normalizeReminderInput(input: string): string {
  return input.trim().replace(/\s+/g, " ");
}

/**
 * Bare name of the exact-second timing command, without the leading slash.
 * Single source of truth shared with the desktop app's slash-command registry
 * (`features/slash-commands`) so the parser and UI can't drift on the name.
 */
export const COUNTDOWN_COMMAND_NAME = "countdown";

/**
 * Opt-in exact-second timing keyword. By default relative reminders snap to the
 * minute (:00); `/countdown` keeps the exact instant (typed at :47 → fires at
 * :47). Detected case-insensitively as a standalone token and stripped from the
 * text so it never lands in the title or checklist.
 */
const COUNTDOWN_PATTERN = new RegExp(
  `(?:^|\\s)\\/${COUNTDOWN_COMMAND_NAME}(?=\\s|$)`,
  "i",
);

/**
 * Whether `input` uses the `/countdown` command. Exported for callers that only
 * have a stored raw input — the desktop labels countdown reminders from it.
 */
export function hasCountdownCommand(input: string): boolean {
  return COUNTDOWN_PATTERN.test(input);
}

function roundToMinute(ms: number): number {
  return Math.round(ms / 60_000) * 60_000;
}

export function parseReminder(
  rawInput: string,
  options: ParseReminderOptions = {},
): ReminderParseResult {
  return parseReminderWithNow(rawInput, {
    now: options.now ?? new Date(),
    timezone: options.timezone ?? getLocalTimezone(),
    preferredLanguage: options.preferredLanguage ?? "auto",
  });
}

export function parseReminderWithNow(
  rawInput: string,
  options: Required<ParseReminderOptions>,
): ReminderParseResult {
  const rawNormalized = normalizeReminderInput(rawInput);
  // Pull the `/countdown` keyword out before any other parsing so it can't
  // pollute the title; remember it to skip minute-snapping below.
  const countdown = hasCountdownCommand(rawNormalized);
  const normalizedInput = countdown
    ? normalizeReminderInput(rawNormalized.replace(COUNTDOWN_PATTERN, " "))
    : rawNormalized;
  const now = coerceDate(options.now);
  const parsedAt = now.toISOString();
  const dateTime = parseDateTime(
    normalizedInput,
    now,
    options.timezone,
    options.preferredLanguage,
    countdown,
  );
  const typeFinding = detectReminderType(normalizedInput, options.preferredLanguage);
  const tagFinding = extractTags(normalizedInput);
  const typeSegments = findTypeSegments(normalizedInput);
  const textWithoutMeta = removeSegments(normalizedInput, [
    ...dateTime.segments,
    ...typeSegments,
    ...tagFinding.segments,
  ]);
  const checklistParse = extractChecklist(textWithoutMeta, options.preferredLanguage);
  const title = cleanTitle(checklistParse.titleSource);

  const issues: ParserIssue[] = [...dateTime.issues];
  if (typeFinding.issue) issues.push(typeFinding.issue);
  issues.push(...checklistParse.issues);

  // Autocorrects shouldn't tank confidence as hard as real parse failures.
  // Count them separately at 0.5x weight in the confidence score.
  const autocorrectCount = issues.filter((i) => i.code === "autocorrect").length;
  const hardIssueCount = issues.length - autocorrectCount;

  const confidence = scoreConfidence({
    hasTitle: title.length > 0,
    hasScheduledAt: dateTime.hasScheduledAt,
    hasChecklist: checklistParse.checklist.length > 0,
    issueCount: hardIssueCount + autocorrectCount * 0.5,
  });

  if (confidence < 0.65) {
    issues.push({
      code: "low_confidence",
      message: "Parser confidence is low; ask the user to confirm the reminder.",
    });
  }

  const draft: ParsedReminderDraft = {
    title: title || "Reminder",
    scheduledAt: dateTime.scheduledAt,
    timezone: options.timezone,
    type: typeFinding.type,
    tags: tagFinding.tags,
    checklist: checklistParse.checklist,
    confidence,
    recurrence: dateTime.recurrence,
  };

  return {
    rawInput,
    normalizedInput,
    parsedAt,
    draft,
    issues,
    countdown,
    recurrence: dateTime.recurrence,
  };
}

/** Direction a linked reminder sits relative to its anchor in time. */
export type LinkDirection = "before" | "after";

export interface ParseAnchorLinkOptions {
  /** ISO instant of the anchor reminder this one links to. */
  anchor: IsoDateTimeString;
  timezone?: IanaTimezone;
  /** Direction to assume when the text says neither before nor after. */
  defaultDirection?: LinkDirection;
}

export interface AnchorLinkResult {
  title: string;
  scheduledAt: IsoDateTimeString;
  /** Resolved direction (explicit word, else comparison, else the default). */
  direction: LinkDirection;
  /** Derived role: before → prep, after → followup. Position is the source of
   *  truth; the chain view shows it by placement, not a stored tag. */
  role: "prep" | "followup";
  /** How the time was expressed: a relative offset vs an absolute clock time. */
  kind: "offset" | "absolute";
  /** Present for `kind: "offset"`. Signed is implied by `direction`. */
  offsetMs?: number;
  issues: ParserIssue[];
}

const LINK_BEFORE_WORDS = /\b(before|sebelum)\b/i;
const LINK_AFTER_WORDS = /\b(after|setelah|sesudah)\b/i;

/**
 * Parse the message of a `/link`-ed reminder, resolving its time **relative to
 * the anchor** rather than to now.
 *
 * - `30m before` / `1 jam after` → anchor ∓ offset (sign from the direction
 *   word, else `defaultDirection`).
 * - an absolute clock time (`jam 9`, `8am`, `19:00`) → that time on the
 *   anchor's local date; the direction is then derived by comparison.
 *
 * The parser stays anchor-agnostic everywhere else; this is the single entry the
 * capture layer calls once an anchor has been picked. Role is derived from the
 * final direction so it can never contradict the scheduled time.
 */
export function parseAnchorLink(
  rawInput: string,
  options: ParseAnchorLinkOptions,
): AnchorLinkResult {
  const timezone = options.timezone ?? getLocalTimezone();
  const normalized = normalizeReminderInput(rawInput);
  const anchorDate = coerceDate(options.anchor);
  const anchorParts = getLocalParts(anchorDate, timezone);

  let direction: LinkDirection = options.defaultDirection ?? "before";
  if (LINK_AFTER_WORDS.test(normalized)) direction = "after";
  else if (LINK_BEFORE_WORDS.test(normalized)) direction = "before";

  const issues: ParserIssue[] = [];
  const segments: TextSegment[] = [];

  let scheduledAt: IsoDateTimeString;
  let kind: "offset" | "absolute";
  let offsetMs: number | undefined;

  const time = findClockTime(normalized);
  if (time) {
    kind = "absolute";
    scheduledAt = localDateTimeToUtcIso(
      {
        year: anchorParts.year,
        month: anchorParts.month,
        day: anchorParts.day,
        hour: time.parts.hour,
        minute: time.parts.minute,
        second: 0,
      },
      timezone,
    );
    segments.push(time.segment);
    if (time.issue) issues.push(time.issue);
    // An explicit clock time wins over a direction word — derive direction from
    // where it actually lands.
    direction =
      coerceDate(scheduledAt).getTime() < anchorDate.getTime() ? "before" : "after";
  } else {
    const relative = findRelativeTime(normalized);
    if (relative) {
      kind = "offset";
      offsetMs = relative.ms;
      const sign = direction === "before" ? -1 : 1;
      scheduledAt = new Date(anchorDate.getTime() + sign * relative.ms).toISOString();
      segments.push(relative.segment);
    } else {
      // No time at all — sit it at the anchor's instant and flag it, rather than
      // refusing to link.
      kind = "offset";
      offsetMs = 0;
      scheduledAt = anchorDate.toISOString();
      issues.push({
        code: "missing_time",
        message: "No offset or time found; linked at the anchor's time.",
      });
    }
  }

  const titleSource = removeSegments(normalized, segments)
    .replace(LINK_BEFORE_WORDS, " ")
    .replace(LINK_AFTER_WORDS, " ");
  const title = cleanTitle(titleSource) || "Reminder";

  return {
    title,
    scheduledAt,
    direction,
    role: direction === "before" ? "prep" : "followup",
    kind,
    offsetMs,
    issues,
  };
}

function parseDateTime(
  input: string,
  now: Date,
  timezone: IanaTimezone,
  preferredLanguage: PreferredLanguage,
  countdown: boolean,
): DateTimeParse {
  // The clock time is resolved first because the calendar-date matcher needs to
  // know which digits are already spoken for — see `findCalendarDate`.
  const time = findClockTime(input);

  // Recurrence is checked before relative time: `every 2 days` would otherwise
  // be claimed by the bare-relative matcher (`2 days`) as a one-off. Recurrence
  // always needs an explicit cadence keyword, so one-off `in 2 days` is safe.
  const recurrenceFinding = findRecurrence(input);
  if (recurrenceFinding) {
    const timeIssues: ParserIssue[] = time?.issue ? [time.issue] : [];
    const segments = [
      ...recurrenceFinding.segments,
      ...(time ? [time.segment] : []),
    ];

    // A recurring reminder needs a clock-time anchor; without one we can't
    // schedule it (same rule as a date with no time).
    if (!time) {
      return {
        segments,
        issues: [
          ...timeIssues,
          {
            code: "missing_time",
            message: "A repeat was found, but no clock time was found.",
          },
        ],
        hasScheduledAt: false,
        hasDate: false,
        hasTime: false,
        recurrence: recurrenceFinding.recurrence,
      };
    }

    return {
      scheduledAt: firstRecurrenceOccurrence(
        now,
        timezone,
        recurrenceFinding.recurrence,
        time.parts,
      ),
      segments,
      issues: timeIssues,
      hasScheduledAt: true,
      hasDate: true,
      hasTime: true,
      recurrence: recurrenceFinding.recurrence,
    };
  }

  const earlyCalendarDate = findCalendarDate(input, time?.segment)?.match;
  const relative = earlyCalendarDate ? undefined : findRelativeTime(input);
  if (relative) {
    const clock = relative.days !== undefined ? time : undefined;
    if (clock && relative.days !== undefined) {
      const baseDate = addDaysInTimezone(now, timezone, relative.days);
      return {
        scheduledAt: localDateTimeToUtcIso(
          {
            year: baseDate.year,
            month: baseDate.month,
            day: baseDate.day,
            hour: clock.parts.hour,
            minute: clock.parts.minute,
            second: 0,
          },
          timezone,
        ),
        segments: [relative.segment, clock.segment],
        issues: clock.issue ? [clock.issue] : [],
        hasScheduledAt: true,
        hasDate: true,
        hasTime: true,
      };
    }

    // Default: snap to the nearest minute (:00) so firing is clean and
    // predictable. `/countdown` keeps the exact instant for precise timers, and
    // sub-minute durations always keep it too (snapping 30s to :00 is nonsense).
    const target = now.getTime() + relative.ms;
    const keepExact = countdown || relative.ms < 60_000;
    const scheduledMs = keepExact ? target : roundToMinute(target);
    return {
      scheduledAt: new Date(scheduledMs).toISOString(),
      segments: [relative.segment],
      issues: [],
      hasScheduledAt: true,
      hasDate: true,
      hasTime: true,
    };
  }

  const dateFinding = findDateOffset(input, preferredLanguage);
  const dateMatch = dateFinding?.match;
  const dateIssues: ParserIssue[] = dateFinding?.issue ? [dateFinding.issue] : [];
  const calendarDate = earlyCalendarDate;
  const timeIssues: ParserIssue[] = time?.issue ? [time.issue] : [];
  const segments = [
    ...(dateMatch ? [dateMatch.segment] : []),
    ...(calendarDate ? [calendarDate.segment] : []),
    ...(time ? [time.segment] : []),
  ];

  if (dateMatch && time) {
    const baseDate = addDaysInTimezone(now, timezone, dateMatch.dayOffset);
    return {
      scheduledAt: localDateTimeToUtcIso(
        {
          year: baseDate.year,
          month: baseDate.month,
          day: baseDate.day,
          hour: time.parts.hour,
          minute: time.parts.minute,
          second: 0,
        },
        timezone,
      ),
      segments,
      issues: [...dateIssues, ...timeIssues],
      hasScheduledAt: true,
      hasDate: true,
      hasTime: true,
    };
  }

  if (calendarDate && time) {
    const baseDate = resolveCalendarDate(calendarDate, now, timezone, time.parts);
    return {
      scheduledAt: localDateTimeToUtcIso(
        {
          year: baseDate.year,
          month: baseDate.month,
          day: baseDate.day,
          hour: time.parts.hour,
          minute: time.parts.minute,
          second: 0,
        },
        timezone,
      ),
      segments,
      issues: timeIssues,
      hasScheduledAt: true,
      hasDate: true,
      hasTime: true,
    };
  }

  if (time) {
    const scheduledAt = nextTimeOccurrence(now, timezone, time.parts);
    return {
      scheduledAt,
      segments,
      issues: [
        ...dateIssues,
        ...timeIssues,
        {
          code: "ambiguous_date",
          message: "No date was found; scheduled the next matching clock time.",
        },
      ],
      hasScheduledAt: true,
      hasDate: false,
      hasTime: true,
    };
  }

  if (dateMatch) {
    return {
      segments,
      issues: [
        ...dateIssues,
        {
          code: "missing_time",
          message: "A date was found, but no clock time was found.",
        },
      ],
      hasScheduledAt: false,
      hasDate: true,
      hasTime: false,
    };
  }

  if (calendarDate) {
    return {
      segments,
      issues: [
        {
          code: "missing_time",
          message: "A calendar date was found, but no clock time was found.",
        },
      ],
      hasScheduledAt: false,
      hasDate: true,
      hasTime: false,
    };
  }

  return {
    segments,
    issues: [
      ...dateIssues,
      {
        code: "missing_time",
        message: "No reminder time was found.",
      },
    ],
    hasScheduledAt: false,
    hasDate: false,
    hasTime: false,
  };
}

/**
 * Relative-duration units (EN + ID), longest spelling first so the alternation
 * prefers `minutes` over a bare `m`, etc. The trailing `\b` in the pattern is
 * the false-positive guard: `run 5 miles` / `buy 2 apples` don't match because
 * the unit token isn't followed by a word boundary.
 */
const RELATIVE_UNITS =
  "seconds|second|secs|sec|detik|dtk|s|minutes|minute|mins|min|menit|m|hours|hour|hrs|hr|jam|h|days|day|hari|d";

/**
 * Regex alternation of every spelled-out number word, longest spelling first so
 * `dua belas` (12) wins over a bare `dua` (2) and `seventeen` over `seven`.
 * Used in the amount slots alongside `\d{1,3}` (see `AMOUNT`). The words are
 * plain letters/spaces — no regex metacharacters to escape.
 */
const NUMBER_WORD_ALTERNATION = NUMBER_WORDS.map((entry) => entry.word)
  .sort((a, b) => b.length - a.length)
  .join("|");

/** A number slot: bare digits or a spelled-out number word. */
const AMOUNT = `\\d{1,3}|${NUMBER_WORD_ALTERNATION}`;

/**
 * Resolve a captured amount token (digits or a spelled number word) to an
 * integer. Returns NaN for anything unrecognized so callers can guard.
 */
function amountToNumber(token: string): number {
  if (/^\d+$/.test(token)) return Number(token);
  return numberWordValue(token) ?? Number.NaN;
}

/**
 * The Indonesian `se-` prefix fused onto a unit means "one of" it: `sejam` = 1
 * hour, `sehari` = 1 day, `semenit`/`sedetik` = 1 minute/second. Only the units
 * the relative matcher supports are listed (weeks/months aren't relative units).
 * Distinct words that merely start with `se` — `sepuluh` (10), `sebelas` (11),
 * `sembilan` (9) — don't match because the unit list is enumerated explicitly.
 */
const SE_PREFIX_UNITS = "detik|menit|jam|hari";

/**
 * Match a relative duration. The `in` prefix (EN) and `lagi` suffix (ID) are
 * both optional, so `in 2 minutes`, `2 minutes lagi`, `5m`, `30 detik`, and
 * `in 3 days` all parse. Spelled numbers work too (`in three days`,
 * `tiga hari lagi`), plus the ID `se-` idiom (`sejam lagi`) and English
 * `in a/an <unit>` (`in a minute`, `in an hour`). Returns the duration in
 * milliseconds so sub-minute values (seconds) survive. When several forms could
 * match, the earliest in the text wins (deterministic, matches reading order).
 */
function findRelativeTime(input: string):
  | { ms: number; days?: number; segment: TextSegment }
  | undefined {
  const candidates: Array<{ ms: number; days?: number; segment: TextSegment }> = [];

  // Primary: digits or a spelled number word, then a unit — or several of
  // them (`1h30m`, `2 jam 30 menit`).
  const main = findDuration(input);
  if (main) candidates.push(main);

  // ID `se-` fused prefix: `sejam lagi`, `in sehari` → amount 1.
  const se = new RegExp(
    `\\b(?:in\\s+)?se(${SE_PREFIX_UNITS})\\b(?:\\s+lagi)?`,
    "i",
  ).exec(input);
  if (se?.index !== undefined) {
    candidates.push({
      ms: relativeUnitToMs(1, se[1]),
      days: isDayUnit(se[1]) ? 1 : undefined,
      segment: { start: se.index, end: se.index + se[0].length },
    });
  }

  // English `a`/`an` → 1, but only behind an explicit `in` (bare `a day` is far
  // too common in titles to treat as a duration).
  const article = new RegExp(`\\bin\\s+an?\\s+(${RELATIVE_UNITS})\\b`, "i").exec(
    input,
  );
  if (article?.index !== undefined) {
    candidates.push({
      ms: relativeUnitToMs(1, article[1]),
      days: isDayUnit(article[1]) ? 1 : undefined,
      segment: { start: article.index, end: article.index + article[0].length },
    });
  }

  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => a.segment.start - b.segment.start);
  return candidates[0];
}

/**
 * A duration's amount: a number word, or digits with an optional decimal part
 * written either way (`1.5 jam`, `1,5 jam`). Without the decimal, `1.5 jam
 * lagi` read as `5 jam` and was scheduled five hours out.
 */
const DURATION_AMOUNT = `\\d{1,3}(?:[.,]\\d{1,2})?|${NUMBER_WORD_ALTERNATION}`;

function durationAmountToNumber(token: string): number {
  if (/^\d+(?:[.,]\d+)?$/.test(token)) return Number(token.replace(",", "."));
  return amountToNumber(token);
}

/**
 * One `<amount><unit>` piece of a duration. A letter right after the unit
 * means it was the start of a word (`5 miles`, `2 apples`), not a unit; a
 * digit is allowed because the next piece can follow with no space (`1h30m`).
 */
const DURATION_PART = `(${DURATION_AMOUNT})\\s*(${RELATIVE_UNITS})(?![\\p{L}_])`;
const DURATION_START = new RegExp(`\\b(?:in\\s+)?${DURATION_PART}`, "giu");
/** A further piece: `30m`, ` 30 menit`, `, 30 minutes`, ` and 30 minutes`, ` dan 30 menit`. */
const DURATION_NEXT = new RegExp(`\\s*(?:,\\s*|(?:and|dan)\\s+)?${DURATION_PART}`, "iuy");
const DURATION_LAGI = /\s+lagi\b/iy;
/** What may not touch the end of a duration (`5m2`). */
const GLUED_ON = /[\p{L}\p{N}_]/u;

/**
 * Find the first duration and add up its pieces: `1h30m`, `1h 30m`,
 * `1 hour 30 minutes`, `2 hours and 30 minutes`, `1 jam 30 menit`, `2 jam dan
 * 30 menit`. Reading only the first piece scheduled `in 1h 30m` an hour out
 * and left "30m" in the title, and `1h30m` matched nothing at all.
 *
 * Each further piece must use a smaller unit than the one before (hours, then
 * minutes, then seconds), the way people write durations; anything else ends
 * the duration and stays in the title.
 */
function findDuration(
  input: string,
): { ms: number; days?: number; segment: TextSegment } | undefined {
  for (const first of input.matchAll(DURATION_START)) {
    const amount = durationAmountToNumber(first[1]);
    if (Number.isNaN(amount)) continue;

    let ms = relativeUnitToMs(amount, first[2]);
    let unitMs = relativeUnitToMs(1, first[2]);
    let pieces = 1;
    let end = first.index + first[0].length;

    for (;;) {
      DURATION_NEXT.lastIndex = end;
      const next = DURATION_NEXT.exec(input);
      if (!next) break;
      const nextAmount = durationAmountToNumber(next[1]);
      const nextUnitMs = relativeUnitToMs(1, next[2]);
      if (Number.isNaN(nextAmount) || nextUnitMs >= unitMs) break;
      ms += relativeUnitToMs(nextAmount, next[2]);
      unitMs = nextUnitMs;
      pieces += 1;
      end = DURATION_NEXT.lastIndex;
    }

    if (GLUED_ON.test(input.charAt(end))) continue;

    DURATION_LAGI.lastIndex = end;
    if (DURATION_LAGI.exec(input)) end = DURATION_LAGI.lastIndex;

    return {
      ms,
      // Whole days alone can take a clock time (`in 2 days at 9am`); a
      // duration with hours, minutes or half a day in it is an exact instant.
      days:
        pieces === 1 && isDayUnit(first[2]) && Number.isInteger(amount)
          ? amount
          : undefined,
      segment: { start: first.index, end },
    };
  }
  return undefined;
}

function isDayUnit(unit: string): boolean {
  return ["d", "day", "days", "hari"].includes(unit.toLowerCase());
}

/** Weekday name → index (0 = Sunday). EN full + 3-letter; ID full. */
const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0, sun: 0, minggu: 0,
  monday: 1, mon: 1, senin: 1,
  tuesday: 2, tue: 2, tues: 2, selasa: 2,
  wednesday: 3, wed: 3, rabu: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, kamis: 4,
  friday: 5, fri: 5, jumat: 5, "jum'at": 5,
  saturday: 6, sat: 6, sabtu: 6,
};

const UNIT_TO_FREQ: Record<string, Recurrence["freq"]> = {
  day: "daily", days: "daily", hari: "daily",
  week: "weekly", weeks: "weekly", minggu: "weekly",
  month: "monthly", months: "monthly", bulan: "monthly",
};

/**
 * Detect a recurrence rule (cadence + optional repeat count). Requires an
 * explicit cadence keyword (`every`/`each`/`daily`/`weekly`/`monthly` or
 * `tiap`/`setiap`), so one-off relative phrases (`in 2 days`) are never caught.
 * Returns the rule plus the text segments to strip from the title.
 */
function findRecurrence(
  input: string,
): { recurrence: Recurrence; segments: TextSegment[] } | undefined {
  const base = matchCadence(input);
  if (!base) return undefined;

  const segments = [base.segment];
  const count = findCount(input);
  if (count) {
    segments.push(count.segment);
  }

  return {
    recurrence: { ...base.recurrence, ...(count ? { count: count.value } : {}) },
    segments,
  };
}

/** Match just the cadence (frequency + interval + optional weekday). */
function matchCadence(
  input: string,
): { recurrence: Recurrence; segment: TextSegment } | undefined {
  const make = (
    match: RegExpExecArray,
    recurrence: Recurrence,
  ): { recurrence: Recurrence; segment: TextSegment } => ({
    recurrence,
    segment: { start: match.index, end: match.index + match[0].length },
  });

  // Interval forms first (they carry a number): "every 2 weeks", "tiap 3 hari",
  // "every two weeks", "tiap dua minggu".
  const interval = new RegExp(
    `\\b(?:every|each|tiap|setiap)\\s+(${AMOUNT})\\s+(days?|weeks?|months?|hari|minggu|bulan)\\b`,
    "i",
  ).exec(input);
  if (interval?.index !== undefined) {
    const value = amountToNumber(interval[1]);
    if (!Number.isNaN(value)) {
      return make(interval, {
        freq: UNIT_TO_FREQ[interval[2].toLowerCase()],
        interval: Math.max(1, value),
      });
    }
  }

  // "every other week/day/month" → interval 2.
  const other = /\b(?:every|each)\s+other\s+(day|week|month)\b/i.exec(input);
  if (other?.index !== undefined) {
    return make(other, { freq: UNIT_TO_FREQ[other[1].toLowerCase()], interval: 2 });
  }

  // Weekday-specific: "every monday", "tiap hari senin", "setiap minggu" stays
  // weekly (handled below) — only `hari <day>` or a non-"minggu" day name here.
  const weekday =
    /\b(?:every|each)\s+([a-z]+)\b/i.exec(input) ??
    /\b(?:tiap|setiap)\s+hari\s+([a-z']+)\b/i.exec(input) ??
    /\b(?:tiap|setiap)\s+(senin|selasa|rabu|kamis|jumat|sabtu)\b/i.exec(input);
  if (weekday?.index !== undefined) {
    const day = WEEKDAY_INDEX[weekday[1].toLowerCase()];
    if (day !== undefined) {
      return make(weekday, { freq: "weekly", interval: 1, weekday: day });
    }
  }

  // Plain frequency words.
  const daily = /\b(?:every\s+day|each\s+day|daily|(?:tiap|setiap)\s+hari)\b/i.exec(input);
  if (daily?.index !== undefined) {
    return make(daily, { freq: "daily", interval: 1 });
  }

  const weekly = /\b(?:every\s+week|weekly|(?:tiap|setiap)\s+minggu)\b/i.exec(input);
  if (weekly?.index !== undefined) {
    return make(weekly, { freq: "weekly", interval: 1 });
  }

  const monthly = /\b(?:every\s+month|monthly|(?:tiap|setiap)\s+bulan)\b/i.exec(input);
  if (monthly?.index !== undefined) {
    return make(monthly, { freq: "monthly", interval: 1 });
  }

  return undefined;
}

/**
 * Match a repeat count: `×5`, `x5`, `5 times`, `5 kali`, `sebanyak 5 kali`, and
 * the spelled forms `three times` / `sebanyak tiga kali`. The `×`/`x` glyph
 * forms stay digit-only (nobody writes `×three`).
 */
function findCount(input: string): { value: number; segment: TextSegment } | undefined {
  const patterns = [
    new RegExp(`\\bsebanyak\\s+(${AMOUNT})\\s+kali\\b`, "i"),
    new RegExp(`\\b(${AMOUNT})\\s*(?:times|kali)\\b`, "i"),
    /(?:^|\s)[×x]\s*(\d{1,3})\b/i,
    /\b(\d{1,3})\s*[×x]\b/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(input);
    if (match?.index !== undefined) {
      const value = amountToNumber(match[1]);
      if (value >= 1) {
        return {
          value,
          segment: { start: match.index, end: match.index + match[0].length },
        };
      }
    }
  }
  return undefined;
}

/**
 * Result shape for the fuzzy-aware finders: optional `match` for the schedulable
 * data, optional `issue` for autocorrect/ambiguous notes. `undefined` overall
 * means nothing was found at all (clean miss, no signal).
 */
interface DateOffsetFinding {
  match?: { dayOffset: number; segment: TextSegment };
  issue?: ParserIssue;
}

interface CalendarDateMatch {
  day: number;
  month?: number;
  year?: number;
  segment: TextSegment;
}

interface CalendarDateFinding {
  match: CalendarDateMatch;
}

function findDateOffset(
  input: string,
  preferredLanguage: PreferredLanguage,
): DateOffsetFinding | undefined {
  // Exact match first — keeps behavior identical for clean input.
  const patterns: Array<{ pattern: RegExp; dayOffset: number }> = [
    { pattern: /\b(today|hari ini)\b/i, dayOffset: 0 },
    { pattern: /\b(tomorrow|besok)\b/i, dayOffset: 1 },
    { pattern: /\blusa\b/i, dayOffset: 2 },
  ];

  for (const { pattern, dayOffset } of patterns) {
    const match = pattern.exec(input);
    if (!match || match.index === undefined) {
      continue;
    }

    return {
      match: {
        dayOffset,
        segment: { start: match.index, end: match.index + match[0].length },
      },
    };
  }

  // Fuzzy fallback — catches typos like `besko`, `tomrorow`, `hri ini`.
  const fuzzy = findFuzzyTokenMatch(input, fuzzyCandidates(DATE_WORDS));
  if (!fuzzy) return undefined;

  if ("ambiguous" in fuzzy) {
    // Try language bias before surfacing ambiguity.
    const biased = resolveByLanguage(
      fuzzy.ambiguous.candidates,
      DATE_WORDS,
      preferredLanguage,
    );
    if (biased) {
      return {
        match: {
          dayOffset: biased.dayOffset,
          segment: { start: fuzzy.start, end: fuzzy.end },
        },
        issue: makeAutocorrectIssue(
          fuzzy.original,
          biased.word,
          fuzzy.ambiguous.distance,
          "date word",
        ),
      };
    }
    // Surface the ambiguity but don't pick a winner. The token stays in the
    // input (no segment removal) and no scheduling happens off it.
    return {
      issue: makeAmbiguousIssue(fuzzy.original, fuzzy.ambiguous.candidates, "date word"),
    };
  }

  const entry = DATE_WORDS.find((e) => e.word === fuzzy.result.matched);
  if (!entry) return undefined;

  return {
    match: {
      dayOffset: entry.dayOffset,
      segment: { start: fuzzy.start, end: fuzzy.end },
    },
    issue: makeAutocorrectIssue(
      fuzzy.original,
      fuzzy.result.matched,
      fuzzy.result.distance,
      "date word",
    ),
  };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1, january: 1, januari: 1,
  feb: 2, february: 2, februari: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, agustus: 8, agu: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, oktober: 10, okt: 10,
  nov: 11, november: 11,
  dec: 12, december: 12, desember: 12, des: 12,
};

const MONTH_ALTERNATION = Object.keys(MONTH_INDEX)
  .sort((a, b) => b.length - a.length)
  .join("|");

/** True when two text segments share at least one character position. */
function segmentsOverlap(a: TextSegment, b: TextSegment | undefined): boolean {
  return b !== undefined && a.start < b.end && b.start < a.end;
}

/**
 * Find a calendar date. All three shapes are matched and the best candidate
 * chosen, rather than first-pattern-wins, because adjacent numbers made the old
 * order silently pick the wrong date: `30 August 13:00` read as **August 13**,
 * since month+day was tried first and `13` — the hour of a 24-hour clock —
 * satisfied its day slot (the `\b` after the day is happy with a following `:`).
 * A wrong date that still schedules is the worst failure mode here, so two rules
 * now resolve it:
 *
 *  - drop any candidate overlapping the clock time — a digit that belongs to the
 *    clock is not a calendar day;
 *  - of what survives, the earliest in the text wins (longest on a tie), the same
 *    reading-order rule `findRelativeTime` uses.
 *
 * `am`/`pm` times never needed this (`July 10AM` already failed the day slot's
 * word boundary); `HH:MM` and `jam N` are what the overlap rule covers.
 */
function findCalendarDate(
  input: string,
  clockSegment?: TextSegment,
): CalendarDateFinding | undefined {
  const candidates: CalendarDateMatch[] = [];

  const add = (
    match: RegExpExecArray,
    day: number,
    month: number | undefined,
    year: number | undefined,
  ): void => {
    if (!isValidCalendarDate(day, month, year)) return;
    const segment = { start: match.index, end: match.index + match[0].length };
    if (segmentsOverlap(segment, clockSegment)) return;
    candidates.push({ day, month, year, segment });
  };

  const monthDay = new RegExp(
    `\\b(?:on\\s+)?(${MONTH_ALTERNATION})\\.?\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`,
    "i",
  ).exec(input);
  if (monthDay?.index !== undefined) {
    add(
      monthDay,
      Number(monthDay[2]),
      MONTH_INDEX[monthDay[1].toLowerCase()],
      monthDay[3] ? Number(monthDay[3]) : undefined,
    );
  }

  const dayMonth = new RegExp(
    `\\b(?:on\\s+|pada\\s+)?(\\d{1,2})\\s+(${MONTH_ALTERNATION})\\.?(?:\\s+(\\d{4}))?\\b`,
    "i",
  ).exec(input);
  if (dayMonth?.index !== undefined) {
    add(
      dayMonth,
      Number(dayMonth[1]),
      MONTH_INDEX[dayMonth[2].toLowerCase()],
      dayMonth[3] ? Number(dayMonth[3]) : undefined,
    );
  }

  const tanggal = new RegExp(
    `\\b(?:pada\\s+)?(?:tanggal|tgl)\\s+(\\d{1,2})(?:\\s+(${MONTH_ALTERNATION})\\.?)?(?:\\s+(\\d{4}))?\\b`,
    "i",
  ).exec(input);
  if (tanggal?.index !== undefined) {
    add(
      tanggal,
      Number(tanggal[1]),
      tanggal[2] ? MONTH_INDEX[tanggal[2].toLowerCase()] : undefined,
      tanggal[3] ? Number(tanggal[3]) : undefined,
    );
  }

  if (candidates.length === 0) return undefined;

  candidates.sort(
    (a, b) =>
      a.segment.start - b.segment.start ||
      b.segment.end - b.segment.start - (a.segment.end - a.segment.start),
  );

  return { match: candidates[0] };
}

function resolveCalendarDate(
  match: CalendarDateMatch,
  now: Date,
  timezone: IanaTimezone,
  time: TimeParts,
): { year: number; month: number; day: number } {
  const localNow = getLocalParts(now, timezone);
  let year = match.year ?? localNow.year;
  let month = match.month ?? localNow.month;

  const candidate = () =>
    localDateTimeToUtcDate(
      {
        year,
        month,
        day: match.day,
        hour: time.hour,
        minute: time.minute,
        second: 0,
      },
      timezone,
    );

  if (!match.year && candidate().getTime() <= now.getTime()) {
    if (match.month) {
      year += 1;
    } else {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }

  return { year, month, day: match.day };
}

function isValidCalendarDate(day: number, month?: number, year?: number): boolean {
  if (day < 1 || day > 31) return false;
  if (month !== undefined && (month < 1 || month > 12)) return false;
  if (year !== undefined && (year < 1970 || year > 9999)) return false;
  if (month === undefined) return true;

  const probeYear = year ?? 2024;
  const date = new Date(Date.UTC(probeYear, month - 1, day));
  return (
    date.getUTCFullYear() === probeYear &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function makeAutocorrectIssue(
  original: string,
  corrected: string,
  distance: number,
  kind: string,
): ParserIssue {
  return {
    code: "autocorrect",
    message: `Interpreted "${original}" as "${corrected}" (${kind} typo, distance ${distance}).`,
    original,
    corrected,
    distance,
  };
}

function makeAmbiguousIssue(
  original: string,
  candidates: string[],
  kind: string,
): ParserIssue {
  const list = candidates.map((c) => `"${c}"`).join(" or ");
  return {
    code: "ambiguous_token",
    message: `"${original}" could be ${list} (${kind}); not autocorrected.`,
    original,
    candidates,
  };
}

/**
 * A word that only introduces the clock time after it: `at 7pm`, `@ 7pm`,
 * `pukul 19:00`, `pada jam 7 malam`, `pada pukul 7 malam`. It has to leave the
 * title together with the time — `call mom at 7pm` used to save the title
 * "call mom at". Only the words directly before the time are taken, so the
 * `at` in `look at the report at 9am` stays.
 */
const CLOCK_CONNECTOR_BEFORE = /(?:^|\s)(?:at|@|pada|pukul)(?:\s+(?:pada|pukul))?\s*$/i;

type ClockTimeFinding = { parts: TimeParts; segment: TextSegment; issue?: ParserIssue };

// Minutes may follow a dot as well as a colon (`jam 7.30`, `7.30pm`,
// `7.30 malam`): Indonesian writes times that way. Without it `jam 7.30` fired
// at 07:00 and `7.30pm` read as "30pm", i.e. 18:00. The dot is only accepted
// where `jam`, am/pm or a time-of-day word already marks the number as a time.
const INDONESIAN_CLOCK = /\bjam\s+(\d{1,2})(?:[:.](\d{2}))?\s*(pagi|siang|sore|malam)?\b/gi;
/** A duration unit at the start of the text that follows. */
const UNIT_NEXT = new RegExp(`^\\s*(?:${RELATIVE_UNITS})(?![\\p{L}_])`, "iu");

function findClockTime(input: string): ClockTimeFinding | undefined {
  const found = matchClockTime(input);
  if (!found) return undefined;

  const before = input.slice(0, found.segment.start);
  const connector = CLOCK_CONNECTOR_BEFORE.exec(before);
  if (!connector) return found;

  // The pattern may have consumed the whitespace in front of the word; keep
  // that outside the segment so removal can't glue the neighbours together.
  const leading = connector[0].length - connector[0].trimStart().length;
  return {
    ...found,
    segment: { start: connector.index + leading, end: found.segment.end },
  };
}

function matchClockTime(input: string): ClockTimeFinding | undefined {
  const english = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i.exec(input);
  if (english?.index !== undefined) {
    return {
      parts: toTwelveHourTime(
        Number(english[1]),
        Number(english[2] ?? 0),
        english[3].toLowerCase(),
      ),
      segment: { start: english.index, end: english.index + english[0].length },
    };
  }

  // `jam` is also the hours unit. In `2 jam 30 menit` the `jam 30` belongs to a
  // duration, and reading it as a clock time put a /link at 06:00 the next
  // day; the unit right after the number gives it away.
  const indonesian = [...input.matchAll(INDONESIAN_CLOCK)].find(
    (match) => match[3] || !UNIT_NEXT.test(input.slice(match.index + match[0].length)),
  );
  if (indonesian?.index !== undefined) {
    let marker = indonesian[3]?.toLowerCase();
    let end = indonesian.index + indonesian[0].length;
    let issue: ParserIssue | undefined;

    // Exact marker absent — try a fuzzy match on the token directly after the
    // time (adjacency mirrors the exact regex; we never scan deeper into the
    // sentence, which would let title words like "store" alias onto "sore").
    if (!marker) {
      const trailing = findTrailingMarker(input, end);
      if (trailing) {
        marker = trailing.marker;
        end = trailing.end;
        issue = trailing.issue;
      }
    }

    return {
      parts: toIndonesianTime(
        Number(indonesian[1]),
        Number(indonesian[2] ?? 0),
        marker,
      ),
      segment: { start: indonesian.index, end },
      issue,
    };
  }

  // Indonesian time-of-day WITHOUT the `jam` keyword: `besok 7 pagi`, `3 sore`.
  // Dropping `jam` is completely ordinary in real usage — this gap made
  // `besok 7 pagi bangun tidur` fail to schedule at all. The marker word is the
  // guard: a bare number on its own is never read as a time, so this only fires
  // when `pagi/siang/sore/malam` immediately follows the number. Checked after
  // the `jam` form above, which already covers `jam 7 pagi`.
  const markerOnly =
    /\b(\d{1,2})(?:[:.](\d{2}))?\s+(pagi|siang|sore|malam)\b/i.exec(input);
  if (markerOnly?.index !== undefined) {
    return {
      parts: toIndonesianTime(
        Number(markerOnly[1]),
        Number(markerOnly[2] ?? 0),
        markerOnly[3].toLowerCase(),
      ),
      segment: {
        start: markerOnly.index,
        end: markerOnly.index + markerOnly[0].length,
      },
    };
  }

  // Bare 24-hour time (`19:00`) — recognized with or without a date word. The
  // pattern is strict (`16:9`, `2:5`, `16:90` don't match), so the false-match
  // risk is low. Time-only resolves to today, or tomorrow if already past.
  // With a dot (`19.00`) it needs `pukul` in front: on its own, `versi 2.10`
  // is a version number, not ten past two.
  const bare =
    /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(input) ??
    /(?<=\bpukul\s+)([01]?\d|2[0-3])\.([0-5]\d)\b/i.exec(input);
  if (!bare || bare.index === undefined) {
    return undefined;
  }

  return {
    parts: { hour: Number(bare[1]), minute: Number(bare[2]) },
    segment: { start: bare.index, end: bare.index + bare[0].length },
  };
}

/**
 * Fuzzy-match the single token immediately following a `jam N` time against the
 * Indonesian time markers (`pagi/siang/sore/malam`). Returns the canonical
 * marker plus the segment end (so the typo'd marker is stripped from the title)
 * and an autocorrect issue. Distance is capped at 1 for precision — see
 * `distanceOneOnly`.
 */
function findTrailingMarker(
  input: string,
  fromIndex: number,
): { marker: string; end: number; issue: ParserIssue } | undefined {
  const tail = input.slice(fromIndex);
  const token = /^\s*(\p{L}+)/u.exec(tail);
  if (!token) return undefined;

  const word = token[1];
  const match = fuzzyMatch(word, wordsOf(ID_TIME_MARKERS), {
    maxDistance: distanceOneOnly,
  });
  // Unique, non-exact match only. Exact markers are handled by the regex;
  // ambiguous ties (matched === null) leave the time unmarked.
  if (!match || match.matched === null || match.distance === 0) return undefined;

  const start = fromIndex + (token[0].length - word.length);
  return {
    marker: match.matched,
    end: start + word.length,
    issue: makeAutocorrectIssue(word, match.matched, match.distance, "time marker"),
  };
}

interface TypeFinding {
  type: ReminderType;
  issue?: ParserIssue;
}

function detectReminderType(
  input: string,
  preferredLanguage: PreferredLanguage,
): TypeFinding {
  const lower = input.toLowerCase();

  // H-N is a syntactic marker, not a word — no fuzzy needed.
  if (/\bh-\d+\b/.test(lower)) {
    return { type: "prep" };
  }

  // Exact-match against each type vocabulary first; fuzzy fallback if all miss.
  const exactPrep = /\b(before|sebelum)\b/.test(lower);
  if (exactPrep) return { type: "prep" };

  const exactFollowup = /\b(t\+\d+|follow[- ]?up|follow up|tindak lanjut)\b/.test(lower);
  if (exactFollowup) return { type: "followup" };

  const exactDeadline = /\b(deadline|due|batas akhir)\b/.test(lower);
  if (exactDeadline) return { type: "deadline" };

  const exactCooldown = /\b(cooldown|cool down|cool-off|cool off)\b/.test(lower);
  if (exactCooldown) return { type: "cooldown" };

  // Fuzzy fallback. Try each vocabulary in priority order (prep first, since
  // it's the most user-visible signal — "before/sebelum" with typos).
  const groups: Array<{ vocab: typeof TYPE_PREP_WORDS; type: ReminderType; kind: string }> = [
    { vocab: TYPE_PREP_WORDS, type: "prep", kind: "prep cue" },
    { vocab: TYPE_FOLLOWUP_WORDS, type: "followup", kind: "follow-up cue" },
    { vocab: TYPE_DEADLINE_WORDS, type: "deadline", kind: "deadline cue" },
    { vocab: TYPE_COOLDOWN_WORDS, type: "cooldown", kind: "cooldown cue" },
  ];

  for (const { vocab, type, kind } of groups) {
    const fuzzy = findFuzzyTokenMatch(input, fuzzyCandidates(vocab));
    if (!fuzzy) continue;
    if ("ambiguous" in fuzzy) {
      const biased = resolveByLanguage(
        fuzzy.ambiguous.candidates,
        vocab,
        preferredLanguage,
      );
      if (biased) {
        return {
          type,
          issue: makeAutocorrectIssue(
            fuzzy.original,
            biased.word,
            fuzzy.ambiguous.distance,
            kind,
          ),
        };
      }
      // Ambiguity across one vocabulary is rare; surface but don't classify off it.
      return {
        type: "main",
        issue: makeAmbiguousIssue(fuzzy.original, fuzzy.ambiguous.candidates, kind),
      };
    }
    return {
      type,
      issue: makeAutocorrectIssue(
        fuzzy.original,
        fuzzy.result.matched,
        fuzzy.result.distance,
        kind,
      ),
    };
  }

  return { type: "main" };
}

function findTypeSegments(input: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const prefix = /\bh-\d+\b/i.exec(input);

  if (prefix?.index !== undefined) {
    segments.push({ start: prefix.index, end: prefix.index + prefix[0].length });
  }

  return segments;
}

interface ChecklistResult extends ChecklistParse {
  issues: ParserIssue[];
}

function extractChecklist(
  input: string,
  preferredLanguage: PreferredLanguage,
): ChecklistResult {
  // Exact-match first.
  const match =
    /\b(bring|bawa|prepare|siapin|open|buka)\b\s+(.+)$/i.exec(input);

  if (match && match.index !== undefined) {
    const cue = match[1].toLowerCase();
    const rawItems = stripTimingTail(match[2]);
    const split = splitChecklistItems(rawItems, cue);
    return {
      titleSource: input.slice(0, match.index),
      checklist: split.items,
      issues: split.issues,
    };
  }

  // Fuzzy fallback — catches typos like `brnig laptop`, `bwa laptop`, `prperae slides`.
  const fuzzy = findFuzzyTokenMatch(input, fuzzyCandidates(CHECKLIST_CUES));
  if (!fuzzy) return { titleSource: input, checklist: [], issues: [] };

  if ("ambiguous" in fuzzy) {
    const biased = resolveByLanguage(
      fuzzy.ambiguous.candidates,
      CHECKLIST_CUES,
      preferredLanguage,
    );
    if (biased) {
      const cueWord = biased.word.toLowerCase();
      const tail = input.slice(fuzzy.end);
      const rawItems = stripTimingTail(tail.trim());
      const split = splitChecklistItems(rawItems, cueWord);
      return {
        titleSource: input.slice(0, fuzzy.start),
        checklist: split.items,
        issues: [
          makeAutocorrectIssue(
            fuzzy.original,
            biased.word,
            fuzzy.ambiguous.distance,
            "checklist cue",
          ),
          ...split.issues,
        ],
      };
    }
    // Don't split into a checklist if we can't tell which cue word was meant.
    // The whole text falls into title; surface the ambiguity.
    return {
      titleSource: input,
      checklist: [],
      issues: [
        makeAmbiguousIssue(fuzzy.original, fuzzy.ambiguous.candidates, "checklist cue"),
      ],
    };
  }

  const cueWord = fuzzy.result.matched.toLowerCase();
  const tail = input.slice(fuzzy.end);
  const rawItems = stripTimingTail(tail.trim());
  const split = splitChecklistItems(rawItems, cueWord);

  return {
    titleSource: input.slice(0, fuzzy.start),
    checklist: split.items,
    issues: [
      makeAutocorrectIssue(
        fuzzy.original,
        fuzzy.result.matched,
        fuzzy.result.distance,
        "checklist cue",
      ),
      ...split.issues,
    ],
  };
}

interface ChecklistSplit {
  items: string[];
  issues: ParserIssue[];
}

function splitChecklistItems(rawItems: string, cue: string): ChecklistSplit {
  const normalized = rawItems
    .replace(/[.?!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    return { items: [], issues: [] };
  }

  // Normalize typo'd conjunctions (`dna`/`ane`) to a canonical `and` so the
  // splitter below catches them. Emits an autocorrect issue per fix.
  const conj = normalizeFuzzyConjunctions(normalized);
  const cleaned = conj.text;
  const issues = conj.issues;

  if (/[,+]/.test(cleaned) || /\b(and|dan)\b/i.test(cleaned)) {
    const items = cleaned
      .split(/\s*(?:,|\+|\band\b|\bdan\b)\s*/i)
      .map(cleanChecklistItem)
      .filter(Boolean);
    return { items, issues };
  }

  if (["bring", "bawa", "prepare", "siapin"].includes(cue)) {
    const words = cleaned.split(" ").map(cleanChecklistItem).filter(Boolean);
    return { items: words.length <= 5 ? words : [cleaned], issues };
  }

  return { items: [cleaned], issues };
}

/**
 * Replace typo'd conjunction tokens (`dna`→`dan`, `ane`→`and`) with a canonical
 * `and` so the item splitter treats them as separators. Two precision guards:
 *  - interior tokens only — a real conjunction always sits between two items,
 *    so first/last tokens are never split points (and `pan`/`tan`-style items
 *    at the edges don't alias onto `dan`);
 *  - distance capped at 1 — these are 3-char words with many near neighbors.
 * Exact conjunctions are left untouched (the splitter already handles them).
 */
function normalizeFuzzyConjunctions(text: string): {
  text: string;
  issues: ParserIssue[];
} {
  const tokens = tokenize(text);
  if (tokens.length < 3) return { text, issues: [] };

  const issues: ParserIssue[] = [];
  const hits: Array<{ start: number; end: number }> = [];

  for (let k = 1; k < tokens.length - 1; k++) {
    const token = tokens[k];
    const match = fuzzyMatch(token.word, wordsOf(CHECKLIST_CONJUNCTIONS), {
      maxDistance: distanceOneOnly,
    });
    if (!match || match.matched === null || match.distance === 0) continue;
    hits.push({ start: token.start, end: token.end });
    issues.push(
      makeAutocorrectIssue(token.word, match.matched, match.distance, "conjunction"),
    );
  }

  let out = text;
  for (const hit of hits.sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, hit.start)}and${out.slice(hit.end)}`;
  }

  return { text: out, issues };
}

function stripTimingTail(input: string): string {
  return input
    .replace(
      /\b\d{1,3}\s*(m|min|mins|minute|minutes|menit|h|hr|hrs|hour|hours|jam)\s*(before|sebelum)\b.*$/i,
      "",
    )
    .trim();
}

function cleanChecklistItem(input: string): string {
  return input.replace(/^[-:;]+|[-:;]+$/g, "").trim();
}

function cleanTitle(input: string): string {
  return input
    .replace(/[,:;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface TagFinding {
  tags: string[];
  segments: TextSegment[];
}

/**
 * A `#tag` token. The first character after `#` must be a letter, so `#2` in
 * "buy #2 pencil" stays part of the title instead of becoming a tag named "2".
 * Unicode letter classes (not `a-z`) keep Indonesian tags first-class.
 */
const TAG_PATTERN = /(?:^|\s)#(\p{L}[\p{L}\p{N}_-]*)/gu;

/**
 * Extract user-authored tags, replacing the deleted keyword categorizer. This is
 * pure extraction — there is deliberately **no fuzzy matching**: a tag is
 * literal user text, so "correcting" `#skripsi` toward some vocabulary would be
 * inventing intent the user didn't express. Nothing here can be confidently
 * wrong the way `thesis → investing` was.
 *
 * Segments are returned so the `#tag` tokens are stripped from the title, the
 * same treatment `/countdown` gets — a title should read "rapat tim", not
 * "rapat tim #kerja".
 */
function extractTags(input: string): TagFinding {
  const tags: string[] = [];
  const segments: TextSegment[] = [];
  const seen = new Set<string>();

  for (const match of input.matchAll(TAG_PATTERN)) {
    if (match.index === undefined) continue;
    const tag = normalizeTag(match[1]);
    if (!tag) continue;
    // Past the cap, stop stripping too — a leftover `#f` in the title is a
    // visible signal that tags were dropped, rather than a silent swallow.
    if (!seen.has(tag) && tags.length >= MAX_TAGS_PER_REMINDER) break;

    // A repeat spelling (`#Kerja … #kerja`) contributes no new tag but must
    // still leave the title, so the segment is recorded either way.
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
    // Keep any leading whitespace the pattern consumed out of the segment, so
    // removal doesn't glue neighbouring words together.
    const offset = match[0].length - (match[1].length + 1);
    segments.push({
      start: match.index + offset,
      end: match.index + match[0].length,
    });
  }

  return { tags, segments };
}

function scoreConfidence(input: {
  hasTitle: boolean;
  hasScheduledAt: boolean;
  hasChecklist: boolean;
  /**
   * Weighted issue count. Hard issues (missing_time, ambiguous_date, etc.)
   * count as 1.0; soft issues (autocorrect) count as 0.5. The caller does
   * the weighting and passes the sum.
   */
  issueCount: number;
}): number {
  let score = 0.5;

  if (input.hasTitle) {
    score += 0.15;
  }

  if (input.hasScheduledAt) {
    score += 0.25;
  }

  if (input.hasChecklist) {
    score += 0.05;
  }

  score -= input.issueCount * 0.1;
  return Math.max(0.1, Math.min(0.95, Number(score.toFixed(2))));
}

function removeSegments(input: string, segments: TextSegment[]): string {
  if (segments.length === 0) {
    return input;
  }

  const ordered = [...segments].sort((a, b) => b.start - a.start);
  let output = input;

  for (const segment of ordered) {
    output = `${output.slice(0, segment.start)} ${output.slice(segment.end)}`;
  }

  return output.replace(/\s+/g, " ").trim();
}

function relativeUnitToMs(amount: number, unit: string): number {
  const u = unit.toLowerCase();
  if (/^(seconds|second|secs|sec|detik|dtk|s)$/.test(u)) return amount * 1_000;
  if (/^(hours|hour|hrs|hr|jam|h)$/.test(u)) return amount * 3_600_000;
  if (/^(days|day|hari|d)$/.test(u)) return amount * 86_400_000;
  // minutes (minutes|minute|mins|min|menit|m) and any fallthrough.
  return amount * 60_000;
}

function toTwelveHourTime(hour: number, minute: number, meridiem: string): TimeParts {
  const normalized = hour % 12;
  return {
    hour: meridiem === "pm" ? normalized + 12 : normalized,
    minute,
  };
}

/**
 * Map an Indonesian clock hour onto 24h using its time-of-day marker.
 *
 * `siang`, `sore` and `malam` used to share one rule — `hour < 12 → +12` —
 * which is wrong at each marker's edges: `jam 11 siang` became 23:00, `jam 12
 * malam` became noon instead of midnight, and `jam 1 malam` became 13:00. Each
 * marker covers a different span, so each gets its own rule.
 */
function toIndonesianTime(
  hour: number,
  minute: number,
  marker?: string,
): TimeParts {
  // pagi ≈ 00:00–11:00. "jam 12 pagi" is midnight.
  if (marker === "pagi") {
    return { hour: hour === 12 ? 0 : hour, minute };
  }

  // siang ≈ 10:00–15:00, so 10/11/12 are already correct and only the small
  // hours shift (1 siang = 13:00).
  if (marker === "siang") {
    return { hour: hour >= 10 && hour <= 12 ? hour : hour + 12, minute };
  }

  // sore ≈ 15:00–18:00 — every spoken hour is a PM one.
  if (marker === "sore") {
    return { hour: hour < 12 ? hour + 12 : hour, minute };
  }

  // malam spans midnight: 6–11 are evening (+12), 12 is midnight, and 1–5 are
  // already the small hours of the morning ("jam 2 malam" = 02:00).
  if (marker === "malam") {
    if (hour === 12) return { hour: 0, minute };
    return { hour: hour >= 6 && hour < 12 ? hour + 12 : hour, minute };
  }

  return { hour, minute };
}

function nextTimeOccurrence(
  now: Date,
  timezone: IanaTimezone,
  time: TimeParts,
): IsoDateTimeString {
  const today = addDaysInTimezone(now, timezone, 0);
  const candidate = localDateTimeToUtcDate(
    { ...today, hour: time.hour, minute: time.minute, second: 0 },
    timezone,
  );

  if (candidate.getTime() > now.getTime()) {
    return candidate.toISOString();
  }

  const tomorrow = addDaysInTimezone(now, timezone, 1);
  return localDateTimeToUtcIso(
    { ...tomorrow, hour: time.hour, minute: time.minute, second: 0 },
    timezone,
  );
}

/**
 * First fire of a recurring reminder. Weekday rules anchor on the next matching
 * weekday; daily / weekly-without-a-day / monthly anchor on today and roll
 * forward by one interval if today's time has already passed.
 */
function firstRecurrenceOccurrence(
  now: Date,
  timezone: IanaTimezone,
  recurrence: Recurrence,
  time: TimeParts,
): IsoDateTimeString {
  if (recurrence.freq === "weekly" && recurrence.weekday !== undefined) {
    return nextWeekdayOccurrence(now, timezone, recurrence.weekday, time);
  }

  const today = addDaysInTimezone(now, timezone, 0);
  const candidate = localDateTimeToUtcDate(
    { ...today, hour: time.hour, minute: time.minute, second: 0 },
    timezone,
  );
  if (candidate.getTime() > now.getTime()) {
    return candidate.toISOString();
  }
  return addRecurrenceInterval(candidate.toISOString(), recurrence, timezone);
}

/** Next date (within 7 days) whose local weekday matches, at the given time. */
function nextWeekdayOccurrence(
  now: Date,
  timezone: IanaTimezone,
  weekday: number,
  time: TimeParts,
): IsoDateTimeString {
  for (let add = 0; add <= 7; add += 1) {
    const day = addDaysInTimezone(now, timezone, add);
    const dow = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
    if (dow !== weekday) continue;
    const candidate = localDateTimeToUtcDate(
      { ...day, hour: time.hour, minute: time.minute, second: 0 },
      timezone,
    );
    if (candidate.getTime() > now.getTime()) {
      return candidate.toISOString();
    }
  }
  // Unreachable in practice (add=0 and add=7 share the weekday), but stay safe.
  const fallback = addDaysInTimezone(now, timezone, 7);
  return localDateTimeToUtcIso(
    { ...fallback, hour: time.hour, minute: time.minute, second: 0 },
    timezone,
  );
}

/**
 * Advance an ISO instant by one recurrence interval, preserving the local time
 * of day. Used by the scheduler to re-arm the next occurrence after a fire.
 * Monthly clamps the day to the target month's length (Jan 31 → Feb 28/29).
 */
export function addRecurrenceInterval(
  currentIso: IsoDateTimeString,
  recurrence: Pick<Recurrence, "freq" | "interval">,
  timezone: IanaTimezone,
): IsoDateTimeString {
  const parts = getLocalParts(new Date(currentIso), timezone);
  const interval = Math.max(1, recurrence.interval);

  if (recurrence.freq === "monthly") {
    const totalMonths = parts.month - 1 + interval;
    const year = parts.year + Math.floor(totalMonths / 12);
    const month = ((totalMonths % 12) + 12) % 12; // 0-based
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return localDateTimeToUtcIso(
      {
        year,
        month: month + 1,
        day: Math.min(parts.day, daysInMonth),
        hour: parts.hour,
        minute: parts.minute,
        second: 0,
      },
      timezone,
    );
  }

  const days = recurrence.freq === "weekly" ? 7 * interval : interval;
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return localDateTimeToUtcIso(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: parts.hour,
      minute: parts.minute,
      second: 0,
    },
    timezone,
  );
}

function addDaysInTimezone(
  date: Date,
  timezone: IanaTimezone,
  days: number,
): LocalDateParts {
  const parts = getLocalParts(date, timezone);
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));

  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: 0,
    minute: 0,
    second: 0,
  };
}

function localDateTimeToUtcIso(
  parts: LocalDateParts,
  timezone: IanaTimezone,
): IsoDateTimeString {
  return localDateTimeToUtcDate(parts, timezone).toISOString();
}

function localDateTimeToUtcDate(parts: LocalDateParts, timezone: IanaTimezone): Date {
  const utcGuess = new Date(
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    ),
  );
  const firstOffset = getTimezoneOffsetMs(utcGuess, timezone);
  const firstPass = new Date(utcGuess.getTime() - firstOffset);
  const secondOffset = getTimezoneOffsetMs(firstPass, timezone);

  return new Date(utcGuess.getTime() - secondOffset);
}

function getTimezoneOffsetMs(date: Date, timezone: IanaTimezone): number {
  const parts = getLocalParts(date, timezone);
  const localAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  return localAsUtc - date.getTime();
}

function getLocalParts(date: Date, timezone: IanaTimezone): LocalDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const values = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function coerceDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function getLocalTimezone(): IanaTimezone {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
