import fs from "node:fs"
import path from "node:path"
import { Global } from "@auditcode/core/global"
import { AcpClient, mockLaunch } from "@auditcode/core/acp/client"
import { emptyCatalog, type AcpCatalog } from "@auditcode/core/acp/catalog"
import { mockEnabled, resolveLaunch, type AcpAgentID } from "@auditcode/core/acp/launch"

const catalogs = new Map<AcpAgentID, AcpCatalog>()
const probes = new Map<AcpAgentID, Promise<AcpCatalog | undefined>>()

export type AcpSelection = {
  model?: string
  mode?: string
}

export function cachedCatalog(agent: AcpAgentID) {
  return catalogs.get(agent)
}

export function rememberCatalog(agent: AcpAgentID, catalog: AcpCatalog) {
  catalogs.set(agent, catalog)
  return catalog
}

export function readSelection(agent: AcpAgentID): AcpSelection {
  try {
    const raw = JSON.parse(fs.readFileSync(selectionFile(), "utf8")) as Record<string, AcpSelection>
    return raw[agent] ?? {}
  } catch {
    return {}
  }
}

export function writeSelection(agent: AcpAgentID, selection: AcpSelection) {
  const file = selectionFile()
  let current: Record<string, AcpSelection> = {}
  try {
    current = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, AcpSelection>
  } catch {}
  current[agent] = { ...current[agent], ...selection }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(current, null, 2) + "\n", { mode: 0o600 })
}

export function readSessionMap() {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(), "utf8")) as Record<string, string>
  } catch {
    return {}
  }
}

export function writeSessionMap(sessionID: string, acpSession: string) {
  const file = sessionFile()
  const current = readSessionMap()
  current[sessionID] = acpSession
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(current, null, 2) + "\n", { mode: 0o600 })
}

export async function loadCatalog(agent: AcpAgentID) {
  const cached = catalogs.get(agent)
  if (cached && cached.models.length > 0) return cached
  const pending = probes.get(agent)
  if (pending) return pending
  const task = probe(agent).finally(() => probes.delete(agent))
  probes.set(agent, task)
  return task
}

async function probe(agent: AcpAgentID) {
  const launch = mockEnabled() ? mockLaunch() : resolveLaunch(agent)
  if (!launch) return catalogs.get(agent)
  const client = new AcpClient(launch, process.cwd())
  try {
    const init = await client.initialize()
    if (!mockEnabled() && init.authMethods?.length) {
      await client.authenticate(init.authMethods[0]!.id).catch(() => undefined)
    }
    const catalog = await client.openSession()
    catalogs.set(agent, catalog)
    return catalog
  } catch {
    return catalogs.get(agent) ?? emptyCatalog()
  } finally {
    client.close()
  }
}

function selectionFile() {
  return path.join(Global.Path.config, "acp-selection.json")
}

function sessionFile() {
  return path.join(Global.Path.config, "acp-sessions.json")
}
