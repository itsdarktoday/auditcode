import { ProviderRoute } from "@auditcode/core/provider-route"
import { mockEnabled, type AcpAgentID } from "./acp-launch"
import type { Provider } from "./provider"
import { ModelV2 } from "@auditcode/core/model"
import { ProviderV2 } from "@auditcode/core/provider"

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

export function acpProviderInfo(agent: AcpAgentID): Provider.Info {
  const providerID = ProviderV2.ID.make(agent)
  const modelID = ModelV2.ID.make(MODEL_ID)
  return {
    id: providerID,
    name: acpProviderLabel(agent),
    source: "custom",
    env: [],
    options: {},
    models: {
      [MODEL_ID]: {
        id: modelID,
        providerID,
        name: "ACP",
        api: { id: MODEL_ID, url: "", npm: "@ai-sdk/openai-compatible" },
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
      },
    },
  }
}

export function withAcpProvider<T extends { id: string }>(providers: T[], agent = activeAcpAgent()) {
  if (!agent) return providers
  const info = acpProviderInfo(agent) as unknown as T
  return [info, ...providers.filter((provider) => provider.id !== agent)]
}
