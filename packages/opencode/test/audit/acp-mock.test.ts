import { describe, expect, test } from "bun:test"
import { AcpClient, mockLaunch } from "@auditcode/core/acp/client"
import { antigravityStatus } from "@auditcode/core/acp/status"

describe("ACP session", () => {
  test("mock agent streams a reply and a permission request", async () => {
    const client = new AcpClient(mockLaunch(), process.cwd())
    const events: string[] = []
    client.onEvent((event) => events.push(event.type))
    const init = await client.initialize()
    expect(init.agentInfo?.name).toContain("mock")
    const sessionId = await client.newSession()
    const prompt = client.prompt(sessionId, "audit this file")
    await Bun.sleep(50)
    const permission = events.includes("permission")
    if (permission) client.answerPermission(9001, "allow")
    await prompt
    client.close()
    expect(events).toContain("message")
    expect(events).toContain("tool")
    expect(events).toContain("permission")
  })

  test("reports Antigravity install state without reading tokens", () => {
    const status = antigravityStatus()
    expect(typeof status.installed).toBe("boolean")
    expect(status.detail.toLowerCase()).not.toContain("token file")
  })
})
