export * as ProviderRoute from "./provider-route"

import fs from "fs"
import path from "path"
import { Global } from "./global"

export const ROUTES = [
  "antigravity",
  "google-ai-studio",
  "claude",
  "chatgpt",
  "grok",
  "custom",
] as const

export type RouteID = (typeof ROUTES)[number]

export type RouteRecord = {
  route: RouteID
  model?: string
  baseURL?: string
  updatedAt: string
}

export type RouteInfo = {
  id: RouteID
  title: string
  summary: string
  billing: string
  primary?: boolean
}

export const CATALOG: RouteInfo[] = [
  {
    id: "antigravity",
    title: "Google Antigravity",
    summary: "Primary Google option. Official Antigravity ACP agent owns Google sign-in.",
    billing: "Google Antigravity plan",
    primary: true,
  },
  {
    id: "google-ai-studio",
    title: "Google AI Studio",
    summary: "Gemini API key for the native auditcode agent.",
    billing: "Gemini API usage",
  },
  {
    id: "claude",
    title: "Claude",
    summary: "Anthropic API key. Claude.ai subscription login is not offered.",
    billing: "Anthropic API usage",
  },
  {
    id: "chatgpt",
    title: "ChatGPT / Codex",
    summary: "Official Codex ACP adapter. ChatGPT sign-in stays inside Codex.",
    billing: "ChatGPT plan or OpenAI API key",
  },
  {
    id: "grok",
    title: "Grok",
    summary: "Official Grok ACP agent after grok login. xAI API key also works.",
    billing: "Grok plan or xAI API key",
  },
  {
    id: "custom",
    title: "Custom API",
    summary: "Any OpenAI-compatible endpoint, Anthropic, Google AI Studio, or xAI.",
    billing: "Your API key",
  },
]

export function routeFile() {
  return path.join(Global.Path.config, "route.json")
}

export function readRoute(): RouteRecord | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(routeFile(), "utf8")) as RouteRecord
    if (!ROUTES.includes(raw.route)) return
    return raw
  } catch {
    return
  }
}

export function writeRoute(record: Omit<RouteRecord, "updatedAt">) {
  const next: RouteRecord = { ...record, updatedAt: new Date().toISOString() }
  fs.mkdirSync(path.dirname(routeFile()), { recursive: true })
  fs.writeFileSync(routeFile(), JSON.stringify(next, null, 2) + "\n", { mode: 0o600 })
  return next
}

export function isRouteID(value: string): value is RouteID {
  return (ROUTES as readonly string[]).includes(value)
}
