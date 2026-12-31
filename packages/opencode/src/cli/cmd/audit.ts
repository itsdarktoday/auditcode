import path from "node:path"
import fs from "node:fs"
import { cmd } from "./cmd"
import { UI } from "../ui"
import { mapRepo, scanRepo } from "@/audit/scan"
import { toMarkdown, toSarif, writeFindings } from "@/audit/findings"

export const AuditCommand = cmd({
  command: "audit [project]",
  describe: "map a repository and write severity-ranked findings",
  builder: (yargs) =>
    yargs
      .positional("project", {
        type: "string",
        describe: "project directory",
        default: ".",
      })
      .option("format", {
        choices: ["text", "markdown", "json", "sarif"] as const,
        default: "text" as const,
      })
      .option("out", {
        type: "string",
        describe: "write the report to this path",
      })
      .option("mode", {
        choices: ["full", "security", "logic", "concurrency", "perf", "deps"] as const,
        default: "full" as const,
        describe: "audit focus",
      }),
  handler: async (args) => {
    const root = path.resolve(String(args.project ?? "."))
    const mapped = mapRepo(root)
    const report = scanRepo(root)
    writeFindings(report)

    const format = args.format ?? "text"
    let output = ""
    if (format === "json") output = JSON.stringify({ map: mapped, report }, null, 2)
    else if (format === "markdown") output = toMarkdown(report)
    else if (format === "sarif") output = JSON.stringify(toSarif(report), null, 2)
    else {
      const counts = report.findings.reduce<Record<string, number>>((acc, finding) => {
        acc[finding.severity] = (acc[finding.severity] ?? 0) + 1
        return acc
      }, {})
      output = [
        UI.logo(),
        "",
        `auditcode  ·  ${args.mode} audit`,
        `project    ${root}`,
        `files      ${mapped.files}`,
        `manifests  ${mapped.manifests.join(", ") || "none"}`,
        `findings   ${report.findings.length}  critical ${counts.critical ?? 0}  high ${counts.high ?? 0}  medium ${counts.medium ?? 0}`,
        "",
        ...report.findings.slice(0, 20).map((finding) => {
          const loc = finding.file ? `${finding.file}:${finding.line ?? 1}` : "repo"
          const color =
            finding.severity === "critical"
              ? "\x1b[38;5;203m"
              : finding.severity === "high"
                ? "\x1b[38;5;179m"
                : finding.severity === "medium"
                  ? "\x1b[38;5;180m"
                  : "\x1b[38;5;109m"
          return `${color}${finding.severity.padEnd(8)}\x1b[0m ${finding.id}  ${loc}  ${finding.title}`
        }),
      ].join("\n")
    }

    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(String(args.out))), { recursive: true })
      fs.writeFileSync(String(args.out), output.endsWith("\n") ? output : output + "\n")
    }
    process.stdout.write(output.endsWith("\n") ? output : output + "\n")
  },
})
