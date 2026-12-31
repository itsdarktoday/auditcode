# AuditCode

<p align="center">
  <pre align="center">
             █   █                 █     
█▀▀█ █  █ █▀▀█ █ ▀█▀▀ █▀▀▀ █▀▀█ █▀▀█ █▀▀▀
█▄▄█ █  █ █  █ █  █   █    █  █ █  █ █▀▀▀
▀  ▀ ▀▀▀▀ ▀▀▀▀ ▀  ▀▀  ▀▀▀▀ ▀▀▀▀ ▀▀▀▀ ▀▀▀▀
  </pre>
</p>

<p align="center">
  <strong>Autonomous Multi-Agent Web3 & Smart Contract Security Auditing Harness in Your Terminal.</strong><br>
  Specialist Swarm Architecture &bull; Shared Audit State &bull; Foundry & Static Tooling &bull; 20+ LLM Providers
</p>

<p align="center">
  <a href="https://github.com/itsdarktoday/auditcode/releases/latest"><img src="https://img.shields.io/github/v/tag/itsdarktoday/auditcode?style=flat-square&color=red&label=release" alt="Release"></a>
  <a href="https://github.com/itsdarktoday/auditcode/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License"></a>
  <a href="https://github.com/itsdarktoday/auditcode"><img src="https://img.shields.io/github/stars/itsdarktoday/auditcode?style=flat-square" alt="Stars"></a>
</p>

---

**AuditCode** is an autonomous smart contract security auditing harness built for your terminal. Point it at a Solidity, Vyper, Foundry, or Solana/Anchor codebase and it parses ASTs, inspects storage layouts, dispatches a swarm of 14 specialized auditing agents, runs automated static tools (Slither, Mythril), writes executable Foundry PoC exploits, and generates institutional-grade audit reports — exactly how a top-tier human auditor team operates.

Hard-forked from [OpenCode](https://github.com/anomalyco/opencode) and [PentestCode](https://github.com/s0ld13rr/pentestcode), stripped of web2 pentesting abstractions and re-engineered from the ground up for Web3 security and smart contract auditing. Created and maintained by **[itsdarktoday](https://github.com/itsdarktoday)** and **[0xscarfac3](https://github.com/0xscarfac3)**.

> **v1.1.0 Ready** — Battle-tested on EVM protocols, DeFi vaults, and competitive audit contests (Code4rena, Sherlock, Cantina, Immunefi, Hackenproof). [File an issue](https://github.com/itsdarktoday/auditcode/issues) to report feedback or contribute.

---

## ⚡ What it does

One command in, an institutional-grade smart contract audit out:

```
you: "audit the smart contracts in this repo, focus on vault inflation and oracle manipulation"
```

| Stage | What the agent swarm does |
|:---|:---|
| **1. Scope Recon** | `contract_inspect` parses AST, extracts public/external functions, SLOC, compiler versions, inheritance trees, and proxy architectures into durable state. |
| **2. Static Analysis** | `slither_parse` & `mythril_parse` run Slither detectors and Mythril symbolic execution, auto-triaging findings into severity buckets. Aderyn is retired and used only if already installed. |
| **3. Threat Modeling** | `invariant_agent` drafts formal accounting invariants (`totalAssets >= totalSupply`), while `access_control` maps the Protocol Access Control Matrix. |
| **4. Deep Multi-Agent Audit** | 10 specialized subagents review in parallel: `math_precision` checks rounding/scaling, `economic_security` analyzes flashloans/oracles, `reentrancy` checks cross-contract flows, `periphery_agent` validates ERC standard compliance. |
| **5. 4-Gate Quality Filter** | `critic` runs all candidate findings through 4 strict verification gates (Reachability, Control Flow, Financial Impact, Minimal Fix) to purge false positives. |
| **6. PoC Verification** | `poc_dev` writes runnable Foundry test suites (`foundry_test`) with `-vvvv` execution traces to mathematically prove exploitability. |
| **7. Final Synthesis** | `reporter` generates comprehensive Markdown & JSON audit reports with executive summaries, CVSS scores, root causes, and diff remediation. |

---

## 📦 Install

Install [Bun](https://bun.sh), then clone this repository.

macOS and Linux:

```bash
curl -fsSL https://bun.sh/install | bash
```

Windows PowerShell:

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

Then, on macOS, Linux, and Windows:

```bash
git clone https://github.com/itsdarktoday/auditcode.git
cd auditcode
bun install
bun link
```

`bun link` puts `auditcode` on your PATH. Open a new terminal if the command is not found, and make sure Bun's global bin directory is on PATH (`~/.bun/bin` on macOS and Linux).

---

## 🚀 Quick Start

```bash
auditcode auth login          # Connect your AI provider (Anthropic, OpenAI, DeepSeek, etc.)
auditcode                     # Launch interactive full-screen TUI audit dashboard
auditcode /path/to/contracts  # Open a specific smart contract workspace
auditcode run "Audit Vault.sol for rounding errors and first-depositor attacks" # Headless one-shot
```

Works with 20+ LLM providers via [ai-sdk](https://github.com/vercel/ai) — Anthropic Claude 3.7 / 3.5 Sonnet, OpenAI GPT-4o / o3, DeepSeek-V3 / R1, Google Gemini 2.0 Pro, AWS Bedrock, Ollama, and local models.

---

## What's new in 2.0

- **Providers.** Google Antigravity through the official ACP server (`agy acp`) after `agy login`. ChatGPT through the official Codex ACP adapter. Grok through `grok agent stdio` after `grok login`. API keys remain available for Google AI Studio, Anthropic, OpenAI, xAI, and any OpenAI-compatible endpoint. Run `auditcode setup` to choose a route. See [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **Per-model routing.** The model picker groups Antigravity, Codex, and Grok separately from native models. Each prompt follows the selected model. Switching models mid-session switches the route on the next prompt.
- **Audit exports.** `auditcode audit .` maps the repository, runs local checks, and writes severity-ranked findings with `file:line`. Export Markdown, JSON, or SARIF with `auditcode audit . --format sarif --out report.sarif`.
- **Config.** New settings use `AUDITCODE_*` and `.auditcode`. Older `.opencode` directories, `opencode.json`, and matching `OPENCODE_*` names are still read.

---

## 🧠 How It Works: The Swarm Architecture

AuditCode replaces single-prompt LLM hallucinations with a **specialized multi-agent swarm** and a **persistent shared audit memory**.

```
                              ┌───────────────────────────┐
                              │      User / Auditor       │
                              └─────────────┬─────────────┘
                                            │
                              ┌─────────────▼─────────────┐
                              │    audit (Lead Auditor)   │
                              └─────────────┬─────────────┘
                                            │
     ┌──────────────────┬───────────────────┼───────────────────┬──────────────────┐
     │                  │                   │                   │                  │
┌────▼────┐        ┌────▼────┐         ┌────▼────┐         ┌────▼────┐        ┌────▼────┐
│  recon  │        │ static  │         │invariant│         │ 10 Deep │        │ critic  │
│  agent  │        │ analyst │         │  agent  │         │Auditors │        │ & poc   │
└─────────┘        └─────────┘         └─────────┘         └────┬────┘        └─────────┘
                                                                │
             ┌──────────────────┬───────────────────┬───────────┴───────┬──────────────────┐
             │                  │                   │                   │                  │
      ┌──────▼──────┐    ┌──────▼──────┐     ┌──────▼──────┐     ┌──────▼──────┐    ┌──────▼──────┐
      │math_precis'n│    │access_contrl│     │economic_defi│     │ reentrancy  │    │solana_analys│
      └─────────────┘    └─────────────┘     └─────────────┘     └─────────────┘    └─────────────┘
```

### The 14 Specialized Web3 Agents:

1. **`audit`** *(Lead Coordinator)* — Orchestrates the 6-phase audit lifecycle, dispatches specialist agents, manages quality gates, and synthesizes findings.
2. **`recon`** *(Architecture & Scope)* — Maps protocol contracts, inheritance trees, proxy patterns, entry points, and SLOC metrics.
3. **`static_analyst`** *(Automated Tooling)* — Runs and triages Slither and Mythril into normalized findings. Aderyn is legacy and optional.
4. **`math_precision`** *(Arithmetic & Precision)* — Division-before-multiplication, rounding direction inversion, 1e18 scaling, vault share inflation.
5. **`access_control`** *(Auth & Governance)* — Uninitialized proxies (`_disableInitializers`), missing access modifiers, signature replay/malleability, timelocks.
6. **`economic_security`** *(DeFi & Oracles)* — Flash loan exploits, AMM spot-price manipulation, MEV sandwiching, Chainlink stale price feeds & sequencer uptime.
7. **`reentrancy`** *(Execution Flow)* — Read-only reentrancy on view functions, cross-contract/cross-function reentrancy, ERC777/1155 hooks, transient storage.
8. **`invariant_agent`** *(Properties & Fuzzing)* — Formulates protocol accounting invariants (`totalAssets >= totalSupply`) and fuzzing properties for Echidna/Foundry.
9. **`periphery_agent`** *(Token Standards)* — Non-standard ERC20 quirks (USDT missing return, fee-on-transfer, rebasing), ERC4626 standard deviations.
10. **`boundary_agent`** *(Edge Cases)* — Zero-value transfers, `type(uint256).max` limits, off-by-one errors, first-depositor griefing, pause state deadlock.
11. **`poc_dev`** *(Exploit Developer)* — Writes and executes executable Foundry test files (`test_Exploit()`) to prove vulnerabilities with `-vvvv` traces.
12. **`solana_analyst`** *(Solana & Anchor)* — Missing signer checks, PDA bump seed collisions, duplicate mutable accounts, account re-initialization.
13. **`critic`** *(Quality Gatekeeper)* — Applies the 4-Gate Filter (Reachability, Control Flow, Financial Impact, Fix Validation) to eliminate false positives.
14. **`reporter`** *(Report Synthesizer)* — Compiles professional Markdown and JSON audit deliverables.

---

## 💾 Shared Audit State

Every agent writes to and reads from a persistent, structured **Audit State** (`~/.auditcode/engagements/<name>/`):

- **In-Scope Contracts** — Name, path, compiler version, proxy pattern, SLOC, functions, modifiers, custom errors.
- **Protocol Invariants** — Accounting invariants, solvency rules, and formal property definitions.
- **Actor Access Control Matrix** — Roles, privileged functions, timelock delays, multisig thresholds.
- **Vulnerabilities** — Categorized by severity (🔴 Critical, 🟠 High, 🟡 Medium, 🔵 Low, ⚪ Gas, ℹ️ Info), status (`suspected`, `confirmed`, `poc_verified`, `false_positive`), CVSS, root cause, and unified diff fixes.
- **PoC Test Suite** — Executable Foundry test files, command triggers, and verified gas/execution traces.

State survives sessions: pause, resume, or export reports anytime without losing context.

---

## 🛠️ Specialized Web3 Tools

| Tool | Purpose |
|:---|:---|
| [`contract_inspect`](file:///packages/opencode/src/tool/contract-inspect.ts) | AST parsing, SLOC counting, public/external function extraction, proxy detection |
| [`slither_parse`](file:///packages/opencode/src/tool/slither-parse.ts) | Runs Slither and automatically converts JSON detector findings into typed audit state |
| [`mythril_parse`](file:///packages/opencode/src/tool/mythril-parse.ts) | Runs Mythril symbolic execution (`myth analyze -o jsonv2`) and populates the vulnerability ledger |
| [`aderyn_parse`](file:///packages/opencode/src/tool/aderyn-parse.ts) | Legacy optional Aderyn parser. Aderyn is retired; skipped with a note if `aderyn` is not already installed |
| [`foundry_test`](file:///packages/opencode/src/tool/foundry-test.ts) | Executes `forge test` with `-vvvv` traces, gas profiling, and auto-verifies PoCs |
| [`invariant_test`](file:///packages/opencode/src/tool/invariant-test.ts) | Synthesizes formal Foundry invariant test suites, executes deep fuzzing, and tracks broken invariant counterexamples |
| [`fork_simulate`](file:///packages/opencode/src/tool/fork-simulate.ts) | Simulates live chain state via Anvil/Forge RPC and runs the 8-vector 'Weird ERC20' token hazard matrix |
| [`debate_run`](file:///packages/opencode/src/tool/debate-run.ts) | Runs adversarial Red Team vs. Blue Team self-play debate with Ground Truth Foundry Arbiter verification |
| [`taint_analyze`](file:///packages/opencode/src/tool/taint-analyze.ts) | Performs semantic call-graph & storage slot taint analysis, tracing user sources to sensitive sinks and detecting Read-Only Reentrancy & CEI hazards |
| [`storage_layout`](file:///packages/opencode/src/tool/storage-layout.ts) | Inspects EVM storage slot packing and flags missing `__gap` storage collisions |
| [`signature_lookup`](file:///packages/opencode/src/tool/signature-lookup.ts) | Resolves 4-byte selectors (`0xa9059cbb`) and event topics via OpenChain database |
| [`erc_validate`](file:///packages/opencode/src/tool/erc-validate.ts) | Validates ERC20, ERC721, ERC1155, and ERC4626 compliance and inflation hazards |
| [`phase_control`](file:///packages/opencode/src/tool/phase-control.ts) | Manages 6 audit phases with strict quality transition gates |
| [`report_gen`](file:///packages/opencode/src/tool/report-gen.ts) | Exports Markdown, JSON, Sherlock, Code4rena, Immunefi, and HackenProof audit reports |
| [`state_query`](file:///packages/opencode/src/tool/state-query.ts) | Reads contracts, invariants, actor roles, PoCs, and findings |
| [`state_update`](file:///packages/opencode/src/tool/state-update.ts) | Records mutations and critic verdicts in atomic transactions |

Mythril is optional. Install it with `pip install mythril`, or run `docker run --rm -v "$(pwd):/tmp" mythril/myth analyze /tmp/Contract.sol -o jsonv2`. If `myth` is missing, `mythril_parse` skips with a note.

---

## 📚 Curated Web3 Security Skills (`skills/`)

AuditCode includes 19 curated knowledge packs loaded dynamically on demand:

- **6 Phase Checklists**: `01_scope_recon`, `02_static_analysis`, `03_threat_modeling`, `04_deep_audit`, `05_poc_verification`, `06_reporting`.
- **8 Vulnerability Deep Dives**: `reentrancy`, `oracle_manipulation`, `erc4626_vaults`, `math_precision`, `access_control`, `signatures`, `upgradeability`, `solana_security`.
- **5 Protocol Playbooks**: `defi_lending`, `amm_dex`, `erc4626_vault_audit`, `bridge_crosschain`, `solana_anchor_audit`.

---

## 🎯 Slash Commands & Modes

Control your live audit session with interactive slash commands:

| Command | Description |
|:---|:---|
| `/status` | Live audit dashboard — in-scope contracts, SLOC, findings severity breakdown, active phase |
| `/contracts` | Table of all in-scope smart contracts, proxy patterns, and compiler settings |
| `/vulns` | Vulnerabilities categorized by severity with PoC verification status |
| `/invariants` | Protocol accounting and state machine invariants |
| `/actors` | Protocol Access Control Matrix (roles, privileged functions, timelocks) |
| `/poc` | Registered Foundry PoC test cases and execution traces |
| `/slither [path]` | Run Slither static analysis and ingest findings into state |
| `/mythril [path]` | Run Mythril symbolic analysis and ingest findings into state |
| `/aderyn` | Legacy: ingest Aderyn findings only if `aderyn` is already installed |
| `/taint [contract]` | Semantic call-graph & storage slot taint analysis (CEI violations & Read-Only Reentrancy) |
| `/debate [finding\|contract]` | Run adversarial Red Team vs. Blue Team debate on a finding (e.g. `/debate 1`) or contract |
| `/red` | Open interactive model picker for Agent Red (Attacker) |
| `/blue` | Open interactive model picker for Agent Blue (Defender) |
| `/forge [test]` | Execute Foundry PoC test suite with trace capture |
| `/phase [next|name]` | Phase manager with automated quality gates |
| `/report [path]` | Export final institutional audit report (Markdown, Sherlock, Code4rena, Immunefi, HackenProof) |

---

## ⚔️ Adversarial Red Team vs. Blue Team Self-Play Debate

To eliminate LLM confirmation bias, AuditCode pits two adversarial subagents against each other:

1. **🔴 Agent Red (Attacker)**: Assumes unlimited flash loans, arbitrary transaction reordering, and external caller freedom. Constructs end-to-end exploit traces and Foundry PoCs to prove candidate findings.
2. **🔵 Agent Blue (Protocol Defense)**: Ruthlessly inspects the codebase to disprove the finding. Cites revert guards, modifiers (`nonReentrant`, `onlyOwner`), require checks, and EVM math to refute false positives.
3. **⚖️ Ground Truth Foundry Arbiter**: When both models dead-lock or disagree, AuditCode synthesizes a minimal test case and executes `forge test` against the actual contract. An EVM revert proves the defense held; an EVM pass certifies the finding as `poc_verified` with 99% confidence.

### Model Selection:
Configure models dynamically using TUI commands `/red` and `/blue`, or in `.auditcode/auditcode.jsonc`:

```jsonc
{
  "$schema": "https://auditcode.ai/schema.json",
  "provider": {
    "anthropic": { "model": "claude-3-7-sonnet-latest" },
    "openai": { "model": "o3-mini" }
  },
  "agent": {
    "red_team": {
      "model": "anthropic/claude-3-7-sonnet"
    },
    "blue_team": {
      "model": "openai/o3-mini"
    }
  }
}
```

---

## 🔬 Semantic Call-Graph & Storage Slot Taint Analysis (AST + IR)

Feeding thousands of lines of raw Solidity into an LLM exhausts token budgets and obscures cross-contract execution invariants. AuditCode applies **deep static taint tracking and storage slot call-graph extraction** before code reaches the LLM:

- **Sources**: User-controlled inputs (`msg.sender`, `msg.value`, `tx.origin`, function parameters).
- **Sanitizers**: State guards (`require`, `assert`, `if (...) revert`, and access modifiers `onlyOwner`, `nonReentrant`).
- **Sinks**: Asset transfers (`safeTransfer`, `.call{value: ...}`), state slot writes (`balanceOf[x] = ...`), and privileged instructions (`delegatecall`, `selfdestruct`).
- **Storage Desynchronization & Read-Only Reentrancy**: Automatically tracks the chronological sequence of `[READ]`, `[EXTERNAL CALL]`, and `[WRITE]` operations. Flags whenever:
  1. A function writes to storage slot $S$ *after* an external callback (**Checks-Effects-Interactions violation**).
  2. A view/oracle function (e.g. `getExchangeRate()`, `getVirtualPrice()`) reads slot $S$ without a reentrancy lock while a mutator function modifies slot $S$ across external calls (**Read-Only Reentrancy hazard**).
- **Token Compression**: Slices contracts down to structured execution flows, reducing context consumption by **$5\times$** while boosting reasoning accuracy by **$10\times$**.

Trigger analysis anytime using:
```bash
/taint src/Vault.sol
```

---

## 🤝 Contributing

Contributions, bug reports, and new Web3 skills are welcome! If you encounter an issue or want to contribute a new vulnerability detector:

1. Open an issue on GitHub: [https://github.com/itsdarktoday/auditcode/issues](https://github.com/itsdarktoday/auditcode/issues)
2. Submit PRs following conventional commits (`feat:`, `fix:`, `refactor:`, `test:`)
3. Test locally using `bun typecheck` and `bun test`

---

## 📄 License

MIT License &copy; 2026 **[itsdarktoday](https://github.com/itsdarktoday)** & **[0xscarfac3](https://github.com/0xscarfac3)**. See [LICENSE](LICENSE) for details.

---

<p align="center">
  Crafted with &hearts; for the Web3 security community by <a href="https://github.com/itsdarktoday">itsdarktoday</a> &amp; <a href="https://github.com/0xscarfac3">0xscarfac3</a> &bull; Hard fork of OpenCode
</p>
