import { Effect, Option, Schema } from "effect"
import { EngagementStore } from "@auditcode/core/engagement/store"
import { EngagementSchema } from "@auditcode/core/engagement/schema"
import { FSUtil } from "@auditcode/core/fs-util"
import { InstanceState } from "@/effect/instance-state"
import DESCRIPTION from "./mythril-parse.txt"
import { Tool } from "./tool"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { binaryOnPath } from "./static-binary"
import { duplicatesSlither, mythrilArgs, parseMythrilReport, solidityVersion, type MythrilFinding } from "./mythril-report"

export const Parameters = Schema.Struct({
  file_path: Schema.optional(Schema.String).annotate({
    description: "Path to a Mythril JSON or JSON v2 report.",
  }),
  raw_json: Schema.optional(Schema.String).annotate({
    description: "Raw Mythril JSON output.",
  }),
  target_path: Schema.optional(Schema.String).annotate({
    description: "Solidity file or directory to analyze with `myth analyze -o jsonv2`.",
  }),
  solv: Schema.optional(Schema.String).annotate({
    description: "Solidity compiler version passed to `myth analyze --solv`.",
  }),
})

export const MythrilParseTool = Tool.define(
  "mythril_parse",
  Effect.gen(function* () {
    const store = yield* EngagementStore.Service
    const files = yield* FSUtil.Service

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (
        params: { file_path?: string; raw_json?: string; target_path?: string; solv?: string },
        _ctx: Tool.Context,
      ): Effect.Effect<Tool.ExecuteResult> =>
        Effect.gen(function* () {
          const cwd = yield* InstanceState.directory.pipe(Effect.orElseSucceed(() => process.cwd()))
          const loaded = yield* loadReport(params, cwd, files)
          if (loaded.note) {
            return {
              title: loaded.title ?? "Mythril",
              metadata: { skipped: true },
              output: loaded.note,
            }
          }

          const findings = loaded.findings ?? parseMythrilReport(loaded.json ?? "")
          const existing = Object.values(yield* store.getVulns())
          let added = 0
          let skipped = 0
          const lines = [`Mythril Analysis: Found ${findings.length} issues.`]

          for (let i = 0; i < findings.length; i++) {
            const finding = findings[i]
            if (duplicatesSlither(finding, existing)) {
              skipped++
              continue
            }
            yield* store.addVuln(finding.contract_name, toVuln(finding, i + 1))
            added++
            if (added <= 15) {
              const where = finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ""}` : finding.contract_name
              lines.push(`  • [${finding.severity.toUpperCase()}] SWC-${finding.swc_id} ${finding.title} on ${where}`)
            }
          }

          if (skipped > 0) lines.push(`Skipped ${skipped} finding(s) already reported by Slither.`)

          return {
            title: "Mythril Results",
            metadata: { findings_found: findings.length, findings_added: added, duplicates_skipped: skipped },
            output: lines.join("\n"),
          }
        }).pipe(
          Effect.catch(() =>
            Effect.succeed({
              title: "Mythril Parse Error",
              metadata: {},
              output: "Failed to parse Mythril output.",
            }),
          ),
        ),
    }
  }),
)

function loadReport(
  params: { file_path?: string; raw_json?: string; target_path?: string; solv?: string },
  cwd: string,
  files: FSUtil.Interface,
) {
  return Effect.gen(function* () {
    if (params.raw_json) return { json: params.raw_json, findings: undefined }
    if (params.file_path) {
      const resolved = path.isAbsolute(params.file_path) ? params.file_path : path.join(cwd, params.file_path)
      const exists = yield* files.existsSafe(resolved).pipe(Effect.orDie)
      if (!exists) return { title: "Mythril", note: `Mythril report not found: ${params.file_path}` }
      return { json: yield* files.readFileString(resolved).pipe(Effect.orDie), findings: undefined }
    }
    if (!params.target_path) {
      return { title: "Mythril", note: "Provide file_path, raw_json, or target_path to run Mythril." }
    }
    if (!binaryOnPath("myth")) {
      return {
        title: "Mythril skipped",
        note: "Mythril is not installed. Skipping symbolic analysis. Install with `pip install mythril` or use the `mythril/myth` Docker image.",
      }
    }
    return { json: undefined, findings: runMythril(params.target_path, cwd, params.solv) }
  })
}

function runMythril(target: string, cwd: string, solv?: string) {
  const resolved = path.isAbsolute(target) ? target : path.join(cwd, target)
  const sources = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() ? listSolidity(resolved) : [resolved]
  return sources.slice(0, 5).flatMap((file) => {
    const version = solv ?? readSolidityVersion(file, cwd)
    const result = spawnSync("myth", mythrilArgs(file, version), {
      cwd,
      encoding: "utf-8",
      timeout: 120000,
      maxBuffer: 20 * 1024 * 1024,
    })
    if (result.error) return []
    return safeParse(result.stdout || "")
  })
}

function safeParse(raw: string) {
  const start = raw.search(/[\[{]/)
  if (start < 0) return []
  const parsed = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)(raw.slice(start))
  if (Option.isNone(parsed)) return []
  return parseMythrilReport(JSON.stringify(parsed.value))
}

function listSolidity(root: string) {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", "lib", "test", "out", "cache", ".git"].includes(entry.name)) continue
      const next = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(next)
        continue
      }
      if (entry.name.endsWith(".sol")) found.push(next)
    }
  }
  walk(root)
  return found
}

function readSolidityVersion(file: string, cwd: string) {
  const source = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""
  const fromSource = solidityVersion(source)
  if (fromSource) return fromSource
  const foundry = path.join(cwd, "foundry.toml")
  if (!fs.existsSync(foundry)) return undefined
  return solidityVersion(fs.readFileSync(foundry, "utf8"))
}

function toVuln(finding: MythrilFinding, index: number): EngagementSchema.Vulnerability {
  return {
    id: `AC-MYTHRIL-${index}`,
    title: `[Mythril] ${finding.title}`,
    contract_name: finding.contract_name,
    function_name: finding.function_name,
    line_start: finding.line,
    severity: finding.severity,
    bug_class: finding.bug_class,
    status: "lead",
    confidence: 0.75,
    description: finding.description,
    impact: `Detected by Mythril SWC-${finding.swc_id}`,
    proof_of_concept: finding.proof_of_concept,
    evidence: finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ""}` : finding.description,
    evidence_items: [
      {
        tool: "mythril",
        command: `myth analyze -o jsonv2 SWC-${finding.swc_id}`,
        output: finding.description,
        timestamp: new Date().toISOString(),
        confidence: 0.75,
        verification_status: "unverified",
      },
    ],
    discovered_by: "static_analyst",
    swc_id: finding.swc_id ? `SWC-${finding.swc_id}` : undefined,
  }
}
