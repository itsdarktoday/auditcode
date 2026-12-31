/**
 * Local ACP agent used when AUDITCODE_ACP_MOCK=1 or when a real agent is not signed in
 * and the caller asks for a demo session. It never contacts a model provider.
 */
const sessions = new Set<string>()

function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n")
}

function reply(id: number, result: unknown) {
  send({ jsonrpc: "2.0", id, result })
}

let buffer = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buffer += chunk
  const lines = buffer.split("\n")
  buffer = lines.pop() ?? ""
  for (const line of lines) {
    if (!line.trim()) continue
    const message = JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown> }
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
        .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: string }).text ?? "") : ""))
        .join("")
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Reviewing the request inside auditcode.\n" } },
        },
      })
      send({
        jsonrpc: "2.0",
        method: "session/request_permission",
        id: 9001,
        params: {
          sessionId,
          toolCall: { title: "Read package.json", kind: "read" },
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        },
      })
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tool-1",
            title: "Read package.json",
            status: "completed",
          },
        },
      })
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: `Mock audit note for: ${text || "empty prompt"}. This session is simulated because no provider login is available.`,
            },
          },
        },
      })
      reply(message.id!, { stopReason: "end_turn" })
      continue
    }
    if (message.method === "session/cancel") {
      reply(message.id!, {})
      continue
    }
    if (typeof message.id === "number") reply(message.id, {})
  }
})
