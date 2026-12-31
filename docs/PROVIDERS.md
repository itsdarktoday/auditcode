# Provider routes and terms

This note records how auditcode connects to model providers, and the public terms those routes rely on. It is not legal advice. Provider terms change; check the linked pages before relying on a route.

auditcode never extracts, copies, or reuses another product's OAuth client or tokens. Official agents keep their own sign-in stores.

## Google Antigravity (primary Google option)

**What it is.** Google ships an official Agent Client Protocol server:

- Antigravity CLI: `agy acp` (verified locally against Antigravity CLI 1.6.7; `initialize` returns `Antigravity ACP Server`)
- ACP Registry entry `antigravity-acp` version 1.6.2, published by Google LLC: [registry agent.json](https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json)
- Registry launch command: `./antigravity acp --process-per-session`
- Official docs: [Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/) — “Any ACP client can launch Antigravity CLI”
- Zed listing: [Google Antigravity ACP agent](https://zed.dev/acp/agent/antigravity-acp)
- T3 Code integration: [providers-antigravity.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-antigravity.md) and [AntigravityAcpSupport.ts](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/provider/acp/AntigravityAcpSupport.ts)

**How auditcode uses it.** auditcode resolves `agy` or `antigravity` on `PATH`, launches the unmodified binary as `acp --process-per-session`, and speaks ACP over stdio. Sign-in stays inside Antigravity (`agy login` or `agy acp --login`). auditcode does not read `~/.gemini` credential stores and does not reuse Antigravity's OAuth client.

**Terms basis.**

- [Google Antigravity Additional Terms §6](https://antigravity.google/terms/) forbids using Antigravity entitlements or OAuth tokens directly in third-party software, modifying the runtime, or turning the harness into a raw model proxy. The same section permits running the unmodified harness through supported interfaces, including wrapping it with a third-party UI via the agent client protocol.
- Official ACP docs invite any ACP client to launch `agy acp`.
- Google staff guidance on [antigravity-cli#1493](https://github.com/google-antigravity/antigravity-cli/issues/1493) draws a further consumer-plan line: an interactive ACP UI driven by a human is allowed; using `agy acp` as a backend worker inside a third-party autonomous harness is not permitted on consumer Google sign-in (`oauth-personal`). API-key and Agent Platform auth are the staff-recommended routes for a personal harness.

auditcode therefore treats Antigravity as an official ACP agent, not as a token source. Interactive sessions stay user-driven. The native auditcode agent loop uses API keys unless you separately run the official Antigravity agent.

Gemini CLI is not offered.

## Google AI Studio

**What it is.** A Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey), used by the native auditcode agent.

**Terms basis.** Gemini API use is governed by the [Gemini API terms](https://ai.google.dev/gemini-api/terms). This is the working Gemini path for auditcode's own audit loop.

## Claude

**What it is.** An Anthropic API key for the native auditcode agent.

**What it is not.** auditcode does not offer Claude.ai / Claude Pro / Max subscription login.

**Terms basis.** [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): OAuth is intended for Claude Code and native Anthropic applications. Anthropic does not permit third-party developers to offer Claude.ai login or to route Free, Pro, Max, or Ultra credentials on behalf of users. Third-party products should use API key authentication.

## ChatGPT / Codex

**What it is.** The official ACP adapter [`@agentclientprotocol/codex-acp`](https://github.com/agentclientprotocol/codex-acp), which starts Codex and keeps ChatGPT sign-in inside Codex. An OpenAI API key remains available for the native agent.

**Terms basis.**

- OpenAI documents Codex app-server authentication for local and open-source applications, and says commercial or hosted services need [Sign in with ChatGPT](https://developers.openai.com/codex/app-server).
- [Sign in with ChatGPT](https://learn.chatgpt.com/docs/sign-in-with-chatgpt) lists open-source integrations separately from commercial partners.
- auditcode launches the official adapter and does not implement its own ChatGPT OAuth client.

## Grok

**What it is.** Official Grok Build ACP: `grok agent stdio`, after the user runs `grok login`. An xAI API key remains available.

**Terms basis.**

- Official docs: [Headless & scripting / ACP](https://docs.grok.com/build/cli/headless-scripting) and [agent mode](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/15-agent-mode.md) describe ACP for IDEs, SDKs, and custom apps.
- auditcode launches the official CLI and does not reuse Grok's OAuth client id or read `~/.grok/auth.json`.

## Custom API

Any OpenAI-compatible endpoint, plus Anthropic, Google AI Studio, or xAI keys, with a base URL and model id. This is ordinary API-key use billed to the key owner.

## What auditcode will not do

- Reuse Gemini CLI, Antigravity, Codex, Claude, or Grok OAuth clients
- Read or proxy another agent's stored tokens
- Present a subscription login that the provider's published terms reserve for first-party apps
