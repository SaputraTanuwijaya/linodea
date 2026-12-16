import assert from "node:assert/strict";
import test from "node:test";
import {
  addRecurrenceInterval,
  hasCountdownCommand,
  parseAnchorLink,
  parseReminderWithNow,
} from "../dist/index.js";

const options = {
  now: "2026-05-22T01:00:00+07:00",
  timezone: "Asia/Jakarta",
};

test("parses English tomorrow clock time with checklist", () => {
  const result = parseReminderWithNow(
    "tomorrow 8am lab session bring laptop charger KTM",
    options,
  );

  assert.equal(result.rawInput, "tomorrow 8am lab session bring laptop charger KTM");
  assert.equal(result.draft.title, "lab session");
  assert.equal(result.draft.scheduledAt, "2026-05-23T01:00:00.000Z");
  assert.equal(result.draft.timezone, "Asia/Jakarta");
  assert.equal(result.draft.type, "main");
  assert.deepEqual(result.draft.tags, []);
  assert.deepEqual(result.draft.checklist, ["laptop", "charger", "KTM"]);
  assert.deepEqual(result.issues, []);
});

test("parses English relative minutes", () => {
  const result = parseReminderWithNow("in 30m check render", options);

  assert.equal(result.draft.title, "check render");
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:30:00.000Z");
  assert.equal(result.draft.type, "main");
  assert.deepEqual(result.issues, []);
});

test("parses Indonesian relative hours", () => {
  const result = parseReminderWithNow("2 jam lagi submit form", options);

  assert.equal(result.draft.title, "submit form");
  assert.equal(result.draft.scheduledAt, "2026-05-21T20:00:00.000Z");
  assert.deepEqual(result.draft.tags, []);
});

test("parses Indonesian date and clock marker", () => {
  const result = parseReminderWithNow(
    "besok jam 7 pagi les privat Kevin, siapin soal aljabar",
    options,
  );

  assert.equal(result.draft.title, "les privat Kevin");
  assert.equal(result.draft.scheduledAt, "2026-05-23T00:00:00.000Z");
  assert.deepEqual(result.draft.tags, []);
  assert.deepEqual(result.draft.checklist, ["soal", "aljabar"]);
});

test("marks H-1 reminders as prep without inventing a time", () => {
  const result = parseReminderWithNow("H-1 presentation review slides", options);

  assert.equal(result.draft.title, "presentation review slides");
  assert.equal(result.draft.type, "prep");
  assert.deepEqual(result.draft.tags, []);
  assert.equal(result.draft.scheduledAt, undefined);
  assert.equal(result.issues[0]?.code, "missing_time");
  assert.equal(result.issues[1]?.code, "low_confidence");
});

test("uses the next occurrence for time-only reminders", () => {
  const result = parseReminderWithNow("8am check dashboard", options);

  assert.equal(result.draft.title, "check dashboard");
  assert.equal(result.draft.scheduledAt, "2026-05-22T01:00:00.000Z");
  assert.equal(result.issues[0]?.code, "ambiguous_date");
});

// --- Parser v1: typo tolerance ---

test("autocorrects a typo in an Indonesian date word (besko -> besok)", () => {
  const result = parseReminderWithNow(
    "besko jam 7 pagi les privat Kevin",
    options,
  );

  assert.equal(result.draft.title, "les privat Kevin");
  // Same scheduledAt as the clean "besok jam 7 pagi" fixture above.
  assert.equal(result.draft.scheduledAt, "2026-05-23T00:00:00.000Z");
  assert.deepEqual(result.draft.tags, []);

  const autocorrect = result.issues.find((i) => i.code === "autocorrect");
  assert.ok(autocorrect, "expected an autocorrect issue");
  assert.equal(autocorrect.original.toLowerCase(), "besko");
  assert.equal(autocorrect.corrected, "besok");
  assert.equal(autocorrect.distance, 1);
});

test("autocorrects a transposition typo in an English date word (tomrorow -> tomorrow)", () => {
  const result = parseReminderWithNow(
    "tomrorow 8am check dashboard",
    options,
  );

  assert.equal(result.draft.title, "check dashboard");
  // Same scheduledAt as the clean "tomorrow 8am ..." path.
  assert.equal(result.draft.scheduledAt, "2026-05-23T01:00:00.000Z");

  const autocorrect = result.issues.find((i) => i.code === "autocorrect");
  assert.ok(autocorrect, "expected an autocorrect issue");
  assert.equal(autocorrect.original.toLowerCase(), "tomrorow");
  assert.equal(autocorrect.corrected, "tomorrow");
});

test("autocorrects a typo in a checklist cue (brnig -> bring)", () => {
  // Was `bwa -> bawa` until the short-vocabulary guard: `bawa` is 4 letters,
  // and at that length a one-edit neighbour is another real word far more often
  // than a typo (`baca`, `bawah`). Fuzzy is now reserved for 5+ letter cues.
  const result = parseReminderWithNow(
    "besok jam 8 lab session brnig laptop dan charger",
    options,
  );

  assert.equal(result.draft.title, "lab session");
  assert.equal(result.draft.scheduledAt, "2026-05-23T01:00:00.000Z");
  assert.deepEqual(result.draft.checklist, ["laptop", "charger"]);

  const autocorrect = result.issues.find(
    (i) => i.code === "autocorrect" && i.corrected === "bring",
  );
  assert.ok(autocorrect, "expected an autocorrect issue for brnig -> bring");
  assert.equal(autocorrect.original.toLowerCase(), "brnig");
});

// Short vocabulary words are matched EXACTLY — never fuzzily. Each of these was
// a live defect: a common everyday word sat one edit from a 4-letter keyword,
// so the parser silently ate it, and in the `lupa` case moved the reminder two
// days. `jangan lupa` is the commonest phrasing in an Indonesian reminder, and
// "check the oven" is one of the app's own placeholder examples.
for (const { input, title, scheduledAt } of [
  {
    // lupa !-> lusa. No date word, so this resolves to TODAY at 08:00 — which
    // is the point: the bug pushed it to the 24th.
    input: "jam 8 jangan lupa telepon ibu",
    title: "jangan lupa telepon ibu",
    scheduledAt: "2026-05-22T01:00:00.000Z",
  },
  {
    input: "besok jam 8 baca laporan", // baca !-> bawa
    title: "baca laporan",
    scheduledAt: "2026-05-23T01:00:00.000Z",
  },
  {
    input: "besok jam 8 beli buku", // buku !-> buka
    title: "beli buku",
    scheduledAt: "2026-05-23T01:00:00.000Z",
  },
  {
    input: "besok jam 9 bukan rapat biasa", // bukan !-> buka
    title: "bukan rapat biasa",
    scheduledAt: "2026-05-23T02:00:00.000Z",
  },
  {
    input: "besok jam 7 cuci baju di bawah", // bawah !-> bawa
    title: "cuci baju di bawah",
    scheduledAt: "2026-05-23T00:00:00.000Z",
  },
  {
    input: "tomorrow 8am check the oven", // oven !-> open
    title: "check the oven",
    scheduledAt: "2026-05-23T01:00:00.000Z",
  },
  {
    input: "tomorrow 8am buy a pen", // pen !-> open
    title: "buy a pen",
    scheduledAt: "2026-05-23T01:00:00.000Z",
  },
]) {
  test(`a short keyword's neighbour stays an ordinary word: ${input}`, () => {
    const result = parseReminderWithNow(input, options);

    assert.equal(result.draft.title, title);
    assert.equal(result.draft.scheduledAt, scheduledAt);
    assert.deepEqual(result.draft.checklist, []);
    assert.equal(
      result.issues.filter((i) => i.code === "autocorrect").length,
      0,
      `${input} must not autocorrect anything`,
    );
  });
}

test("clean input gets zero autocorrect issues (regression guard)", () => {
  const result = parseReminderWithNow(
    "besok jam 7 pagi les privat Kevin, siapin soal aljabar",
    options,
  );

  const autocorrects = result.issues.filter((i) => i.code === "autocorrect");
  assert.equal(autocorrects.length, 0);
});

// --- Parser v1.1: fuzzy time markers + conjunctions ---

test("autocorrects an Indonesian evening time marker typo (sorre -> sore)", () => {
  const result = parseReminderWithNow("besok jam 7 sorre standup", options);

  assert.equal(result.draft.title, "standup");
  // sore pushes 7 -> 19:00 WIB == 12:00 UTC.
  assert.equal(result.draft.scheduledAt, "2026-05-23T12:00:00.000Z");

  const autocorrect = result.issues.find(
    (i) => i.code === "autocorrect" && i.corrected === "sore",
  );
  assert.ok(autocorrect, "expected an autocorrect issue for sorre -> sore");
  assert.equal(autocorrect.original.toLowerCase(), "sorre");
  assert.equal(autocorrect.distance, 1);
});

test("autocorrects an Indonesian morning time marker typo (pagy -> pagi)", () => {
  const result = parseReminderWithNow("besok jam 8 pagy lab session", options);

  assert.equal(result.draft.title, "lab session");
  // pagi keeps 8 -> 08:00 WIB == 01:00 UTC (same as clean "jam 8" morning).
  assert.equal(result.draft.scheduledAt, "2026-05-23T01:00:00.000Z");
  assert.deepEqual(result.draft.tags, []);

  const autocorrect = result.issues.find(
    (i) => i.code === "autocorrect" && i.corrected === "pagi",
  );
  assert.ok(autocorrect, "expected an autocorrect issue for pagy -> pagi");
});

test("autocorrects a typo'd checklist conjunction (dna -> dan)", () => {
  const result = parseReminderWithNow(
    "besok jam 8 lab session bawa laptop dna charger",
    options,
  );

  assert.equal(result.draft.title, "lab session");
  assert.deepEqual(result.draft.checklist, ["laptop", "charger"]);

  const autocorrect = result.issues.find(
    (i) => i.code === "autocorrect" && i.corrected === "dan",
  );
  assert.ok(autocorrect, "expected an autocorrect issue for dna -> dan");
  assert.equal(autocorrect.original.toLowerCase(), "dna");
});

test("exact time marker stays clean — no autocorrect (regression guard)", () => {
  const result = parseReminderWithNow("besok jam 7 sore meeting", options);

  assert.equal(result.draft.title, "meeting");
  assert.equal(result.draft.scheduledAt, "2026-05-23T12:00:00.000Z");

  const autocorrects = result.issues.filter((i) => i.code === "autocorrect");
  assert.equal(autocorrects.length, 0);
});

test("a non-marker word after the time is not aliased onto a marker", () => {
  const result = parseReminderWithNow("besok jam 8 review slides", options);

  // "review" must not be read as a marker: time stays 08:00 (01:00 UTC),
  // and the word survives in the title.
  assert.equal(result.draft.title, "review slides");
  assert.equal(result.draft.scheduledAt, "2026-05-23T01:00:00.000Z");

  const autocorrects = result.issues.filter((i) => i.code === "autocorrect");
  assert.equal(autocorrects.length, 0);
});

// --- Fire-time alignment + /countdown ---

// `now` carries non-zero seconds so snapping is observable.
const secondsNow = {
  now: "2026-05-22T01:00:47+07:00", // == 2026-05-21T18:00:47Z
  timezone: "Asia/Jakarta",
};

test("relative reminders snap to the minute by default", () => {
  const result = parseReminderWithNow("in 2m standup", secondsNow);

  // 18:00:47Z + 2m = 18:02:47Z, rounded to nearest minute -> 18:03:00Z.
  assert.equal(result.draft.title, "standup");
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:03:00.000Z");
  // No /countdown keyword -> the flag is not set.
  assert.ok(!result.countdown);
});

test("/countdown keeps the exact second and is stripped from the title", () => {
  const result = parseReminderWithNow("in 2m standup /countdown", secondsNow);

  // Exact instant preserved: 18:00:47Z + 2m = 18:02:47Z.
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:02:47.000Z");
  // Keyword must not pollute the title or checklist.
  assert.equal(result.draft.title, "standup");
  assert.ok(!/countdown/i.test(result.draft.title));
  // Flag surfaced so the capture UI can show the countdown timer window.
  assert.equal(result.countdown, true);
});

test("hasCountdownCommand matches /countdown only as a standalone token", () => {
  assert.equal(hasCountdownCommand("/countdown 5 menit lagi angkat jemuran"), true);
  assert.equal(hasCountdownCommand("in 2m standup /COUNTDOWN"), true);
  assert.equal(hasCountdownCommand("besok jam 7 pagi olahraga"), false);
  assert.equal(hasCountdownCommand("baca /countdowns nanti"), false);
  assert.equal(hasCountdownCommand("a/countdown 5m"), false);
});

test("/countdown works regardless of position in the input", () => {
  const result = parseReminderWithNow("/countdown in 2m boil egg", secondsNow);

  assert.equal(result.draft.scheduledAt, "2026-05-21T18:02:47.000Z");
  assert.equal(result.draft.title, "boil egg");
  assert.equal(result.countdown, true);
});

// --- Parser flexibility (S35): seconds, bare relative, days, bare 24h time ---

// Evening `now` (20:00 Jakarta) so a 19:00 reminder has already passed today.
const eveningNow = {
  now: "2026-05-22T20:00:00+07:00", // == 2026-05-22T13:00:00Z
  timezone: "Asia/Jakarta",
};

test("seconds parse and keep exact timing without /countdown", () => {
  const result = parseReminderWithNow("30 seconds boil water", secondsNow);

  // Sub-minute -> exact instant kept (no minute snapping): 18:00:47Z + 30s.
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:01:17.000Z");
  assert.equal(result.draft.title, "boil water");
  assert.ok(!result.countdown);
});

test("/countdown with seconds keeps the exact instant", () => {
  const result = parseReminderWithNow("/countdown 30 seconds boil water", secondsNow);

  assert.equal(result.draft.scheduledAt, "2026-05-21T18:01:17.000Z");
  assert.equal(result.draft.title, "boil water");
  assert.equal(result.countdown, true);
});

test("bare relative minutes parse without 'in'", () => {
  const result = parseReminderWithNow("5m standup", options);

  // >= 1 min -> snapped to the minute (18:00:00Z + 5m).
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:05:00.000Z");
  assert.equal(result.draft.title, "standup");
});

test("bare relative minutes (spelled out) parse without 'in'", () => {
  const result = parseReminderWithNow("2 minutes call mom", options);

  assert.equal(result.draft.scheduledAt, "2026-05-21T18:02:00.000Z");
  assert.equal(result.draft.title, "call mom");
});

test("mixed 'in' + Indonesian unit parses", () => {
  const result = parseReminderWithNow("in 90 menit makan", options);

  assert.equal(result.draft.scheduledAt, "2026-05-21T19:30:00.000Z");
  assert.equal(result.draft.title, "makan");
});

test("relative days parse", () => {
  const result = parseReminderWithNow("in 3 days submit report", options);

  assert.equal(result.draft.scheduledAt, "2026-05-24T18:00:00.000Z");
  assert.equal(result.draft.title, "submit report");
});

test("relative day plus clock time uses the target day's clock", () => {
  const result = parseReminderWithNow("in 2 days at 9am submit report", options);

  assert.equal(result.draft.scheduledAt, "2026-05-24T02:00:00.000Z");
  assert.equal(result.draft.title, "submit report");
});

test("Indonesian relative day plus clock time uses the target day's clock", () => {
  const result = parseReminderWithNow("2 hari lagi jam 9 kirim laporan", options);

  assert.equal(result.draft.scheduledAt, "2026-05-24T02:00:00.000Z");
  assert.equal(result.draft.title, "kirim laporan");
});

test("bare 24-hour time resolves to today when still ahead", () => {
  const result = parseReminderWithNow("19:00 do this", options);

  // now is 01:00 Jakarta (May 22) -> 19:00 today == 12:00:00Z May 22.
  assert.equal(result.draft.scheduledAt, "2026-05-22T12:00:00.000Z");
  assert.equal(result.draft.title, "do this");
});

test("bare 24-hour time rolls to tomorrow when already past", () => {
  const result = parseReminderWithNow("19:00 do this", eveningNow);

  // now is 20:00 Jakarta (May 22) -> next 19:00 is May 23 == 12:00:00Z.
  assert.equal(result.draft.scheduledAt, "2026-05-23T12:00:00.000Z");
});

test("date word + bare 24-hour time still works", () => {
  const result = parseReminderWithNow("besok 19:00 standup", options);

  assert.equal(result.draft.scheduledAt, "2026-05-23T12:00:00.000Z");
  assert.equal(result.draft.title, "standup");
});

// Negatives — prove no false positives from number+word or colon-looking text.
test("English absolute month day uses this year when ahead", () => {
  const result = parseReminderWithNow("June 5 9am submit report", options);

  assert.equal(result.draft.scheduledAt, "2026-06-05T02:00:00.000Z");
  assert.equal(result.draft.title, "submit report");
  assert.deepEqual(result.issues, []);
});

test("Indonesian day month absolute date parses", () => {
  const result = parseReminderWithNow("5 Juni jam 8 bayar listrik", options);

  assert.equal(result.draft.scheduledAt, "2026-06-05T01:00:00.000Z");
  assert.equal(result.draft.title, "bayar listrik");
});

test("Indonesian tanggal without month rolls to next month when day passed", () => {
  const result = parseReminderWithNow("tanggal 17 jam 8 bayar tagihan", options);

  assert.equal(result.draft.scheduledAt, "2026-06-17T01:00:00.000Z");
  assert.equal(result.draft.title, "bayar tagihan");
});

test("absolute calendar date without time needs a clock time", () => {
  const result = parseReminderWithNow("June 5 submit report", options);

  assert.equal(result.draft.scheduledAt, undefined);
  assert.equal(result.draft.title, "submit report");
  assert.equal(result.issues[0].code, "missing_time");
});

// A 24-hour clock next to a day-month date used to be misread as the day:
// `30 August 13:00` scheduled August *13* because month+day was tried first and
// the hour satisfied its day slot. A wrong-but-scheduled date is the worst
// failure mode, so each shape is pinned.
for (const { input, scheduledAt, title } of [
  {
    input: "30 August 13:00 thesis discussion with Sir John",
    scheduledAt: "2026-08-30T06:00:00.000Z",
    title: "thesis discussion with Sir John",
  },
  {
    input: "28 July 10:30 sync",
    scheduledAt: "2026-07-28T03:30:00.000Z",
    title: "sync",
  },
  {
    input: "28 Juli 09:00 rapat tim",
    scheduledAt: "2026-07-28T02:00:00.000Z",
    title: "rapat tim",
  },
  {
    input: "tanggal 28 Juli 13:00 rapat tim",
    scheduledAt: "2026-07-28T06:00:00.000Z",
    title: "rapat tim",
  },
  {
    input: "5 Juni 19:00 makan malam",
    scheduledAt: "2026-06-05T12:00:00.000Z",
    title: "makan malam",
  },
  // Month-first with a 24-hour clock must keep working — the clock sits outside
  // the date, so nothing is dropped.
  {
    input: "August 30 13:00 sync",
    scheduledAt: "2026-08-30T06:00:00.000Z",
    title: "sync",
  },
  // `10AM` never hit this bug (the day slot's word boundary already refused it),
  // but pin it so the guard can't regress the am/pm path.
  {
    input: "28 July 10AM messages",
    scheduledAt: "2026-07-28T03:00:00.000Z",
    title: "messages",
  },
  {
    input: "28 July 2026 13:00 sync",
    scheduledAt: "2026-07-28T06:00:00.000Z",
    title: "sync",
  },
]) {
  test(`day-month date keeps its day next to a clock time: ${input}`, () => {
    const result = parseReminderWithNow(input, options);

    assert.equal(result.draft.scheduledAt, scheduledAt);
    assert.equal(result.draft.title, title);
  });
}

for (const phrase of [
  "buy 2 apples",
  "run 5 miles",
  "read 3 pages",
  "watched 16:9 clip",
  "call 2:5 person",
]) {
  test(`no spurious time from "${phrase}"`, () => {
    const result = parseReminderWithNow(phrase, options);
    assert.equal(result.draft.scheduledAt, undefined);
  });
}

// --- Number words (spelled-out integers, EN + ID) ---

test("English spelled relative days parse (in three days)", () => {
  const result = parseReminderWithNow("in three days submit report", options);

  // Same instant as the digit fixture "in 3 days submit report".
  assert.equal(result.draft.scheduledAt, "2026-05-24T18:00:00.000Z");
  assert.equal(result.draft.title, "submit report");
});

test("Indonesian spelled relative days parse (tiga hari lagi)", () => {
  const result = parseReminderWithNow("tiga hari lagi makan", options);

  assert.equal(result.draft.scheduledAt, "2026-05-24T18:00:00.000Z");
  assert.equal(result.draft.title, "makan");
});

test("Indonesian se- fused prefix parses (sejam lagi)", () => {
  const result = parseReminderWithNow("sejam lagi standup", options);

  // +1 hour from 18:00:00Z.
  assert.equal(result.draft.scheduledAt, "2026-05-21T19:00:00.000Z");
  assert.equal(result.draft.title, "standup");
});

test("English article a/an behind 'in' means one (in a minute)", () => {
  const result = parseReminderWithNow("in a minute call mom", options);

  assert.equal(result.draft.scheduledAt, "2026-05-21T18:01:00.000Z");
  assert.equal(result.draft.title, "call mom");
});

test("English 'in an hour' parses", () => {
  const result = parseReminderWithNow("in an hour take a break", options);

  assert.equal(result.draft.scheduledAt, "2026-05-21T19:00:00.000Z");
  assert.equal(result.draft.title, "take a break");
});

test("two-word Indonesian number resolves (dua belas jam lagi)", () => {
  const result = parseReminderWithNow("dua belas jam lagi cek hasil", options);

  // +12 hours from 18:00:00Z.
  assert.equal(result.draft.scheduledAt, "2026-05-22T06:00:00.000Z");
  assert.equal(result.draft.title, "cek hasil");
});

test("spelled interval recurrence parses (every two weeks)", () => {
  const result = parseReminderWithNow("every two weeks 8am sync", options);

  assert.equal(result.draft.scheduledAt, "2026-05-22T01:00:00.000Z");
  assert.equal(result.draft.title, "sync");
  assert.deepEqual(result.recurrence, { freq: "weekly", interval: 2 });
});

test("spelled repeat count parses (sebanyak tiga kali)", () => {
  const result = parseReminderWithNow(
    "setiap minggu 19:00 sync sebanyak tiga kali",
    options,
  );

  assert.equal(result.draft.scheduledAt, "2026-05-22T12:00:00.000Z");
  assert.equal(result.draft.title, "sync");
  assert.deepEqual(result.recurrence, { freq: "weekly", interval: 1, count: 3 });
});

// Negatives — the unit/cadence guard + the `in` guard on a/an keep number words
// from inventing schedules out of ordinary titles.
test("bare 'a <unit>' without 'in' is not a duration (take a day off)", () => {
  const result = parseReminderWithNow("take a day off to relax", options);

  assert.equal(result.draft.scheduledAt, undefined);
});

test("spelled number with no unit is not a duration (buy three apples)", () => {
  const result = parseReminderWithNow("buy three apples", options);

  assert.equal(result.draft.scheduledAt, undefined);
});

// --- Recurring reminders (S36) ---
// `options` now = 2026-05-21T18:00:00Z == Fri 2026-05-22 01:00 Jakarta.

test("every <weekday> + time → weekly on that weekday", () => {
  const result = parseReminderWithNow("every monday 8am standup", options);

  // Next Monday after Fri May 22 is May 25; 08:00 Jakarta == 01:00Z.
  assert.equal(result.draft.scheduledAt, "2026-05-25T01:00:00.000Z");
  assert.equal(result.draft.title, "standup");
  assert.deepEqual(result.recurrence, { freq: "weekly", interval: 1, weekday: 1 });
  assert.deepEqual(result.draft.recurrence, { freq: "weekly", interval: 1, weekday: 1 });
});

test("Indonesian daily recurrence with marker time", () => {
  const result = parseReminderWithNow("tiap hari jam 7 pagi olahraga", options);

  // 07:00 today is still ahead (now 01:00 local) → today 07:00 Jakarta == 00:00Z.
  assert.equal(result.draft.scheduledAt, "2026-05-22T00:00:00.000Z");
  assert.equal(result.draft.title, "olahraga");
  assert.deepEqual(result.recurrence, { freq: "daily", interval: 1 });
});

test("interval days + count, keyword stripped from title", () => {
  const result = parseReminderWithNow("every 2 days 9am review ×5", options);

  assert.equal(result.draft.scheduledAt, "2026-05-22T02:00:00.000Z");
  assert.equal(result.draft.title, "review");
  assert.deepEqual(result.recurrence, { freq: "daily", interval: 2, count: 5 });
});

test("Indonesian weekly with 'sebanyak N kali' count", () => {
  const result = parseReminderWithNow("setiap minggu 19:00 sync sebanyak 3 kali", options);

  assert.equal(result.draft.scheduledAt, "2026-05-22T12:00:00.000Z");
  assert.equal(result.draft.title, "sync");
  assert.deepEqual(result.recurrence, { freq: "weekly", interval: 1, count: 3 });
});

test("monthly recurrence", () => {
  const result = parseReminderWithNow("every month 09:00 pay rent", options);

  assert.equal(result.draft.scheduledAt, "2026-05-22T02:00:00.000Z");
  assert.equal(result.draft.title, "pay rent");
  assert.deepEqual(result.recurrence, { freq: "monthly", interval: 1 });
});

test("recurrence without a clock time does not schedule", () => {
  const result = parseReminderWithNow("every day water plants", options);

  assert.equal(result.draft.scheduledAt, undefined);
  assert.deepEqual(result.recurrence, { freq: "daily", interval: 1 });
  assert.ok(result.issues.some((i) => i.code === "missing_time"));
});

test("one-off 'in 2 days' is not treated as recurring", () => {
  const result = parseReminderWithNow("in 2 days submit", options);

  assert.equal(result.recurrence, undefined);
  assert.ok(result.draft.scheduledAt); // still a valid one-off
});

test("'every now and then' is not a recurrence", () => {
  const result = parseReminderWithNow("every now and then call", options);

  assert.equal(result.recurrence, undefined);
  assert.equal(result.draft.scheduledAt, undefined);
});

// addRecurrenceInterval — the scheduler's re-arm helper.
const TZ = "Asia/Jakarta";

test("addRecurrenceInterval advances daily/weekly preserving local time", () => {
  // 2026-05-22T02:00:00Z == 09:00 Jakarta.
  assert.equal(
    addRecurrenceInterval("2026-05-22T02:00:00.000Z", { freq: "daily", interval: 1 }, TZ),
    "2026-05-23T02:00:00.000Z",
  );
  assert.equal(
    addRecurrenceInterval("2026-05-22T02:00:00.000Z", { freq: "daily", interval: 2 }, TZ),
    "2026-05-24T02:00:00.000Z",
  );
  assert.equal(
    addRecurrenceInterval("2026-05-22T02:00:00.000Z", { freq: "weekly", interval: 1 }, TZ),
    "2026-05-29T02:00:00.000Z",
  );
});

test("addRecurrenceInterval monthly clamps the day to month length", () => {
  // 2026-01-31T05:00:00Z == 12:00 Jakarta Jan 31; +1 month → Feb 28 (2026 not leap).
  assert.equal(
    addRecurrenceInterval("2026-01-31T05:00:00.000Z", { freq: "monthly", interval: 1 }, TZ),
    "2026-02-28T05:00:00.000Z",
  );
});

// --- Indonesian time-of-day without the `jam` keyword ---
//
// Reported from real use: "Besok 7 pagi bangun tidur" would not save at all.
// The clock matcher required a literal `jam`, so no time was found, the capture
// bar refused the input and only flashed its error cue.

test("an Indonesian marker time parses without the jam keyword", () => {
  const result = parseReminderWithNow("Besok 7 pagi bangun tidur", options);

  assert.equal(result.draft.scheduledAt, "2026-05-23T00:00:00.000Z"); // 07:00 WIB
  assert.equal(result.draft.title, "bangun tidur");
  assert.deepEqual(result.issues, []);
});

test("a tag does not interfere with a jam-less marker time", () => {
  const result = parseReminderWithNow("#School Besok 7 pagi bangun tidur", options);

  assert.equal(result.draft.scheduledAt, "2026-05-23T00:00:00.000Z");
  assert.equal(result.draft.title, "bangun tidur");
  assert.deepEqual(result.draft.tags, ["school"]);
});

test("a bare number with no marker is still not a time", () => {
  // The marker word is the only thing licensing this form — without it, `7`
  // must stay an ordinary title word.
  const result = parseReminderWithNow("besok 7 bangun tidur", options);

  assert.equal(result.draft.scheduledAt, undefined);
  assert.equal(result.issues[0]?.code, "missing_time");
});

// Each marker covers a different span; they used to share one `hour < 12 → +12`
// rule, which put `11 siang` at 23:00 and `12 malam` at noon.
for (const { input, wib } of [
  { input: "besok jam 11 siang rapat", wib: "04:00" }, // 11:00 WIB
  { input: "besok jam 10 siang rapat", wib: "03:00" }, // 10:00 WIB
  { input: "besok jam 1 siang rapat", wib: "06:00" }, // 13:00 WIB
  { input: "besok jam 12 malam rapat", wib: "17:00" }, // 00:00 WIB (midnight)
  { input: "besok jam 2 malam rapat", wib: "19:00" }, // 02:00 WIB
  { input: "besok jam 8 malam rapat", wib: "13:00" }, // 20:00 WIB
  { input: "besok jam 3 sore rapat", wib: "08:00" }, // 15:00 WIB
  { input: "besok jam 7 pagi rapat", wib: "00:00" }, // 07:00 WIB
]) {
  test(`Indonesian marker maps to the right hour: ${input}`, () => {
    const result = parseReminderWithNow(input, options);
    assert.ok(result.draft.scheduledAt, `${input} should schedule`);
    assert.equal(result.draft.scheduledAt.slice(11, 16), wib);
  });
}

// --- Tags (`#tag`), which replaced keyword categorization ---
//
// The old categorizer guessed one of six fixed categories from ~90 keywords.
// These pin the replacement: pure extraction of what the user typed, no fuzzy,
// stripped from the title.

test("extracts a tag and strips it from the title", () => {
  const result = parseReminderWithNow(
    "30 August 13:00 thesis discussion with Sir John #skripsi",
    options,
  );

  assert.deepEqual(result.draft.tags, ["skripsi"]);
  assert.equal(result.draft.title, "thesis discussion with Sir John");
});

test("extracts several tags, lowercased and deduped, in typed order", () => {
  const result = parseReminderWithNow(
    "besok jam 8 rapat tim #Kerja #urgent #kerja",
    options,
  );

  assert.deepEqual(result.draft.tags, ["kerja", "urgent"]);
  assert.equal(result.draft.title, "rapat tim");
});

test("a leading tag still leaves a clean title", () => {
  const result = parseReminderWithNow("#kuliah besok jam 7 kelas pagi", options);

  assert.deepEqual(result.draft.tags, ["kuliah"]);
  assert.equal(result.draft.title, "kelas pagi");
});

test("tags survive alongside a checklist without swallowing an item", () => {
  const result = parseReminderWithNow(
    "besok jam 8 lab session bring laptop dan charger #kampus",
    options,
  );

  assert.deepEqual(result.draft.tags, ["kampus"]);
  assert.deepEqual(result.draft.checklist, ["laptop", "charger"]);
  assert.equal(result.draft.title, "lab session");
});

test("hyphens and digits survive inside a tag", () => {
  const result = parseReminderWithNow("tomorrow 8am review #saham-bbca", options);

  assert.deepEqual(result.draft.tags, ["saham-bbca"]);
});

test("a #digit is not a tag — it stays in the title", () => {
  // `#2` in "buy #2 pencil" must not become a tag named "2".
  const result = parseReminderWithNow("tomorrow 9am buy #2 pencil", options);

  assert.deepEqual(result.draft.tags, []);
  assert.equal(result.draft.title, "buy #2 pencil");
});

test("tags are capped, and the overflow stays visible in the title", () => {
  const result = parseReminderWithNow(
    "tomorrow 10am sync #a #b #c #d #e #f",
    options,
  );

  assert.deepEqual(result.draft.tags, ["a", "b", "c", "d", "e"]);
  // The cap is not silent — an untagged leftover is a signal, not a swallow.
  assert.equal(result.draft.title, "sync #f");
});

test("ordinary keywords no longer produce a tag (no guessing)", () => {
  // Each of these used to be auto-categorized: tugas -> university,
  // dividen -> investing, and `sahm` even fuzzy-matched to saham.
  for (const input of [
    "besok jam 9 kumpulin tugas statistika",
    "besok jam 8 cek dividen reksadana",
    "besok jam 8 review sahm BBCA",
  ]) {
    const result = parseReminderWithNow(input, options);
    assert.deepEqual(result.draft.tags, [], input);
    assert.equal(
      result.issues.filter((i) => i.code === "autocorrect").length,
      0,
      `${input} should emit no category autocorrect`,
    );
  }
});

// --- /link anchor-relative time (parseAnchorLink) ---
// Anchor sits at 14:00 Jakarta == 07:00:00Z. Offsets resolve from THERE, not now.
const anchorOpts = { anchor: "2026-05-22T07:00:00.000Z", timezone: "Asia/Jakarta" };

test("relative offset before the anchor → prep, time counts back from the anchor", () => {
  const r = parseAnchorLink("review draft 30m before", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T06:30:00.000Z"); // 14:00 - 30m
  assert.equal(r.direction, "before");
  assert.equal(r.role, "prep");
  assert.equal(r.kind, "offset");
  assert.equal(r.title, "review draft");
});

test("relative offset after the anchor → follow-up", () => {
  const r = parseAnchorLink("celebrate 1 jam after", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T08:00:00.000Z"); // 14:00 + 1h
  assert.equal(r.direction, "after");
  assert.equal(r.role, "followup");
  assert.equal(r.title, "celebrate");
});

test("no direction word defaults to before (prep)", () => {
  const r = parseAnchorLink("call boss 2 jam", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T05:00:00.000Z"); // 14:00 - 2h
  assert.equal(r.direction, "before");
  assert.equal(r.role, "prep");
});

test("defaultDirection option flips the no-keyword default to after", () => {
  const r = parseAnchorLink("wrap up 30m", { ...anchorOpts, defaultDirection: "after" });

  assert.equal(r.scheduledAt, "2026-05-22T07:30:00.000Z"); // 14:00 + 30m
  assert.equal(r.direction, "after");
  assert.equal(r.role, "followup");
});

test("spelled-out offset works (tiga jam before)", () => {
  const r = parseAnchorLink("tiga jam before submit", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T04:00:00.000Z"); // 14:00 - 3h
  assert.equal(r.title, "submit");
  assert.equal(r.role, "prep");
});

test("absolute clock time lands on the anchor's date, direction derived by comparison", () => {
  const r = parseAnchorLink("print slides jam 9", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T02:00:00.000Z"); // 09:00 Jakarta on anchor's day
  assert.equal(r.kind, "absolute");
  assert.equal(r.direction, "before"); // 09:00 < 14:00
  assert.equal(r.role, "prep");
  assert.equal(r.title, "print slides");
});

test("absolute time after the anchor derives follow-up", () => {
  const r = parseAnchorLink("dinner 8pm", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T13:00:00.000Z"); // 20:00 Jakarta
  assert.equal(r.direction, "after"); // 20:00 > 14:00
  assert.equal(r.role, "followup");
});

test("no offset/time links at the anchor instant and flags it", () => {
  const r = parseAnchorLink("remember to smile", anchorOpts);

  assert.equal(r.scheduledAt, "2026-05-22T07:00:00.000Z"); // the anchor itself
  assert.ok(r.issues.some((i) => i.code === "missing_time"));
});

// --- A word that only introduces the clock time leaves the title with it ---
// `call mom at 7pm` used to save the title "call mom at".

test("`at` before a clock time leaves the title", () => {
  const cases = [
    ["call mom at 7pm", "call mom", "2026-05-22T12:00:00.000Z"],
    ["call mom tomorrow at 7pm", "call mom", "2026-05-23T12:00:00.000Z"],
    ["at 7pm call mom", "call mom", "2026-05-22T12:00:00.000Z"],
    ["dinner at 19:00", "dinner", "2026-05-22T12:00:00.000Z"],
    ["call mom @7pm", "call mom", "2026-05-22T12:00:00.000Z"],
  ];
  for (const [input, title, scheduledAt] of cases) {
    const result = parseReminderWithNow(input, options);
    assert.equal(result.draft.title, title, input);
    assert.equal(result.draft.scheduledAt, scheduledAt, input);
  }
});

test("Indonesian `pada` / `pukul` before a clock time leave the title", () => {
  const cases = [
    ["telpon mama pada jam 7 malam", "telpon mama"],
    ["telpon mama pada pukul 7 malam", "telpon mama"],
    ["rapat pukul 19:00", "rapat"],
  ];
  for (const [input, title] of cases) {
    const result = parseReminderWithNow(input, options);
    assert.equal(result.draft.title, title, input);
    assert.equal(result.draft.scheduledAt, "2026-05-22T12:00:00.000Z", input);
  }
});

test("only the connector directly before the time is taken", () => {
  const result = parseReminderWithNow("look at the report at 9am", options);
  assert.equal(result.draft.title, "look at the report");

  // `at` inside a word is not a connector.
  assert.equal(parseReminderWithNow("chat 7pm", options).draft.title, "chat");
});

test("/link drops `at` before an absolute time too", () => {
  const r = parseAnchorLink("dinner at 8pm", anchorOpts);

  assert.equal(r.title, "dinner");
  assert.equal(r.scheduledAt, "2026-05-22T13:00:00.000Z");
});

// --- Durations in more than one piece ---
// `1h30m` matched nothing, and `in 1h 30m` scheduled an hour out with "30m"
// left in the title. Now = 18:00Z, so 1h30m lands at 19:30Z.

test("a duration in several pieces adds them up", () => {
  const cases = [
    "in 1h30m stretch",
    "in 1h 30m stretch",
    "in 1 hour 30 minutes stretch",
    "in 1 hour and 30 minutes stretch",
    "1 jam 30 menit lagi stretch",
    "1 jam dan 30 menit lagi stretch",
    "in one hour thirty minutes stretch",
  ];
  for (const input of cases) {
    const result = parseReminderWithNow(input, options);
    assert.equal(result.draft.scheduledAt, "2026-05-21T19:30:00.000Z", input);
    assert.equal(result.draft.title, "stretch", input);
  }
});

test("a later piece must use a smaller unit, or the duration ends", () => {
  // `30m 2 days` is not a duration of 2 days and 30 minutes.
  const result = parseReminderWithNow("in 30m 2 days notice", options);
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:30:00.000Z");
  assert.equal(result.draft.title, "2 days notice");
});

test("a unit that starts a word is still not a unit", () => {
  const result = parseReminderWithNow("run 5 miles in 30m", options);
  assert.equal(result.draft.title, "run 5 miles");
  assert.equal(result.draft.scheduledAt, "2026-05-21T18:30:00.000Z");
});

test("/link reads a duration in several pieces", () => {
  const before = parseAnchorLink("pack bags 1h30m before", anchorOpts);
  assert.equal(before.scheduledAt, "2026-05-22T05:30:00.000Z"); // 14:00 - 1h30m
  assert.equal(before.title, "pack bags");
  assert.deepEqual(before.issues, []);

  const after = parseAnchorLink("check in to hotel 2 jam 30 menit after", anchorOpts);
  assert.equal(after.scheduledAt, "2026-05-22T09:30:00.000Z"); // 14:00 + 2h30m
  assert.equal(after.kind, "offset");
  assert.equal(after.title, "check in to hotel");
});

test("`jam` as the hours unit is not read as a clock time", () => {
  // `jam 30` here is part of `2 jam 30 menit`, not 30 o'clock.
  const r = parseAnchorLink("siapkan 2 jam 30 menit sebelum", anchorOpts);
  assert.equal(r.kind, "offset");
  assert.equal(r.scheduledAt, "2026-05-22T04:30:00.000Z"); // 14:00 - 2h30m
  assert.equal(r.title, "siapkan");

  // A clock `jam` is untouched.
  assert.equal(
    parseReminderWithNow("tanggal 17 jam 8 rapat", options).draft.title,
    "rapat",
  );
});

test("a duration can have a decimal part, written with a dot or a comma", () => {
  // `1.5 jam lagi` used to read as `5 jam` and schedule five hours out.
  for (const input of ["1.5 jam lagi rapat", "1,5 jam lagi rapat", "in 1.5 hours rapat"]) {
    const result = parseReminderWithNow(input, options);
    assert.equal(result.draft.scheduledAt, "2026-05-21T19:30:00.000Z", input);
    assert.equal(result.draft.title, "rapat", input);
  }

  // Half a day is an exact instant, not a day count for a clock time.
  const days = parseReminderWithNow("in 2.5 days rapat", options);
  assert.equal(days.draft.scheduledAt, "2026-05-24T06:00:00.000Z");

  // A comma that separates words is not a decimal point.
  assert.equal(parseReminderWithNow("beli 2, 3 jam lagi", options).draft.title, "beli 2");
});

// --- Dotted clock times (`jam 7.30`) ---
// `jam 7.30` fired at 07:00, `7.30pm` at 18:00 ("30pm"), and `besok 7.30 malam`
// two days out at 06:00 ("30 malam").

test("a dot separates hours from minutes where the number is marked as a time", () => {
  const cases = [
    ["besok jam 7.30 rapat", "2026-05-23T00:30:00.000Z"],
    ["jam 19.00 rapat", "2026-05-22T12:00:00.000Z"],
    ["besok 7.30 malam rapat", "2026-05-23T12:30:00.000Z"],
    ["rapat 7.30pm", "2026-05-22T12:30:00.000Z"],
    ["besok pukul 19.30 rapat", "2026-05-23T12:30:00.000Z"],
  ];
  for (const [input, scheduledAt] of cases) {
    const result = parseReminderWithNow(input, options);
    assert.equal(result.draft.scheduledAt, scheduledAt, input);
    assert.equal(result.draft.title, "rapat", input);
  }
});

test("a bare dotted number is not a time", () => {
  const result = parseReminderWithNow("versi 2.10 rilis besok jam 9", options);
  assert.equal(result.draft.title, "versi 2.10 rilis");
  assert.equal(result.draft.scheduledAt, "2026-05-23T02:00:00.000Z");
});
