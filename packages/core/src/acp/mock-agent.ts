/**
 * Local ACP agent used when AUDITCODE_ACP_MOCK=1. It never contacts a model provider.
 * Replies are streamed as separate chunks so the client has to join them into one message.
 */
const sessions = new Set<string>()
const waiting = new Map<number, () => void>()

function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n")
}

function reply(id: number, result: unknown) {
  send({ jsonrpc: "2.0", id, result })
}

function update(sessionId: string, update: Record<string, unknown>) {
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } })
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const markdown = [
  "## Audit notes\n\n",
  "The request was reviewed in the original session view. ",
  "Chunks are joined into one reply, so a sentence stays intact across wraps.\n\n",
  "### What this turn checked\n\n",
  "- Markdown headings, lists, and **emphasis** render in the stock chat\n",
  "- The file read shows up as a normal tool card\n",
  "- Sidebar, status, and the prompt box stay the same as a native session\n\n",
  "```ts\nexport function reviewed() {\n  return true\n}\n```\n\n",
  "This session is simulated. No provider login was used.",
]

async function answer(sessionId: string, text: string, promptId: number) {
  update(sessionId, {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "Checking the workspace before answering." },
  })
  update(sessionId, {
    sessionUpdate: "plan",
    entries: [
      { content: "Read package.json", status: "in_progress", priority: "medium" },
      { content: "Summarize the audit request", status: "pending", priority: "medium" },
    ],
  })
  send({
    jsonrpc: "2.0",
    method: "session/request_permission",
    id: 9001,
    params: {
      sessionId,
      toolCall: { toolCallId: "tool-1", title: "Read package.json", kind: "read" },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    },
  })
  await new Promise<void>((resolve) => waiting.set(9001, resolve))
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "tool-1",
    title: "Read package.json",
    kind: "read",
    status: "in_progress",
    rawInput: { filePath: "package.json" },
    locations: [{ path: "package.json" }],
  })
  await sleep(40)
  update(sessionId, {
    sessionUpdate: "tool_call_update",
    toolCallId: "tool-1",
    title: "Read package.json",
    kind: "read",
    status: "completed",
    rawInput: { filePath: "package.json" },
    content: [{ type: "content", content: { type: "text", text: '{\n  "name": "auditcode"\n}' } }],
  })
  update(sessionId, {
    sessionUpdate: "plan",
    entries: [
      { content: "Read package.json", status: "completed", priority: "medium" },
      { content: "Summarize the audit request", status: "completed", priority: "medium" },
    ],
  })
  for (const chunk of markdown) {
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: chunk },
    })
    await sleep(20)
  }
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: `\n\nPrompt received: ${text || "empty prompt"}.` },
  })
  reply(promptId, { stopReason: "end_turn" })
}

let buffer = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buffer += chunk
  const lines = buffer.split("\n")
  buffer = lines.pop() ?? ""
  for (const line of lines) {
    if (!line.trim()) continue
    const message = JSON.parse(line) as {
      id?: number
      method?: string
      params?: Record<string, unknown>
      result?: unknown
    }
    if (typeof message.id === "number" && message.method === undefined && waiting.has(message.id)) {
      waiting.get(message.id)?.()
      waiting.delete(message.id)
      continue
    }
    if (message.method === "initialize") {
      reply(message.id!, {
        protocolVersion: 1,
        agentInfo: { name: "auditcode mock ACP", version: "0.0.1" },
        authMethods: [],
        agentCapabilities: { loadSession: true },
      })
      continue
    }
    if (message.method === "authenticate") {
      reply(message.id!, {})
      continue
    }
    if (message.method === "session/new") {
      const sessionId = "mock-session"
      sessions.add(sessionId)
      reply(message.id!, { sessionId })
      continue
    }
    if (message.method === "session/prompt") {
      const sessionId = String(message.params?.sessionId ?? "mock-session")
      const prompt = Array.isArray(message.params?.prompt) ? message.params?.prompt : []
      const text = prompt
        .map((part) =>
          part && typeof part === "object" && "text" in part ? String((part as { text?: string }).text ?? "") : "",
        )
        .join("")
      void answer(sessionId, text, message.id!)
      continue
    }
    if (message.method === "session/cancel") {
      if (typeof message.id === "number") reply(message.id, {})
      continue
    }
    if (typeof message.id === "number") reply(message.id, {})
  }
})
