# Changelog

## 2.0.0 — 2026-12-31

auditcode 2.0 is the flagship code-audit and bug-hunting release.

### Added

- Provider picker for Antigravity, Google AI Studio, Claude, ChatGPT / Codex, Grok, and custom APIs
- Interactive ACP sessions for Antigravity (`agy acp`), Codex, and Grok, rendered in the original session view
- Per-model routing: ACP models use the matching official agent; every other model uses the native auditcode loop
- Model picker groups Antigravity, Codex, and Grok apart from native models
- `auditcode audit` maps a repository, runs local checks, and exports Markdown, JSON, or SARIF
- Black auditcode theme, wordmark, and `AUDITCODE_*` configuration with `.auditcode` paths

### Changed

- Product version is 2.0.0
- Native agent identity is auditcode
- ACP replies, tool calls, plans, and permission prompts use the stock session UI

### Fixed

- Streamed ACP replies no longer append a false empty-reply line
- Selecting a non-ACP model no longer stays on the remembered Antigravity route

## 1.1.0 — Smart Contract

Previous release focused on smart-contract audit workflows.
