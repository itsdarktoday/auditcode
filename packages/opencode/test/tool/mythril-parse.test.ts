import { describe, expect, test } from "bun:test"
import path from "node:path"
import { binaryOnPath } from "@/tool/static-binary"
import { duplicatesSlither, mythrilArgs, parseMythrilReport, solidityVersion } from "@/tool/mythril-report"

const fixture = (name: string) => Bun.file(path.join(import.meta.dir, "fixtures", name)).text()

describe("mythril report parser", () => {
  test("normalizes jsonv2 issues with SWC id, severity, file, and tx hint", async () => {
    const findings = parseMythrilReport(await fixture("mythril-jsonv2.json"))
    expect(findings).toHaveLength(2)
    expect(findings[0]?.swc_id).toBe("107")
    expect(findings[0]?.title).toBe("Reentrancy")
    expect(findings[0]?.severity).toBe("high")
    expect(findings[0]?.bug_class).toBe("reentrancy")
    expect(findings[0]?.file).toBe("src/Vault.sol")
    expect(findings[0]?.contract_name).toBe("Vault")
    expect(findings[0]?.description).toContain("reenter")
    expect(findings[0]?.proof_of_concept).toContain("withdraw(uint256)")
    expect(findings[1]?.swc_id).toBe("101")
    expect(findings[1]?.severity).toBe("medium")
  })

  test("normalizes classic Mythril JSON with function and file:line", async () => {
    const findings = parseMythrilReport(await fixture("mythril-classic.json"))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.swc_id).toBe("104")
    expect(findings[0]?.function_name).toBe("withdraw(uint256)")
    expect(findings[0]?.file).toBe("src/Vault.sol")
    expect(findings[0]?.line).toBe(42)
    expect(findings[0]?.proof_of_concept).toContain("withdraw(uint256)")
  })

  test("dedupes a Mythril finding that Slither already recorded on the same line", () => {
    const finding = parseMythrilReport(
      JSON.stringify({
        issues: [
          {
            title: "Reentrancy",
            "swc-id": "107",
            contract: "Vault",
            severity: "High",
            filename: "src/Vault.sol",
            lineno: 42,
            description: "reentrancy",
          },
        ],
      }),
    )[0]
    expect(
      duplicatesSlither(finding!, [
        {
          title: "[Slither] reentrancy in Vault.withdraw",
          contract_name: "Vault",
          line_start: 42,
          bug_class: "reentrancy",
        },
      ]),
    ).toBe(true)
    expect(
      duplicatesSlither(finding!, [
        {
          title: "[Slither] reentrancy in Vault.withdraw",
          contract_name: "Vault",
          line_start: 9,
          bug_class: "reentrancy",
        },
      ]),
    ).toBe(false)
  })

  test("builds myth analyze args with jsonv2, timeout, and solc version", () => {
    expect(mythrilArgs("src/Vault.sol", "0.8.20", 90)).toEqual([
      "analyze",
      "src/Vault.sol",
      "-o",
      "jsonv2",
      "--execution-timeout",
      "90",
      "--solv",
      "0.8.20",
    ])
    expect(solidityVersion("pragma solidity ^0.8.20;\ncontract Vault {}")).toBe("0.8.20")
    expect(solidityVersion('solc_version = "0.8.19"\n')).toBe("0.8.19")
  })
})

describe("missing static-analysis binaries", () => {
  test("reports Mythril and Aderyn as absent when they are not on PATH", () => {
    expect(binaryOnPath("mythril-missing-binary-for-test")).toBe(false)
    expect(binaryOnPath("aderyn-missing-binary-for-test")).toBe(false)
  })

  test("mythril and aderyn skip notes name the missing tools", async () => {
    const mythril = await Bun.file(path.join(import.meta.dir, "../../src/tool/mythril-parse.ts")).text()
    const aderyn = await Bun.file(path.join(import.meta.dir, "../../src/tool/aderyn-parse.ts")).text()
    expect(mythril).toContain('binaryOnPath("myth")')
    expect(mythril).toContain("Mythril is not installed")
    expect(mythril).not.toContain("cyfrinup")
    expect(aderyn).toContain('binaryOnPath("aderyn")')
    expect(aderyn).toContain("Aderyn is retired and is not installed")
    expect(aderyn).not.toContain("cyfrinup")
    expect(aderyn).not.toContain("cargo install")
  })
})
