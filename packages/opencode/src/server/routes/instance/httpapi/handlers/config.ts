import { Config } from "@/config/config"
import { Provider } from "@/provider/provider"
import { activeAcpAgent, refreshAcpProvider, withAcpProvider } from "@/provider/acp-route"
import { readSelection } from "@/provider/acp-catalog"
import * as InstanceState from "@/effect/instance-state"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import { markInstanceForDisposal } from "../lifecycle"

export const configHandlers = HttpApiBuilder.group(InstanceHttpApi, "config", (handlers) =>
  Effect.gen(function* () {
    const providerSvc = yield* Provider.Service
    const configSvc = yield* Config.Service

    const get = Effect.fn("ConfigHttpApi.get")(function* () {
      return yield* configSvc.get()
    })

    const update = Effect.fn("ConfigHttpApi.update")(function* (ctx) {
      yield* configSvc.update(ctx.payload)
      yield* markInstanceForDisposal(yield* InstanceState.context)
      return ctx.payload
    })

    const providers = Effect.fn("ConfigHttpApi.providers")(function* () {
      const providers = yield* providerSvc.list()
      const agent = activeAcpAgent()
      if (agent) yield* Effect.promise(() => refreshAcpProvider(agent))
      const listed = withAcpProvider(Object.values(providers).map(Provider.toPublicInfo))
      const selected = agent ? (readSelection(agent).model ?? Object.keys(listed[0]?.models ?? {})[0]) : undefined
      return {
        providers: listed,
        default: {
          ...Provider.defaultModelIDs(providers),
          ...(agent && selected ? { [agent]: selected } : {}),
        },
      }
    })

    return handlers.handle("get", get).handle("update", update).handle("providers", providers)
  }),
)
