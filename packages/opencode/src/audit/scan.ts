import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import type { Finding, FindingsReport } from "./findings"
import { engagementName } from "./findings"

const SKIP = new Set([".git", "node_modules", "dist", "build", "coverage", ".next", "vendor"])
const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs", ".java", ".rb", ".php", ".sol", ".c", ".cc", ".cpp", ".h"])

export type RepoMap = {
  root: string
  files: number
  languages: Record<string, number>
  manifests: string[]
  entrypoints: string[]
}

export function mapRepo(root: string): RepoMap {
  const languages: Record<string, number> = {}
  const manifests: string[] = []
  const entrypoints: string[] = []
  let files = 0
  walk(root, (file) => {
    files++
    const ext = path.extname(file)
    if (ext) languages[ext] = (languages[ext] ?? 0) + 1
    const base = path.basename(file)
    if (["package.json", "go.mod", "Cargo.toml", "pyproject.toml", "requirements.txt", "pom.xml", "foundry.toml"].includes(base)) {
      manifests.push(path.relative(root, file))
    }
    if (["index.ts", "main.ts", "main.go", "main.rs", "app.py", "manage.py"].includes(base)) {
      entrypoints.push(path.relative(root, file))
    }
  })
  return { root, files, languages, manifests, entrypoints }
}

export function scanRepo(root: string): FindingsReport {
  const findings: Finding[] = []
  let n = 1
  walk(root, (file) => {
    if (!CODE.has(path.extname(file))) return
    const rel = path.relative(root, file)
    let text = ""
    try {
      text = fs.readFileSync(file, "utf8")
    } catch {
      return
    }
    const lines = text.split(/\r?\n/)
    lines.forEach((line, index) => {
      const hit = matchLine(line)
      if (!hit) return
      findings.push({
        id: `AC-${String(n++).padStart(3, "0")}`,
        title: hit.title,
        severity: hit.severity,
        file: rel,
        line: index + 1,
        description: hit.description,
        repro: `Open ${rel} at line ${index + 1} and trace the untrusted input into this call.`,
        fix: hit.fix,
        cwe: hit.cwe,
        source: "auditcode-scan",
      })
    })
  })

  findings.push(...runSemgrep(root, n))
  findings.push(...runDependencyAudit(root, findings.length + 1))

  return {
    name: engagementName(root),
    projectDir: path.resolve(root),
    createdAt: new Date().toISOString(),
    findings: rank(findings),
  }
}

function matchLine(line: string) {
  const checks: Array<{ re: RegExp; title: string; severity: Finding["severity"]; description: string; fix: string; cwe: string }> = [
    {
      re: /\beval\s*\(/,
      title: "Dynamic code execution via eval",
      severity: "high",
      description: "eval executes attacker-controlled strings as code.",
      fix: "Replace eval with a safe parser or an allowlisted dispatch table.",
      cwe: "CWE-95",
    },
    {
      re: /child_process\.(exec|execSync)\s*\(|os\.system\s*\(|subprocess\.(call|Popen|run)\([^)]*shell\s*=\s*True/,
      title: "Shell command built from unchecked input",
      severity: "high",
      description: "A shell is invoked in a way that can interpolate untrusted data.",
      fix: "Use argv arrays without a shell, and validate every argument.",
      cwe: "CWE-78",
    },
    {
      re: /innerHTML\s*=|dangerouslySetInnerHTML/,
      title: "HTML injection sink",
      severity: "medium",
      description: "Unsanitized HTML assignment can become cross-site scripting.",
      fix: "Render text nodes or sanitize with a trusted HTML sanitizer.",
      cwe: "CWE-79",
    },
    {
      re: /(api[_-]?key|secret|password|token)\s*[:=]\s*['\"][A-Za-z0-9_\-]{16,}['\"]/i,
      title: "Hardcoded secret",
      severity: "critical",
      description: "A credential-like literal is stored in source.",
      fix: "Move the secret to a runtime secret store and rotate it.",
      cwe: "CWE-798",
    },
    {
      re: /md5\s*\(|createHash\(\s*['\"]md5['\"]\s*\)/,
      title: "Weak hash algorithm",
      severity: "medium",
      description: "MD5 is unsuitable for security-sensitive hashing.",
      fix: "Use SHA-256 or a password hash such as argon2 or bcrypt.",
      cwe: "CWE-328",
    },
    {
      re: /Math\.random\s*\(/,
      title: "Non-cryptographic randomness",
      severity: "low",
      description: "Math.random is predictable and must not protect tokens or secrets.",
      fix: "Use crypto.randomBytes or crypto.getRandomValues for security tokens.",
      cwe: "CWE-338",
    },
  ]
  return checks.find((check) => check.re.test(line))
}

function runSemgrep(root: string, start: number): Finding[] {
  const bin = spawnSync("which", ["semgrep"], { encoding: "utf8" })
  if (bin.status !== 0) return []
  const result = spawnSync("semgrep", ["--json", "--quiet", "--config", "auto", root], {
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 8_000_000,
  })
  if (!result.stdout) return []
  try {
    const parsed = JSON.parse(result.stdout) as {
      results?: Array<{ check_id?: string; path?: string; start?: { line?: number }; extra?: { message?: string; severity?: string } }>
    }
    return (parsed.results ?? []).slice(0, 50).map((item, index) => ({
      id: `SG-${String(start + index).padStart(3, "0")}`,
      title: item.check_id ?? "semgrep finding",
      severity: mapSemgrep(item.extra?.severity),
      file: item.path ? path.relative(root, item.path) : undefined,
      line: item.start?.line,
      description: item.extra?.message ?? "Semgrep reported a match.",
      source: "semgrep",
    }))
  } catch {
    return []
  }
}

function runDependencyAudit(root: string, start: number): Finding[] {
  if (!fs.existsSync(path.join(root, "package.json"))) return []
  const result = spawnSync("npm", ["audit", "--json"], { cwd: root, encoding: "utf8", timeout: 30_000 })
  if (!result.stdout) return []
  try {
    const parsed = JSON.parse(result.stdout) as {
      vulnerabilities?: Record<string, { severity?: string; title?: string; via?: unknown }>
    }
    return Object.entries(parsed.vulnerabilities ?? {})
      .slice(0, 30)
      .map(([name, vuln], index) => ({
        id: `DEP-${String(start + index).padStart(3, "0")}`,
        title: `Vulnerable dependency: ${name}`,
        severity: mapNpm(vuln.severity),
        file: "package.json",
        description: vuln.title ?? `${name} is reported by npm audit.`,
        fix: `Upgrade or replace ${name}.`,
        source: "npm-audit",
      }))
  } catch {
    return []
  }
}

function mapSemgrep(severity?: string): Finding["severity"] {
  const value = (severity ?? "").toLowerCase()
  if (value === "error") return "high"
  if (value === "warning") return "medium"
  return "low"
}

function mapNpm(severity?: string): Finding["severity"] {
  const value = (severity ?? "").toLowerCase()
  if (value === "critical") return "critical"
  if (value === "high") return "high"
  if (value === "moderate") return "medium"
  if (value === "low") return "low"
  return "info"
}

function rank(findings: Finding[]) {
  const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
  return findings.sort((a, b) => order[a.severity] - order[b.severity])
}

function walk(root: string, visit: (file: string) => void) {
  const stack = [root]
  while (stack.length) {
    const current = stack.pop()!
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) visit(full)
    }
  }
}
