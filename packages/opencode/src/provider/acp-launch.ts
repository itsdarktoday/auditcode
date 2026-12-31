import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export type AcpAgentID = "antigravity" | "codex" | "grok"

export type AcpLaunch = {
  id: AcpAgentID
  command: string
  args: string[]
  source: "path" | "managed" | "mock"
}

function which(bin: string) {
  const result = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" })
  if (result.status !== 0) return
  const found = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  if (found && fs.existsSync(found)) return found
}

function localBins() {
  const home = os.homedir()
  return [path.join(home, ".local", "bin"), path.join(home, ".agy", "bin"), path.join(home, "AppData", "Local", "agy", "bin")]
}

function findBinary(names: string[]) {
  for (const name of names) {
    const hit = which(name)
    if (hit) return hit
    for (const dir of localBins()) {
      const candidate = path.join(dir, name)
      if (fs.existsSync(candidate)) return candidate
    }
  }
}

export function mockEnabled() {
  return process.env.AUDITCODE_ACP_MOCK === "1" || process.env.OPENCODE_ACP_MOCK === "1"
}

export function resolveAntigravityLaunch(): AcpLaunch | undefined {
  const command = findBinary(["agy", "antigravity"])
  if (!command) return
  return { id: "antigravity", command, args: ["acp", "--process-per-session"], source: "path" }
}

export function resolveCodexLaunch(): AcpLaunch | undefined {
  const adapter = which("codex-acp")
  if (adapter) return { id: "codex", command: adapter, args: [], source: "path" }
  const npx = which("npx")
  if (!npx) return
  return { id: "codex", command: npx, args: ["-y", "@agentclientprotocol/codex-acp"], source: "path" }
}

export function resolveGrokLaunch(): AcpLaunch | undefined {
  const command = findBinary(["grok"])
  if (!command) return
  return { id: "grok", command, args: ["agent", "stdio"], source: "path" }
}

export function resolveLaunch(id: AcpAgentID) {
  if (id === "antigravity") return resolveAntigravityLaunch()
  if (id === "codex") return resolveCodexLaunch()
  return resolveGrokLaunch()
}

export function antigravityInstallHint() {
  return "Install the official Antigravity CLI: curl -fsSL https://antigravity.google/cli/install.sh | bash"
}
