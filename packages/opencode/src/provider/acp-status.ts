import { spawnSync } from "node:child_process"
import { resolveLaunch, type AcpAgentID } from "./acp-launch"

export type AgentStatus = {
  id: AcpAgentID
  installed: boolean
  signedIn: boolean | undefined
  detail: string
  command?: string
}

function run(command: string, args: string[]) {
  return spawnSync(command, args, { encoding: "utf8", timeout: 8000 })
}

export function antigravityStatus(): AgentStatus {
  const launch = resolveLaunch("antigravity")
  if (!launch) {
    return {
      id: "antigravity",
      installed: false,
      signedIn: false,
      detail: "Antigravity CLI is not installed. Install it with: curl -fsSL https://antigravity.google/cli/install.sh | bash",
    }
  }
  const status = run(launch.command, ["login", "--status"])
  const signedIn = status.status === 0
  return {
    id: "antigravity",
    installed: true,
    signedIn,
    command: launch.command,
    detail: signedIn
      ? "Antigravity is installed and signed in."
      : "Antigravity is installed but not signed in. Run `agy login` — auditcode never reads its tokens.",
  }
}

export function grokStatus(): AgentStatus {
  const launch = resolveLaunch("grok")
  if (!launch) {
    return {
      id: "grok",
      installed: false,
      signedIn: false,
      detail: "Grok CLI is not installed. Install it from the official xAI CLI, then run `grok login`.",
    }
  }
  const status = run(launch.command, ["models"])
  const text = `${status.stdout ?? ""}\n${status.stderr ?? ""}`.toLowerCase()
  const signedIn = status.status === 0 && !text.includes("not logged") && !text.includes("login")
  return {
    id: "grok",
    installed: true,
    signedIn: status.status === 0 ? signedIn : false,
    command: launch.command,
    detail:
      status.status === 0
        ? "Grok CLI is installed."
        : "Grok CLI is installed. Run `grok login` if the session asks you to sign in.",
  }
}

export function codexStatus(): AgentStatus {
  const launch = resolveLaunch("codex")
  if (!launch) {
    return {
      id: "codex",
      installed: false,
      signedIn: false,
      detail: "Codex ACP adapter is not available. Install Node and run `npx -y @agentclientprotocol/codex-acp`, or install Codex and sign in with `codex login`.",
    }
  }
  return {
    id: "codex",
    installed: true,
    signedIn: undefined,
    command: launch.command,
    detail: "Codex ACP adapter can be launched. ChatGPT sign-in stays inside Codex (`codex login`).",
  }
}

export function statusFor(id: AcpAgentID) {
  if (id === "antigravity") return antigravityStatus()
  if (id === "grok") return grokStatus()
  return codexStatus()
}
