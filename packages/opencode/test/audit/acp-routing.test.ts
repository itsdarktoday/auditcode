import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { acpAgentForProvider, listedAcpAgents } from "../../src/provider/acp-route"

const previous = {
  routeDir: process.env.AUDITCODE_CONFIG_DIR,
  mock: process.env.AUDITCODE_ACP_MOCK,
  start: process.env.AUDITCODE_START_ACP,
}

afterEach(() => {
  restore("AUDITCODE_CONFIG_DIR", previous.routeDir)
  restore("AUDITCODE_ACP_MOCK", previous.mock)
  restore("AUDITCODE_START_ACP", previous.start)
})

describe("ACP routing", () => {
  test("only ACP provider ids select an ACP process", () => {
    expect(acpAgentForProvider("antigravity")).toBe("antigravity")
    expect(acpAgentForProvider("codex")).toBe("codex")
    expect(acpAgentForProvider("grok")).toBe("grok")
    expect(acpAgentForProvider("opencode")).toBeUndefined()
    expect(acpAgentForProvider("anthropic")).toBeUndefined()
    expect(acpAgentForProvider("openai")).toBeUndefined()
    expect(acpAgentForProvider("google")).toBeUndefined()
    expect(acpAgentForProvider("xai")).toBeUndefined()
    expect(acpAgentForProvider("test")).toBeUndefined()
  })

  test("a remembered Antigravity route does not make a native model an ACP model", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auditcode-route-"))
    process.env.AUDITCODE_CONFIG_DIR = dir
    process.env.AUDITCODE_ACP_MOCK = "1"
    fs.writeFileSync(
      path.join(dir, "route.json"),
      JSON.stringify({ route: "antigravity", model: "gemini-3-flash", updatedAt: new Date().toISOString() }),
    )
    fs.writeFileSync(
      path.join(dir, "acp-selection.json"),
      JSON.stringify({ antigravity: { model: "gemini-3-flash", mode: "code" } }),
    )

    expect(listedAcpAgents()).toContain("antigravity")
    expect(acpAgentForProvider("test")).toBeUndefined()
    expect(acpAgentForProvider("anthropic")).toBeUndefined()
    expect(acpAgentForProvider("antigravity")).toBe("antigravity")
  })
})

function restore(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
