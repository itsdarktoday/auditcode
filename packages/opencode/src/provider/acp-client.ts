import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import readline from "node:readline"
import type { AcpLaunch } from "./acp-launch"

type JsonRpc = {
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

export class AcpClient {
  private proc: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, { resolve: (value: JsonRpc) => void; reject: (error: Error) => void }>()
  readonly updates: JsonRpc[] = []
  readonly stdoutNotes: string[] = []

  constructor(launch: AcpLaunch, cwd = process.cwd()) {
    this.proc = spawn(launch.command, launch.args, {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    })
    const lines = readline.createInterface({ input: this.proc.stdout })
    lines.on("line", (line) => this.onLine(line))
    this.proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim()
      if (text) this.stdoutNotes.push(text)
    })
    this.proc.on("exit", () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error("ACP agent exited"))
      this.pending.clear()
    })
  }

  private onLine(line: string) {
    const trimmed = line.trim()
    if (!trimmed) return
    if (!trimmed.startsWith("{")) {
      // Official Antigravity may print a sign-in URL as a plain stdout line.
      this.stdoutNotes.push(trimmed)
      return
    }
    let message: JsonRpc
    try {
      message = JSON.parse(trimmed) as JsonRpc
    } catch {
      this.stdoutNotes.push(trimmed)
      return
    }
    if (message.method === "session/update") {
      this.updates.push(message)
      return
    }
    if (typeof message.id === "number" && this.pending.has(message.id)) {
      const waiter = this.pending.get(message.id)!
      this.pending.delete(message.id)
      waiter.resolve(message)
    }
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
        fs: { readTextFile: true, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: "auditcode", title: "auditcode", version: "1.1.0" },
    })
    if (response.error) throw new Error(response.error.message ?? "ACP initialize failed")
    return (response.result ?? {}) as AcpInitialize
  }

  close() {
    this.proc.kill()
  }
}

export async function probeAcp(launch: AcpLaunch) {
  const client = new AcpClient(launch)
  try {
    return await client.initialize()
  } finally {
    client.close()
  }
}
