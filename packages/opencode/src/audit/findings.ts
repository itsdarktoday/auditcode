import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export type FindingSeverity = "critical" | "high" | "medium" | "low" | "info"

export type Finding = {
  id: string
  title: string
  severity: FindingSeverity
  file?: string
  line?: number
  description: string
  repro?: string
  fix?: string
  cwe?: string
  source: string
}

export type FindingsReport = {
  name: string
  projectDir: string
  createdAt: string
  findings: Finding[]
}

const ENGAGEMENTS = path.join(os.homedir(), ".auditcode", "engagements")

export function engagementName(projectDir: string) {
  return path.basename(path.resolve(projectDir)).replace(/[^a-zA-Z0-9_-]/g, "-") || "audit"
}

export function findingsPath(projectDir: string) {
  return path.join(ENGAGEMENTS, engagementName(projectDir), "findings.json")
}

export function writeFindings(report: FindingsReport) {
  const dir = path.join(ENGAGEMENTS, report.name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "findings.json"), JSON.stringify(report, null, 2) + "\n")
  fs.writeFileSync(path.join(ENGAGEMENTS, ".last"), report.name)
  const state = {
    id: report.name.slice(0, 8),
    name: report.name,
    project_dir: report.projectDir,
    created_at: report.createdAt,
    updated_at: new Date().toISOString(),
    scope: { targets: [report.projectDir], excludes: [], notes: "" },
    hosts: {},
    credentials: {},
    flags: [],
    attack_path: [],
    task_tree: [],
    current_phase: "reporting",
    mode: "auto",
    contracts: {},
    invariants: {},
    actors: {},
    pocs: {},
    vulns: Object.fromEntries(
      report.findings.map((finding) => [
        finding.id,
        {
          id: finding.id,
          title: finding.title,
          severity: finding.severity === "info" ? "info" : finding.severity,
          status: "confirmed",
          description: finding.description,
          attack_path: finding.repro,
          minimal_fix: finding.fix,
          cwe_id: finding.cwe,
          line_start: finding.line,
          contract_name: finding.file,
          evidence: finding.file ? `${finding.file}:${finding.line ?? 1}` : undefined,
          discovered_by: finding.source,
        },
      ]),
    ),
    notes: [],
  }
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(state, null, 2) + "\n")
  const projectsFile = path.join(ENGAGEMENTS, "projects.json")
  let projects: Record<string, string> = {}
  try {
    projects = JSON.parse(fs.readFileSync(projectsFile, "utf8")) as Record<string, string>
  } catch {}
  projects[path.resolve(report.projectDir)] = report.name
  fs.writeFileSync(projectsFile, JSON.stringify(projects, null, 2) + "\n")
}

export function readFindings(projectDir: string): FindingsReport | undefined {
  try {
    return JSON.parse(fs.readFileSync(findingsPath(projectDir), "utf8")) as FindingsReport
  } catch {
    return
  }
}

export function toMarkdown(report: FindingsReport) {
  const lines = [
    `# auditcode report: ${report.name}`,
    "",
    `Project: ${report.projectDir}`,
    `Generated: ${report.createdAt}`,
    `Findings: ${report.findings.length}`,
    "",
  ]
  for (const finding of report.findings) {
    lines.push(`## ${finding.severity.toUpperCase()} · ${finding.title}`)
    lines.push("")
    if (finding.file) lines.push(`Location: \`${finding.file}:${finding.line ?? 1}\``)
    lines.push("")
    lines.push(finding.description)
    lines.push("")
    if (finding.repro) {
      lines.push("### Repro")
      lines.push(finding.repro)
      lines.push("")
    }
    if (finding.fix) {
      lines.push("### Suggested fix")
      lines.push(finding.fix)
      lines.push("")
    }
  }
  return lines.join("\n")
}

export function toSarif(report: FindingsReport) {
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "auditcode",
            informationUri: "https://github.com/itsdarktoday/auditcode",
            rules: report.findings.map((finding) => ({
              id: finding.id,
              name: finding.title,
              shortDescription: { text: finding.title },
              defaultConfiguration: { level: sarifLevel(finding.severity) },
            })),
          },
        },
        results: report.findings.map((finding) => ({
          ruleId: finding.id,
          level: sarifLevel(finding.severity),
          message: { text: finding.description },
          locations: finding.file
            ? [
                {
                  physicalLocation: {
                    artifactLocation: { uri: finding.file },
                    region: { startLine: finding.line ?? 1 },
                  },
                },
              ]
            : [],
        })),
      },
    ],
  }
}

function sarifLevel(severity: FindingSeverity) {
  if (severity === "critical" || severity === "high") return "error"
  if (severity === "medium") return "warning"
  return "note"
}
