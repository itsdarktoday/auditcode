import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export type AcpAgentID = "antigravity" | "codex" | "grok"

export type AcpLaunch = {
  id: AcpAgentID
  command: string
  args: string[]
  source: "path" | "managed"
}

const REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json"

function which(bin: string) {
  const result = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" })
  if (result.status !== 0) return
  const found = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean)
  if (found && fs.existsSync(found)) return found
}

function localBins() {
  const home = os.homedir()
  return [
    path.join(home, ".local", "bin"),
    path.join(home, ".agy", "bin"),
    path.join(home, "AppData", "Local", "agy", "bin"),
  ]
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

export function resolveAntigravityLaunch(): AcpLaunch | undefined {
  const command = findBinary(["agy", "antigravity"])
  if (!command) return
  return {
    id: "antigravity",
    command,
    args: ["acp", "--process-per-session"],
    source: "path",
  }
}

export function resolveCodexLaunch(): AcpLaunch | undefined {
  const adapter = which("codex-acp")
  if (adapter) {
    return { id: "codex", command: adapter, args: [], source: "path" }
  }
  const npx = which("npx")
  if (!npx) return
  return {
    id: "codex",
    command: npx,
    args: ["-y", "@agentclientprotocol/codex-acp"],
    source: "path",
  }
}

export function resolveGrokLaunch(): AcpLaunch | undefined {
  const command = findBinary(["grok"])
  if (!command) return
  return {
    id: "grok",
    command,
    args: ["agent", "stdio"],
    source: "path",
  }
}

export function resolveLaunch(id: AcpAgentID) {
  if (id === "antigravity") return resolveAntigravityLaunch()
  if (id === "codex") return resolveCodexLaunch()
  return resolveGrokLaunch()
}

export function registryPlatform() {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64"
  if (process.platform === "darwin") return `darwin-${arch}`
  if (process.platform === "win32") return `windows-${arch}`
  return `linux-${arch}`
}

export async function fetchAntigravityRegistry() {
  const response = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`ACP registry returned HTTP ${response.status}`)
  const body = (await response.json()) as {
    agents?: Array<{ id: string; version?: string; distribution?: { binary?: Record<string, { archive?: string; cmd?: string; args?: string[]; sha256?: string }> } }>
  }
  const agent = body.agents?.find((item) => item.id === "antigravity-acp")
  if (!agent) throw new Error("ACP registry has no antigravity-acp entry")
  const platform = registryPlatform()
  const binary = agent.distribution?.binary?.[platform]
  if (!binary?.archive || !binary.cmd) throw new Error(`ACP registry has no ${platform} Antigravity artifact`)
  return {
    version: agent.version,
    archive: binary.archive,
    cmd: binary.cmd,
    args: binary.args ?? ["acp", "--process-per-session"],
    sha256: binary.sha256,
  }
}

export function antigravityInstallHint() {
  return "Install the official Antigravity CLI: curl -fsSL https://antigravity.google/cli/install.sh | bash"
}
