# auditcode

<p align="center">
  <pre>
▄▀█ █ █ █▀▄ █ ▀█▀   █▀▀ █▀█ █▀▄ █▀▀
█▀█ █ █ █ █ █  █    █   █ █ █ █ █▀▀
▀ ▀ ▀▀▀ ▀▀  ▀  ▀    ▀▀▀ ▀▀▀ ▀▀  ▀▀▀
  </pre>
</p>

<p align="center">
  <strong>A terminal agent for code audit and bug hunting.</strong><br>
  Repository mapping · multi-pass review · severity-ranked findings · Markdown / JSON / SARIF
</p>

auditcode reviews a repository the way a careful auditor does: map the code, run the scanners that are actually installed, record findings with file and line, and export a report. It also keeps the smart-contract tooling from the earlier AuditCode releases.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/itsdarktoday/auditcode/main/install.sh | bash
```

From source:

```bash
git clone https://github.com/itsdarktoday/auditcode.git
cd auditcode
bun install
bun run --cwd packages/opencode --conditions=browser src/index.ts --help
```

## First run

```bash
auditcode setup
```

The picker offers:

- **Google Antigravity** — primary Google option, through the official ACP agent (`agy acp`)
- **Google AI Studio** — Gemini API key for the native audit agent
- **Claude** — Anthropic API key
- **ChatGPT / Codex** — official Codex ACP adapter, or an OpenAI API key
- **Grok** — official `grok agent stdio`, or an xAI API key
- **Custom API** — any OpenAI-compatible endpoint

Read [docs/PROVIDERS.md](docs/PROVIDERS.md) for the terms basis of each route. auditcode never reuses another product's OAuth client or tokens.

## Use

```bash
auditcode                     # interactive TUI
auditcode /path/to/project
auditcode audit .             # local map + static findings
auditcode audit . --format sarif --out report.sarif
auditcode run "Audit this repository for auth and injection bugs"
```

In the TUI, `/connect` changes provider, `/status` shows audit state, and the sidebar lists current findings.

## Reports

Findings include severity, `file:line`, description, repro notes, and a suggested fix. Export Markdown, JSON, or SARIF 2.1.0.

## License

MIT. See [LICENSE](LICENSE). The notice records the upstream OpenCode MIT origin required by that license. Product surfaces use the auditcode name.
