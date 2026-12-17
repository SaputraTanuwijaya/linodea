<p align="center">
  <img src=".github/readme/banner.webp" width="720" alt="Linodea. Source-available, Windows, free. Capture a reminder without leaving your work. Ctrl + Alt + Shift + Space.">
</p>

<p align="center">
  <a href="https://github.com/SaputraTanuwijaya/linodea/releases/latest"><img src="https://img.shields.io/github/v/release/SaputraTanuwijaya/linodea?label=release&color=7c4dff" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/reads-English%20%2B%20Bahasa%20Indonesia-c13ea6" alt="Reads English and Bahasa Indonesia">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-f56a2c" alt="License: PolyForm Noncommercial 1.0.0"></a>
</p>

<p align="center"><b>A reminder app you never have to switch to.</b></p>

<p align="center">Press a shortcut, type the reminder the way you'd say it, press Enter.<br>It's saved, and you never left what you were doing.</p>

<p align="center">
  <a href="https://github.com/SaputraTanuwijaya/linodea/releases/latest">Download</a> ·
  <a href="https://linodea.app/">Website</a> ·
  <a href="https://linodea.app/#demo">Watch the video</a> ·
  <a href="#support">Support</a>
</p>

<p align="center">
  <a href="https://linodea.app/#demo"><img src=".github/readme/capture.webp" width="800" alt="Typing 'call mom 7pm' into Linodea's capture bar over an email draft. The stopwatch stops at 2.20 seconds, and the email typing carries on."></a>
  <br>
  <sub>A still from the promo video, where the typing is animated at a steady pace. Click to watch the whole video, with sound.</sub>
</p>

## How it works

1. Press <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> anywhere. A small capture bar appears over whatever you're doing.
2. Type the reminder like a sentence. The line under it shows the date and time Linodea understood, as you type.
3. Press <kbd>Enter</kbd>. The bar disappears and you're back where you were.

When it's due, Linodea opens its own alert window with **Done** and **Snooze** and a ping. It stays on top, and because it isn't a Windows notification, Focus Assist can't swallow it. You can also get a heads-up before the due time, and choose how hard the alert tries to get your attention: **Subtle**, **Normal** or **Insistent**.

## Type it the way you'd say it

| You type | Linodea saves |
| --- | --- |
| `call mom 7pm` | **call mom**, at the next 7:00 PM |
| `besok jam 7 pagi kirim laporan` | **kirim laporan**, tomorrow at 7:00 AM |
| `tomorow 9am call the dentist` | **call the dentist**, tomorrow at 9:00 AM, and it tells you it read *tomorow* as *tomorrow* |
| `pick up the laundry in 2 hours` | **pick up the laundry**, two hours from now |
| `lusa jam 3 sore rapat` | **rapat**, the day after tomorrow at 3:00 PM |
| `tiap hari jam 8 minum obat` | **minum obat**, every day at 8:00 AM |
| `every monday 9am weekly report` | **weekly report**, every Monday at 9:00 AM |
| `tomorrow 2pm team standup #work` | **team standup**, tomorrow at 2:00 PM, tagged **#work** |

The parser is rule-based and runs on your PC, with no AI and no network. If it can't find a time, the bar says so instead of guessing. The full list of what it reads is in [`packages/parser`](packages/parser/README.md).

## Chains: Linear + nodes

The name is short for **Linear + Nodes**. A reminder can have a prep step before it and a follow-up after it:

```txt
[Prep] -> [Main reminder] -> [Follow-up]
```

Type `/link`, pick the reminder it belongs to, and give the time relative to it. For a flight at 9:00 AM, `print boarding pass 90m before` becomes the prep at 7:30 AM, and `check in to hotel 3h after` becomes the follow-up at 12:00 PM. `/chain` shows every chain, grouped by `#tag`.

<p align="center">
  <img src=".github/readme/chains.webp" width="640" alt="The chain view: a #travel chain of print boarding pass, flight to Jakarta and check in to hotel, and a #work group with team standup and a weekly standup.">
</p>

## Commands

Type `/` in the capture bar:

| Command | What it does |
| --- | --- |
| `/countdown` | Keep exact-second timing and show an on-screen countdown. |
| `/recur` | Repeat a reminder, e.g. `every monday 8am` or `every 2 days 9am ×5`. |
| `/link` | Attach to another reminder; the time counts from it (`30m before`, `1 jam after`). |
| `/chain` | Open the chain view. |
| `/list` | Open the reminders list, where each one can be marked done, snoozed, edited or deleted. |
| `/settings` | Theme, language, prealerts, alert presence, launch on startup. |
| `/ai` | Set up the optional AI Assist. |
| `/feedback` | Open the feedback form in your browser. |

## Your reminders stay on your PC

- Reminders live in one SQLite file on your computer. There's no account, no subscription and no server that holds them.
- Linodea goes online for two things only:
  - **Updates.** Shortly after it starts, it checks GitHub for a newer version and downloads it in the background, along with that version's release notes so Settings can show what's new. It asks before restarting to apply it. You can also check by hand in Settings.
  - **AI Assist, only if you turn it on.** It's off by default and uses your own Gemini API key. When it's on, only phrases the local parser couldn't read, or that looked wrong, are sent to Gemini, with the time context needed to resolve them.
- Reminders fire only while Linodea is running. It sits in the tray, and it offers to start with Windows so a restart doesn't silence them.

## Install

1. Download the installer from the [latest release](https://github.com/SaputraTanuwijaya/linodea/releases/latest). It runs on Windows 10 and 11 (64-bit).
2. Windows SmartScreen will warn you, because the installer isn't code-signed yet. Click **More info**, then **Run anyway**. The installer is built by GitHub Actions from this repository's source ([release workflow](.github/workflows/release.yml)), so you can check what you're running or build it yourself.
3. Press <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd>.

## Status

Version 0.1.7, Windows only. Capture, the English and Indonesian parser, prealerts, the alert window, recurring reminders, chains, tags, AI Assist and in-app updates all work today.

In the works: an Android companion, deliberately not sync. The desktop hands a reminder's schedule to the phone once, and the phone's own alarm fires it, even with the PC switched off and the phone offline. No server runs on your behalf at reminder time. The handoff goes over your own network by default; anything else will be opt-in, off by default, and unable to read what it carries.

## What Linodea won't become

- No cloud sync, no account, and no server that holds your reminders.
- No mandatory or bundled AI.
- Not a calendar replacement, a kanban board, or a team workspace.

## Build from source

You need Node.js 22.14+, npm 11.3+ and Rust 1.88 (pinned in `.node-version`, `package.json` and `rust-toolchain.toml`).

```sh
npm install
npm run desktop:dev      # run the app in development
npm run desktop:build    # build the installer
npm run typecheck
npm run test
```

Quit the installed Linodea from the tray first: only one copy runs at a time, so `desktop:dev` exits silently while another is open.

```txt
apps/desktop/       Tauri v2 app: a small Rust shell (tray, global shortcut, alert and
                    timer windows, autostart, the SQLite file) and a React + TypeScript UI
packages/parser/    the English + Indonesian reminder parser (rule-based, no AI)
packages/types/     shared types
packages/config/    shared config
```

Linodea is built with AI assistance. Every release runs an automated test suite and is then tested by hand, by the developer and a small group of beta testers, before it ships. The source is public, so you can judge the code yourself.

## Support

Linodea is free, with every feature included. If it saves you a forgotten call, you can support it on [Ko-fi](https://ko-fi.com/stratsix) or [Saweria](https://saweria.co/stratsix). Bug reports and ideas go to the [feedback form](https://forms.gle/SnJrL1GY1XqnkCqn9) (or type `/feedback`) or a GitHub issue.

## License

Linodea is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may read, build, modify, and share it for any **noncommercial** purpose, including building from source yourself to verify a release; commercial use is reserved to the author. See [`LICENSE`](LICENSE) for the full terms; this note is a summary, not a substitute.

Linodea is built on third-party libraries that keep their own licenses (mostly MIT and Apache-2.0). Their license texts and copyright notices are in [`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt), which also ships inside the installer and opens from Settings → Support → Third-party licenses. Regenerate it with `npm run notices` after changing dependencies (needs [`cargo-about`](https://github.com/EmbarkStudios/cargo-about)).
