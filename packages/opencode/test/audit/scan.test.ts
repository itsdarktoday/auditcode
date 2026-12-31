import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { mapRepo, scanRepo } from "../../src/audit/scan"
import { toSarif } from "../../src/audit/findings"
import { resolveAntigravityLaunch } from "../../src/provider/acp-launch"
import { ProviderRoute } from "@auditcode/core/provider-route"

describe("audit scan", () => {
  test("maps a repository and ranks a hardcoded secret above a weak hash", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "auditcode-scan-"))
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "demo" }))
    fs.writeFileSync(
      path.join(root, "app.ts"),
      ['const api_key = "abcd1234abcd1234"', "const digest = md5(input)", "export const ok = true"].join("\n"),
    )
    const mapped = mapRepo(root)
    expect(mapped.files).toBeGreaterThan(1)
    expect(mapped.manifests).toContain("package.json")
    const report = scanRepo(root)
    expect(report.findings[0]?.severity).toBe("critical")
    expect(report.findings.some((finding) => finding.cwe === "CWE-798")).toBe(true)
    const sarif = toSarif(report)
    expect(sarif.version).toBe("2.1.0")
    expect(sarif.runs[0]?.results.length).toBe(report.findings.length)
  })
})

describe("provider routes", () => {
  test("lists Antigravity as the primary Google option", () => {
    expect(ProviderRoute.CATALOG[0]?.id).toBe("antigravity")
    expect(ProviderRoute.CATALOG[0]?.primary).toBe(true)
    expect(ProviderRoute.CATALOG.some((item) => item.id === "google-ai-studio")).toBe(true)
  })

  test("resolves the official Antigravity ACP binary when installed", () => {
    const launch = resolveAntigravityLaunch()
    if (!launch) return
    expect(launch.args).toEqual(["acp", "--process-per-session"])
    expect(launch.command.includes("gemini")).toBe(false)
  })
})
