# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-11-04

Notifications for events that need the user, not just finished turns.

### Added

- **`🔐 等待你确认`** on `approval/asked`: tool-approval / sandbox-escalation requests
  now push a card with the tool name and the reason, so you can act without staring
  at the window. Deduplicated per approval id.
- **`❓ 等待你回答`** when the agent calls `ask_user_question`: the card carries the
  question text (first question, or “N 个问题待回答”).
- **`⛔ 目标受阻`** when a goal enters `blocked` (opt-in via `notifyGoalBlocked`),
  with the block reason.
- New config fields `notifyApprovals` / `notifyUserQuestions` / `notifyGoalBlocked`
  plus three toggles in the settings page. Action pings ignore `minDurationMs` and
  the subagent filter — a subagent approval still needs a human.
- 12 more tests (77 total).

## [0.1.1] — 2026-11-04

Hosted-API hardening, so a DSH upgrade degrades loudly instead of silently.

### Added

- **Config-save fallback**: when `configEditor` is missing or its `edit()` signature
  changes, the settings page now writes the override row straight into the profile
  `cordis.patch.yml` (atomic replace, managed block, user comments untouched) instead
  of failing.
- **Compat self-check**: on mount the plugin logs (and serves in `/api/state`) which
  optional services are present, the Node version, the event it listens to, the
  chosen save mode and the patch path — one line is enough to diagnose an upgrade.
- `describe()` now also accepts `reason.type`, so a future payload rename keeps
  notifications flowing instead of failing silently.
- 14 more tests (65 total) covering the fallback writer, save-mode reporting,
  future-shaped `turn/end` payloads and sessions without metadata.

### Fixed

- Test helpers now drop keep-alive sockets before closing the mock webhook, so the
  suite cannot hang on Windows.

## [0.1.0] — 2026-11-04

First public release.

### Added

- Feishu (Lark) group-bot notification on session `turn/end`, with per-outcome
  styling for `completed`, `error`, `blocked`, `aborted`, `max-tokens`,
  `interrupted` and `forked`.
- Interactive card and plain-text message formats: project, task, duration,
  tool-call count, final-answer excerpt, session id and working directory.
- Built-in web settings page (`/plugins/feishu-notify`): webhook editing, event
  selection, live test card, send log, token-protected writes on loopback only.
- Persistence through DSH `configEditor`, so saves land in the profile patch and
  hot-reload without restarting the app.
- HMAC-SHA256 request signing for bots with 签名校验 enabled.
- Root-session filtering (subagent turns are skipped by default),
  `minDurationMs` throttling and per-request timeout.
- Standard DSH bundle packaging (`dsh.bundle.patch`) so the plugin can be
  installed from npm or a `link:`/`file:` path.
- 51 unit and integration tests on `node:test`, including a loopback mock
  webhook; no network or credentials required.