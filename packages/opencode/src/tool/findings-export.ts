import fs from "node:fs"
import path from "node:path"
import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { Tool } from "./tool"
import { readFindings, toMarkdown, toSarif } from "@/audit/findings"

export const FindingsExportTool = Tool.define(
  "findings_export",
  Effect.succeed({
    description: "Export the current findings report as Markdown, JSON, or SARIF.",
    parameters: Schema.Struct({
      format: Schema.optional(Schema.Literals(["markdown", "json", "sarif"])),
      output_path: Schema.optional(Schema.String),
    }),
    execute: (params: { format?: "markdown" | "json" | "sarif"; output_path?: string }) =>
      Effect.gen(function* () {
        const cwd = yield* InstanceState.directory.pipe(Effect.orElseSucceed(() => process.cwd()))
        const report = readFindings(cwd)
        if (!report) {
          return { title: "No findings", metadata: {}, output: "No findings report yet. Run static_scan or auditcode audit first." }
        }
        const format = params.format ?? "markdown"
        const content =
          format === "json" ? JSON.stringify(report, null, 2) : format === "sarif" ? JSON.stringify(toSarif(report), null, 2) : toMarkdown(report)
        if (params.output_path) {
          fs.mkdirSync(path.dirname(path.resolve(params.output_path)), { recursive: true })
          fs.writeFileSync(params.output_path, content.endsWith("\n") ? content : content + "\n")
        }
        return {
          title: `Findings export (${format})`,
          metadata: { format, count: report.findings.length },
          output: content,
        }
      }),
  }),
)
