# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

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