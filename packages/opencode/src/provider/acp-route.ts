import { ProviderRoute } from "@auditcode/core/provider-route"
import { mockEnabled, type AcpAgentID } from "./acp-launch"
import type { Provider } from "./provider"
import { ModelV2 } from "@auditcode/core/model"
import { ProviderV2 } from "@auditcode/core/provider"
import { cachedCatalog, loadCatalog, readSelection } from "./acp-catalog"
import type { AcpCatalog } from "@auditcode/core/acp/catalog"

const MODEL_ID = "acp"

export function activeAcpAgent(): AcpAgentID | undefined {
  const start = process.env.AUDITCODE_START_ACP
  if (start === "antigravity" || start === "codex" || start === "grok") return start
  const route = ProviderRoute.readRoute()?.route
  if (route === "antigravity") return "antigravity"
  if (route === "chatgpt") return "codex"
  if (route === "grok") return "grok"
  if (mockEnabled()) return "antigravity"
  return undefined
}

export function acpProviderLabel(agent: AcpAgentID) {
  if (agent === "antigravity") return "Antigravity"
  if (agent === "codex") return "Codex"
  return "Grok"
}

export function acpProviderInfo(agent: AcpAgentID, catalog: AcpCatalog | undefined = cachedCatalog(agent)): Provider.Info {
  const providerID = ProviderV2.ID.make(agent)
  const selected = readSelection(agent).model ?? catalog?.currentModelId
  const models = catalog?.models.length ? catalog.models : [{ id: MODEL_ID, name: "ACP" }]
  const ordered = selected
    ? [...models].sort((left, right) => Number(right.id === selected) - Number(left.id === selected))
    : models
  return {
    id: providerID,
    name: acpProviderLabel(agent),
    source: "custom",
    env: [],
    options: {},
    models: Object.fromEntries(ordered.map((model) => [model.id, modelInfo(providerID, model.id, model.name)])),
  }
}

export async function refreshAcpProvider(agent = activeAcpAgent()) {
  if (!agent) return
  await loadCatalog(agent)
}

export function withAcpProvider<T extends { id: string }>(providers: T[], agent = activeAcpAgent()) {
  if (!agent) return providers
  const info = acpProviderInfo(agent) as unknown as T
  return [info, ...providers.filter((provider) => provider.id !== agent)]
}

function modelInfo(providerID: ProviderV2.ID, id: string, name: string): Provider.Info["models"][string] {
  return {
    id: ModelV2.ID.make(id),
    providerID,
    name,
    api: { id, url: "", npm: "@ai-sdk/openai-compatible" },
    status: "active",
    headers: {},
    options: {},
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context: 200_000, output: 32_000 },
    capabilities: {
      temperature: false,
      reasoning: true,
      attachment: false,
      toolcall: true,
      input: { text: true, audio: false, image: false, video: false, pdf: false },
      output: { text: true, audio: false, image: false, video: false, pdf: false },
      interleaved: false,
    },
    release_date: "",
    variants: {},
  }
}
