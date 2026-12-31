# auditcode v2.0.0

auditcode 2.0 is a flagship AI code-audit and bug-hunting agent. It reviews application repositories and Web3 codebases from the terminal, ranks findings, and exports a report.

## Highlights

- **Audit mode.** `auditcode audit .` maps the repository, runs local static checks, and includes Semgrep and `npm audit` when those tools are installed. Findings are severity-ranked and include `file:line`. Reports export as Markdown, JSON, or SARIF 2.1.0.
- **Providers.** Antigravity connects through the official ACP server (`agy acp`) after `agy login`. ChatGPT connects through the official Codex ACP adapter. Grok connects through `grok agent stdio` after `grok login`. Google AI Studio, Anthropic, OpenAI, xAI, and custom OpenAI-compatible API keys run on auditcode's native agent.
- **Per-model routing.** The model picker groups Antigravity, Codex, and Grok separately from native models. Each prompt follows the selected model. Switching models mid-session switches the route immediately. A remembered Antigravity choice does not override a native model.
- **Original session view.** ACP sessions use the same chat layout as native sessions: markdown, tool calls, diffs, permission prompts, sidebar, and prompt box. The default theme is black.
- **Sign-in boundary.** Official agents keep their own login. auditcode does not read or reuse their OAuth tokens. See [docs/PROVIDERS.md](PROVIDERS.md).

## Breaking changes and migration from v1.1.0

v1.1.0 was the Smart Contract release. v2.0.0 keeps the audit workflow and changes the product surface.

- The command and product name are `auditcode`.
- New config lives in `~/.config/auditcode` and `.auditcode`. Existing `.opencode` directories and `opencode.json` files are still read.
- New environment variables use `AUDITCODE_*`. Matching `OPENCODE_*` names are still accepted.
- First run opens the provider picker. Run `auditcode setup` to choose again.
- Antigravity, Codex, and Grok subscription use requires the official CLI or adapter. API keys remain available for the native agent.
- Claude remains API-key only. Claude.ai subscription login is not offered.
- Gemini CLI is not offered. Google subscription access goes through Antigravity ACP. Google AI Studio API keys remain the direct Gemini path for the native agent.

## Upgrade

```bash
auditcode --version    # 2.0.0
auditcode setup
auditcode audit .
```

If you use Antigravity:

```bash
agy login
```
