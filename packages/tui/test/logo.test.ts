import { describe, expect, test } from "bun:test"
import { logo, tagline } from "../src/logo"

describe("auditcode logo", () => {
  test("uses the auditcode wordmark and tagline", () => {
    const text = [...logo.left, ...logo.right, tagline].join("\n").toLowerCase()
    expect(logo.left.length).toBe(5)
    expect(logo.right.length).toBe(5)
    expect(tagline).toContain("bug hunt")
    expect(text).not.toContain("opencode")
  })
})
