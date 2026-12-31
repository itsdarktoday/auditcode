import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import type { AcpLaunch } from "./launch"
import { InstallationVersion } from "../installation/version"
import { contentText, parseCatalog, parseCommands, type AcpCatalog } from "./catalog"

export type { AcpCatalog }

export type JsonRpc = {
  jsonrpc?: string
  id?: number
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

export type AcpInitialize = {
  protocolVersion?: number
  agentInfo?: { name?: string; version?: string }
  authMethods?: Array<{ id: string; name?: string; description?: string }>
  agentCapabilities?: Record<string, unknown>
}

export type AcpEvent =
  | { type: "message"; text: string; replace?: boolean }
  | { type: "thought"; text: string; replace?: boolean }
  | {
      type: "tool"
      id: string
      title: string
      kind?: string
      status?: string
      input?: Record<string, unknown>
      output?: string
      diff?: string
    }
  | { type: "plan"; entries: Array<{ content: string; status?: string; priority?: string }> }
  | { type: "commands"; commands: Array<{ name: string; description?: string }> }
  | { type: "mode"; modeId: string }
  | { type: "permission"; id: number; title: string; options: Array<{ optionId: string; name: string }> }
  | { type: "status"; text: string }
  | { type: "auth"; url: string }

type Handler = (event: AcpEvent) => void

export class AcpClient {
  private proc: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, { resolve: (value: JsonRpc) => void; reject: (error: Error) => void }>()
  private handler?: Handler
  readonly cwd: string

  constructor(launch: AcpLaunch, cwd = process.cwd()) {
    this.cwd = cwd
    this.proc = spawn(launch.command, launch.args, {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    })
    const lines = readline.createInterface({ input: this.proc.stdout })
    lines.on("line", (line) => this.onLine(line))
    this.proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim()
      if (text) this.handler?.({ type: "status", text })
    })
    this.proc.on("exit", () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error("ACP agent exited"))
      this.pending.clear()
      this.handler?.({ type: "status", text: "Agent process exited" })
    })
  }

  onEvent(handler: Handler) {
    this.handler = handler
  }

  private onLine(line: string) {
    const trimmed = line.trim()
    if (!trimmed) return
    if (!trimmed.startsWith("{")) {
      if (/^https?:\/\//.test(trimmed)) this.handler?.({ type: "auth", url: trimmed })
      else this.handler?.({ type: "status", text: trimmed })
      return
    }
    let message: JsonRpc
    try {
      message = JSON.parse(trimmed) as JsonRpc
    } catch {
      this.handler?.({ type: "status", text: trimmed })
      return
    }

    if (message.method && typeof message.id === "number" && message.result === undefined && message.error === undefined) {
      void this.onRequest(message)
      return
    }

    if (message.method === "session/update") {
      this.onUpdate(message.params ?? {})
      return
    }

    if (typeof message.id === "number" && this.pending.has(message.id)) {
      const waiter = this.pending.get(message.id)!
      this.pending.delete(message.id)
      waiter.resolve(message)
    }
  }

  private onUpdate(params: Record<string, unknown>) {
    const update = (params.update ?? params) as Record<string, unknown>
    const kind = String(update.sessionUpdate ?? update.session_update ?? "")
    const text = contentText(update.content) || contentText(update.text)
    if ((kind === "agent_message_chunk" || kind === "agent_message") && text) {
      this.handler?.({ type: "message", text, replace: kind === "agent_message" })
    } else if ((kind === "agent_thought_chunk" || kind === "agent_thought") && text) {
      this.handler?.({ type: "thought", text, replace: kind === "agent_thought" })
    } else if (kind === "tool_call" || kind === "tool_call_update") {
      this.handler?.({
        type: "tool",
        id: String(update.toolCallId ?? update.title ?? "tool"),
        title: String(update.title ?? update.toolCallId ?? "tool"),
        kind: typeof update.kind === "string" ? update.kind : undefined,
        status: typeof update.status === "string" ? update.status : undefined,
        input: toolInput(update),
        output: toolOutput(update),
        diff: toolDiff(update),
      })
    } else if (kind === "available_commands_update" || kind === "available_commands") {
      this.handler?.({ type: "commands", commands: parseCommands(update.availableCommands ?? update.commands) })
    } else if (kind === "current_mode_update" && typeof update.currentModeId === "string") {
      this.handler?.({ type: "mode", modeId: update.currentModeId })
    } else if (kind === "plan") {
      const entries = Array.isArray(update.entries) ? update.entries : []
      this.handler?.({
        type: "plan",
        entries: entries.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return []
          const item = entry as { content?: unknown; status?: unknown; priority?: unknown }
          if (typeof item.content !== "string" || !item.content) return []
          return [
            {
              content: item.content,
              status: typeof item.status === "string" ? item.status : undefined,
              priority: typeof item.priority === "string" ? item.priority : undefined,
            },
          ]
        }),
      })
    }
  }

  private async onRequest(message: JsonRpc) {
    const method = message.method ?? ""
    const params = message.params ?? {}
    if (method === "session/request_permission") {
      const toolCall = (params.toolCall ?? {}) as { title?: string }
      const options = Array.isArray(params.options)
        ? (params.options as Array<{ optionId?: string; name?: string }>).map((option) => ({
            optionId: String(option.optionId ?? "allow"),
            name: String(option.name ?? option.optionId ?? "Allow"),
          }))
        : [
            { optionId: "allow", name: "Allow" },
            { optionId: "deny", name: "Deny" },
          ]
      this.handler?.({
        type: "permission",
        id: message.id!,
        title: toolCall.title ?? "Permission required",
        options,
      })
      return
    }
    if (method === "fs/read_text_file") {
      const file = this.safePath(String(params.path ?? ""))
      if (!file) {
        this.respond(message.id!, undefined, { code: -32602, message: "Path is outside the workspace" })
        return
      }
      try {
        const content = fs.readFileSync(file, "utf8")
        this.respond(message.id!, { content })
      } catch (error) {
        this.respond(message.id!, undefined, { code: -32000, message: error instanceof Error ? error.message : "read failed" })
      }
      return
    }
    if (method === "fs/write_text_file") {
      const file = this.safePath(String(params.path ?? ""))
      if (!file) {
        this.respond(message.id!, undefined, { code: -32602, message: "Path is outside the workspace" })
        return
      }
      this.handler?.({
        type: "permission",
        id: message.id!,
        title: `Write ${path.relative(this.cwd, file) || file}`,
        options: [
          { optionId: "allow", name: "Allow write" },
          { optionId: "deny", name: "Deny" },
        ],
      })
      this.pendingWrite.set(message.id!, { file, content: String(params.content ?? "") })
      return
    }
    this.respond(message.id!, undefined, { code: -32601, message: `${method} is not supported` })
  }

  private pendingWrite = new Map<number, { file: string; content: string }>()

  answerPermission(id: number, optionId: string) {
    const write = this.pendingWrite.get(id)
    if (write) {
      this.pendingWrite.delete(id)
      if (optionId === "deny") {
        this.respond(id, undefined, { code: -32001, message: "Write denied" })
        return
      }
      fs.mkdirSync(path.dirname(write.file), { recursive: true })
      fs.writeFileSync(write.file, write.content)
      this.respond(id, {})
      return
    }
    this.respond(id, { outcome: { outcome: "selected", optionId } })
  }

  private safePath(input: string) {
    const resolved = path.resolve(this.cwd, input)
    const root = path.resolve(this.cwd)
    if (resolved !== root && !resolved.startsWith(root + path.sep)) return
    return resolved
  }

  private respond(id: number, result?: unknown, error?: { code: number; message: string }) {
    const payload = error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result: result ?? {} }
    this.proc.stdin.write(JSON.stringify(payload) + "\n")
  }

  request(method: string, params: Record<string, unknown>, timeoutMs = 30_000) {
    const id = this.nextId++
    return new Promise<JsonRpc>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n")
    })
  }

  async initialize(): Promise<AcpInitialize> {
    const response = await this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: true },
        terminal: false,
      },
      clientInfo: { name: "auditcode", title: "auditcode", version: InstallationVersion },
    })
    if (response.error) throw new Error(response.error.message ?? "ACP initialize failed")
    return (response.result ?? {}) as AcpInitialize
  }

  async authenticate(methodId: string) {
    const response = await this.request("authenticate", { methodId }, 120_000)
    if (response.error) throw new Error(response.error.message ?? "Authentication failed")
    return response.result ?? {}
  }

  async newSession() {
    const session = await this.openSession()
    return session.sessionId
  }

  async openSession(): Promise<AcpCatalog> {
    const response = await this.request("session/new", { cwd: this.cwd, mcpServers: [] })
    if (response.error) {
      const error = new Error(response.error.message ?? "session/new failed") as Error & { code?: number }
      error.code = response.error.code
      throw error
    }
    return parseCatalog(response.result)
  }

  async loadSession(sessionId: string) {
    const response = await this.request("session/load", { sessionId, cwd: this.cwd, mcpServers: [] })
    if (response.error) throw new Error(response.error.message ?? "session/load failed")
    return parseCatalog({ sessionId, ...(response.result ?? {}) })
  }

  async resumeSession(sessionId: string) {
    const response = await this.request("session/resume", { sessionId, cwd: this.cwd, mcpServers: [] })
    if (response.error) throw new Error(response.error.message ?? "session/resume failed")
    return parseCatalog({ sessionId, ...(response.result ?? {}) })
  }

  async setModel(sessionId: string, modelId: string) {
    const response = await this.request("session/set_model", { sessionId, modelId })
    if (response.error) throw new Error(response.error.message ?? "session/set_model failed")
    return response.result ?? {}
  }

  async setMode(sessionId: string, modeId: string) {
    const response = await this.request("session/set_mode", { sessionId, modeId })
    if (response.error) throw new Error(response.error.message ?? "session/set_mode failed")
    return response.result ?? {}
  }

  async setConfigOption(sessionId: string, configId: string, value: string) {
    const response = await this.request("session/set_config_option", { sessionId, configId, value })
    if (response.error) throw new Error(response.error.message ?? "session/set_config_option failed")
    return parseCatalog({ sessionId, ...(response.result ?? {}) })
  }

  cancel(sessionId: string) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } }) + "\n")
  }

  async prompt(sessionId: string, text: string) {
    const response = await this.request(
      "session/prompt",
      { sessionId, prompt: [{ type: "text", text }] },
      300_000,
    )
    if (response.error) throw new Error(response.error.message ?? "session/prompt failed")
    return response.result ?? {}
  }

  close() {
    this.proc.kill()
  }
}

function toolInput(update: Record<string, unknown>) {
  const raw = update.rawInput ?? update.input
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>
  const locations = Array.isArray(update.locations) ? update.locations : []
  const first = locations[0]
  if (first && typeof first === "object" && "path" in first && typeof (first as { path?: unknown }).path === "string") {
    return { filePath: (first as { path: string }).path }
  }
  return undefined
}

function toolDiff(update: Record<string, unknown>) {
  const content = Array.isArray(update.content) ? update.content : []
  const diffs = content.flatMap((item) => {
    if (!item || typeof item !== "object") return []
    const row = item as { type?: unknown; path?: unknown; oldText?: unknown; newText?: unknown; diff?: unknown }
    if (typeof row.diff === "string") return [row.diff]
    if (row.type !== "diff") return []
    const path = typeof row.path === "string" ? row.path : "file"
    const before = typeof row.oldText === "string" ? row.oldText : ""
    const after = typeof row.newText === "string" ? row.newText : ""
    return [`--- ${path}\n+++ ${path}\n${before}\n${after}`]
  })
  return diffs.join("\n") || undefined
}

function toolOutput(update: Record<string, unknown>) {
  if (typeof update.rawOutput === "string") return update.rawOutput
  const content = update.content
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return undefined
  const text = content
    .map((item) => {
      if (!item || typeof item !== "object") return ""
      const row = item as { text?: unknown; content?: { text?: unknown } }
      if (typeof row.content?.text === "string") return row.content.text
      if (typeof row.text === "string") return row.text
      return ""
    })
    .filter(Boolean)
    .join("\n")
  return text || undefined
}

export async function probeAcp(launch: AcpLaunch) {
  const client = new AcpClient(launch)
  try {
    return await client.initialize()
  } finally {
    client.close()
  }
}

export function mockLaunch(): AcpLaunch {
  return {
    id: "antigravity",
    command: process.execPath,
    args: [new URL("./mock-agent.ts", import.meta.url).pathname],
    source: "path",
  }
}
