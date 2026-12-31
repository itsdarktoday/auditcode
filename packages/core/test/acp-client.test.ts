import { describe, expect, test } from "bun:test"
import { AcpClient, mockLaunch } from "../src/acp/client"

describe("ACP client", () => {
  test("joins streamed message chunks and reports tool calls", async () => {
    const client = new AcpClient(mockLaunch())
    const chunks: string[] = []
    const tools: string[] = []
    client.onEvent((event) => {
      if (event.type === "message") chunks.push(event.text)
      if (event.type === "tool") tools.push(`${event.title}:${event.status ?? ""}`)
      if (event.type === "permission") client.answerPermission(event.id, "allow")
    })
    try {
      await client.initialize()
      const session = await client.openSession()
      expect(session.models.map((model) => model.name)).toContain("Gemini 3 Flash")
      expect(session.modes.map((mode) => mode.id)).toContain("code")
      const sessionId = session.sessionId
      await client.prompt(sessionId, "audit the package")
      const text = chunks.join("")
      expect(chunks.length).toBeGreaterThan(1)
      expect(text).toContain("## Audit notes")
      expect(text).toContain("Chunks are joined into one reply")
      expect(text).not.toContain("agent ")
      expect(tools.some((item) => item.startsWith("Read package.json"))).toBe(true)
    } finally {
      client.close()
    }
  })

  test("keeps a text-only Antigravity reply", async () => {
    const client = new AcpClient(mockLaunch())
    const chunks: string[] = []
    client.onEvent((event) => {
      if (event.type === "message") chunks.push(event.text)
    })
    try {
      await client.initialize()
      const sessionId = await client.newSession()
      await client.prompt(sessionId, "hi")
      expect(chunks.join("")).toBe("Hi! How can I help you today?")
    } finally {
      client.close()
    }
  })
})
