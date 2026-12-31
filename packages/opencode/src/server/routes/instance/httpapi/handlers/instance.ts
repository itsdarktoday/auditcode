import { Agent } from "@/agent/agent"
import { Command } from "@/command"
import { listedAcpAgents } from "@/provider/acp-route"
import { loadCatalog } from "@/provider/acp-catalog"
import * as InstanceState from "@/effect/instance-state"
import { Format } from "@/format"
import { Global } from "@auditcode/core/global"
import { LSP } from "@/lsp/lsp"
import { Vcs } from "@/project/vcs"
import { Skill } from "@/skill"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import { ApiVcsApplyError } from "../groups/instance"
import { markInstanceForDisposal } from "../lifecycle"

export const instanceHandlers = HttpApiBuilder.group(InstanceHttpApi, "instance", (handlers) =>
  Effect.gen(function* () {
    const agent = yield* Agent.Service
    const command = yield* Command.Service
    const format = yield* Format.Service
    const lsp = yield* LSP.Service
    const skill = yield* Skill.Service
    const vcs = yield* Vcs.Service

    const dispose = Effect.fn("InstanceHttpApi.dispose")(function* () {
      yield* markInstanceForDisposal(yield* InstanceState.context)
      return true
    })

    const getPath = Effect.fn("InstanceHttpApi.path")(function* () {
      const ctx = yield* InstanceState.context
      return {
        home: Global.Path.home,
        state: Global.Path.state,
        config: Global.Path.config,
        worktree: ctx.worktree,
        directory: ctx.directory,
      }
    })

    const getVcs = Effect.fn("InstanceHttpApi.vcs")(function* () {
      const [branch, default_branch] = yield* Effect.all([vcs.branch(), vcs.defaultBranch()], {
        concurrency: "unbounded",
      })
      return { branch, default_branch }
    })

    const getVcsStatus = Effect.fn("InstanceHttpApi.vcsStatus")(function* () {
      return yield* vcs.status()
    })

    const getVcsDiff = Effect.fn("InstanceHttpApi.vcsDiff")(function* (ctx: {
      query: { mode: Vcs.Mode; context?: number }
    }) {
      return yield* vcs.diff(ctx.query.mode, { context: ctx.query.context })
    })

    const getVcsDiffRaw = Effect.fn("InstanceHttpApi.vcsDiffRaw")(function* () {
      return yield* vcs.diffRaw()
    })

    const applyVcs = Effect.fn("InstanceHttpApi.vcsApply")(function* (ctx: { payload: Vcs.ApplyInput }) {
      return yield* vcs.apply(ctx.payload).pipe(
        Effect.mapError(
          (error) =>
            new ApiVcsApplyError({
              name: "VcsApplyError",
              data: {
                message: error.message,
                reason: error.reason,
              },
            }),
        ),
      )
    })

    const getCommand = Effect.fn("InstanceHttpApi.command")(function* () {
      const listed = yield* command.list()
      const agents = listedAcpAgents()
      if (agents.length === 0) return listed
      const extra: Array<{ name: string; description?: string; template: string; hints: string[] }> = []
      for (const agent of agents) {
        const catalog = yield* Effect.promise(() => loadCatalog(agent))
        for (const item of catalog?.commands ?? []) {
          if (listed.some((command) => command.name === item.name) || extra.some((command) => command.name === item.name)) {
            continue
          }
          extra.push({ name: item.name, description: item.description, template: "", hints: [] })
        }
      }
      return [...listed, ...extra]
    })

    const getAgent = Effect.fn("InstanceHttpApi.agent")(function* () {
      const listed = yield* agent.list()
      const agents = listedAcpAgents()
      if (agents.length === 0) return listed
      const modes: Array<{
        name: string
        description: string
        mode: "primary"
        native: false
        permission: []
        options: Record<string, never>
      }> = []
      for (const agent of agents) {
        const catalog = yield* Effect.promise(() => loadCatalog(agent))
        const currentMode = catalog?.currentModeId
        for (const mode of [...(catalog?.modes ?? [])].sort(
          (left, right) => Number(right.id === currentMode) - Number(left.id === currentMode),
        )) {
          if (modes.some((item) => item.name === mode.id) || listed.some((item) => item.name === mode.id)) continue
          modes.push({
            name: mode.id,
            description: mode.description ?? mode.name,
            mode: "primary" as const,
            native: false,
            permission: [],
            options: {},
          })
        }
      }
      return [...listed, ...modes]
    })

    const getSkill = Effect.fn("InstanceHttpApi.skill")(function* () {
      return yield* skill.all()
    })

    const getLsp = Effect.fn("InstanceHttpApi.lsp")(function* () {
      return yield* lsp.status()
    })

    const getFormatter = Effect.fn("InstanceHttpApi.formatter")(function* () {
      return yield* format.status()
    })

    return handlers
      .handle("dispose", dispose)
      .handle("path", getPath)
      .handle("vcs", getVcs)
      .handle("vcsStatus", getVcsStatus)
      .handle("vcsDiff", getVcsDiff)
      .handle("vcsDiffRaw", getVcsDiffRaw)
      .handle("vcsApply", applyVcs)
      .handle("command", getCommand)
      .handle("agent", getAgent)
      .handle("skill", getSkill)
      .handle("lsp", getLsp)
      .handle("formatter", getFormatter)
  }),
)
