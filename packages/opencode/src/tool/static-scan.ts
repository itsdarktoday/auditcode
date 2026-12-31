import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { Tool } from "./tool"
import { scanRepo } from "@/audit/scan"
import { writeFindings } from "@/audit/findings"

export const StaticScanTool = Tool.define(
  "static_scan",
  Effect.succeed({
    description:
      "Run a local static audit: pattern checks, Semgrep when installed, and dependency audit when available. Records severity-ranked findings with file:line.",
    parameters: Schema.Struct({
      path: Schema.optional(Schema.String).annotate({ description: "Directory to scan. Defaults to the workspace." }),
    }),
    execute: (params: { path?: string }) =>
      Effect.gen(function* () {
        const cwd = yield* InstanceState.directory.pipe(Effect.orElseSucceed(() => process.cwd()))
        const report = scanRepo(params.path ?? cwd)
        writeFindings(report)
        return {
          title: `Static scan · ${report.findings.length} findings`,
          metadata: { count: report.findings.length },
          output: JSON.stringify(report, null, 2),
        }
      }),
  }),
)
