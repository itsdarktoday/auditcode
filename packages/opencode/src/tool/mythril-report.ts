import type { EngagementSchema } from "@auditcode/core/engagement/schema"

export type MythrilFinding = {
  swc_id: string
  title: string
  severity: EngagementSchema.Severity
  bug_class: EngagementSchema.BugClass
  file?: string
  line?: number
  function_name?: string
  contract_name: string
  description: string
  proof_of_concept?: string
}

const severityMap: Record<string, EngagementSchema.Severity> = {
  High: "high",
  Medium: "medium",
  Low: "low",
  Informational: "info",
}

const bugClassBySwc: Record<string, EngagementSchema.BugClass> = {
  "101": "math_precision",
  "104": "logic_error",
  "105": "access_control",
  "106": "access_control",
  "107": "reentrancy",
  "112": "access_control",
  "113": "denial_of_service",
  "115": "access_control",
  "116": "logic_error",
}

export function parseMythrilReport(raw: string): MythrilFinding[] {
  const parsed = JSON.parse(extractJson(raw)) as unknown
  if (Array.isArray(parsed)) return parsed.flatMap((entry) => findingsFromJsonV2(entry))
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as { issues?: unknown }).issues)) {
    return ((parsed as { issues: unknown[] }).issues ?? []).flatMap((issue) => findingsFromClassic(issue))
  }
  return []
}

export function duplicatesSlither(finding: MythrilFinding, existing: EngagementSchema.Vulnerability[]) {
  return existing.some((vuln) => {
    if (!vuln.title?.startsWith("[Slither]")) return false
    if (finding.line && vuln.line_start && finding.line === vuln.line_start) {
      if (!finding.contract_name || !vuln.contract_name) return true
      return finding.contract_name === vuln.contract_name
    }
    if (finding.line || vuln.line_start) return false
    if (!finding.contract_name || finding.contract_name !== vuln.contract_name) return false
    if (!finding.bug_class || finding.bug_class === "other") return false
    return vuln.bug_class === finding.bug_class
  })
}

export function solidityVersion(source: string) {
  const foundry = source.match(/^\s*solc(?:_version)?\s*=\s*["'](\d+\.\d+\.\d+)["']/m)
  if (foundry?.[1]) return foundry[1]
  const pragma = source.match(/pragma\s+solidity\s+([^;]+);/)
  if (!pragma?.[1]) return undefined
  const version = pragma[1].match(/(\d+\.\d+\.\d+)/)
  return version?.[1]
}

export function mythrilArgs(target: string, solv?: string, executionTimeout = 90) {
  return [
    "analyze",
    target,
    "-o",
    "jsonv2",
    "--execution-timeout",
    String(executionTimeout),
    ...(solv ? ["--solv", solv] : []),
  ]
}

function extractJson(raw: string) {
  const start = raw.search(/[\[{]/)
  if (start < 0) return raw
  return raw.slice(start)
}

function findingsFromClassic(issue: unknown): MythrilFinding[] {
  if (!issue || typeof issue !== "object") return []
  const row = issue as Record<string, unknown>
  const swc = normalizeSwc(String(row["swc-id"] ?? row.swcID ?? ""))
  const title = String(row.title ?? row.swcTitle ?? "Mythril finding")
  const filename = typeof row.filename === "string" ? row.filename : undefined
  return [
    {
      swc_id: swc,
      title,
      severity: severityMap[String(row.severity ?? "")] ?? "medium",
      bug_class: bugClassBySwc[swc] ?? "other",
      file: filename,
      line: typeof row.lineno === "number" ? row.lineno : undefined,
      function_name: typeof row.function === "string" ? row.function : undefined,
      contract_name: String(row.contract ?? contractFromFile(filename) ?? "Contract"),
      description: String(row.description ?? title),
      proof_of_concept: pocHint(row.tx_sequence ?? row.txSequence),
    },
  ]
}

function findingsFromJsonV2(entry: unknown): MythrilFinding[] {
  if (!entry || typeof entry !== "object") return []
  const report = entry as Record<string, unknown>
  const sources = Array.isArray(report.sourceList) ? report.sourceList.filter((item) => typeof item === "string") : []
  const file = sources.length === 1 ? String(sources[0]) : undefined
  const issues = Array.isArray(report.issues) ? report.issues : []
  return issues.flatMap((issue) => {
    if (!issue || typeof issue !== "object") return []
    const row = issue as Record<string, unknown>
    const description = row.description
    const text =
      description && typeof description === "object"
        ? [String((description as { head?: unknown }).head ?? ""), String((description as { tail?: unknown }).tail ?? "")]
            .filter(Boolean)
            .join("\n")
        : String(description ?? row.swcTitle ?? "Mythril finding")
    const extra = row.extra && typeof row.extra === "object" ? (row.extra as Record<string, unknown>) : undefined
    const tests = Array.isArray(extra?.testCases) ? extra.testCases : []
    const swc = normalizeSwc(String(row.swcID ?? row["swc-id"] ?? ""))
    const classic = findingsFromClassic({
      ...row,
      title: row.swcTitle ?? row.title,
      description: text,
      filename: row.filename ?? file,
      tx_sequence: tests[0],
    })
    return classic.map((finding) => ({
      ...finding,
      swc_id: swc || finding.swc_id,
      file: finding.file ?? file,
    }))
  })
}

function normalizeSwc(value: string) {
  return value.replace(/^SWC-/i, "")
}

function contractFromFile(file?: string) {
  if (!file) return undefined
  return file.split("/").pop()?.replace(/\.sol$/, "")
}

function pocHint(sequence: unknown) {
  if (!sequence) return undefined
  const steps =
    sequence && typeof sequence === "object" && Array.isArray((sequence as { steps?: unknown }).steps)
      ? ((sequence as { steps: Array<Record<string, unknown>> }).steps ?? [])
      : []
  if (steps.length === 0) return "Mythril reported a transaction sequence for this issue."
  return steps
    .map((step, index) => {
      const name = typeof step.name === "string" ? step.name : "call"
      const input = typeof step.resolved_input === "object" ? JSON.stringify(step.resolved_input) : ""
      return `${index + 1}. ${name}${input ? ` ${input}` : ""}`
    })
    .join("\n")
}
