# auditcode

<p align="center">
  <pre>
▄▀█ █ █ █▀▄ █ ▀█▀   █▀▀ █▀█ █▀▄ █▀▀
█▀█ █ █ █ █ █  █    █   █ █ █ █ █▀▀
▀ ▀ ▀▀▀ ▀▀  ▀  ▀    ▀▀▀ ▀▀▀ ▀▀  ▀▀▀
  </pre>
</p>

<p align="center">
  <strong>Flagship AI code-audit and bug-hunting agent.</strong><br>
  Map the repository · run the checks that are installed · rank findings · export the report
</p>

auditcode is a terminal agent for reviewing ordinary application repositories and Web3 codebases. It maps the code, runs available static checks, and records severity-ranked findings with `file:line`, repro notes, and a suggested fix. Version 2.0 keeps the original session interface and adds provider routing that follows the model you actually select.

## Features

**Audit mode**

- Repository mapping: languages, manifests, entry points, and size
- Local static checks, plus Semgrep and `npm audit` when those tools are installed
- Severity-ranked findings with `file:line`
- Export to Markdown, JSON, or SARIF 2.1.0
- Smart-contract review tools remain available for Foundry, Hardhat, Anchor, and related projects

**Providers**

- Google Antigravity through the official ACP server: `agy acp`
- ChatGPT through the official Codex ACP adapter
- Grok through `grok agent stdio`
- API keys for Google AI Studio, Anthropic, OpenAI, xAI, or any OpenAI-compatible endpoint

The model picker groups Antigravity, Codex, and Grok separately from auditcode's native models. Each prompt follows the selected model. An Antigravity model uses `agy`. A native or API-key model uses auditcode's own agent loop. Switching models mid-session switches the route on the next prompt.

**Terminal interface**

The session view is the original chat layout: markdown replies, tool calls, diffs, permission prompts, sidebar, and prompt box. The default theme is black, with the auditcode wordmark and brass highlights.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/itsdarktoday/auditcode/main/install.sh | bash
```

From source, with [Bun](https://bun.sh) 1.3.14:

```bash
git clone https://github.com/itsdarktoday/auditcode.git
cd auditcode
bun install
bun run --cwd packages/opencode --conditions=browser src/index.ts --help
```

## Quick start

```bash
auditcode setup          # choose a provider
auditcode                # open the TUI
auditcode audit .        # map the repo and write findings
auditcode audit . --format sarif --out report.sarif
```

For Antigravity, install the official CLI and sign in there. auditcode launches the unmodified `agy` binary and never reads its tokens.

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
agy login
auditcode setup
```

## Providers

Read [docs/PROVIDERS.md](docs/PROVIDERS.md) before connecting a subscription route. auditcode does not reuse another product's OAuth client or stored tokens.

| Route | How it connects |
| --- | --- |
| Google Antigravity | Official `agy acp` after `agy login` |
| ChatGPT / Codex | Official Codex ACP adapter, or an OpenAI API key |
| Grok | `grok agent stdio` after `grok login`, or an xAI API key |
| Google AI Studio | Gemini API key for the native audit agent |
| Claude | Anthropic API key. Claude.ai subscription login is not offered |
| Custom API | Any OpenAI-compatible endpoint |

## Configuration

- Config directory: `~/.config/auditcode`, with project files in `.auditcode`
- Older `.opencode` directories and `opencode.json` files are still read
- Environment variables use the `AUDITCODE_*` prefix. Matching `OPENCODE_*` names remain accepted for compatibility
- Provider choice is stored in `~/.config/auditcode/route.json`

## License

MIT. See [LICENSE](LICENSE). The notice records the upstream OpenCode MIT origin required by that license. Product surfaces use the auditcode name.
