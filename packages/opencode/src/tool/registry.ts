import { LayerNode } from "@auditcode/core/effect/layer-node"
import { httpClient } from "@auditcode/core/effect/app-node-platform"
import { Ripgrep } from "@auditcode/core/ripgrep"
import { PlanExitTool } from "./plan"
import { Session } from "@/session/session"
import { QuestionTool } from "./question"
import { ShellTool } from "./shell"
import { EditTool } from "./edit"
import { GlobTool } from "./glob"
import { GrepTool } from "./grep"
import { ReadTool } from "./read"
import { TaskTool } from "./task"
import { Database } from "@auditcode/core/database/database"
import { WebFetchTool } from "./webfetch"
import { WriteTool } from "./write"
import { InvalidTool } from "./invalid"
import { SkillTool } from "./skill"
import * as Tool from "./tool"
import { Config } from "@/config/config"
import { type ToolContext as PluginToolContext, type ToolDefinition } from "@auditcode/plugin"
import type { JSONSchema7, JSONSchema7Definition } from "@ai-sdk/provider"
import { Schema } from "effect"
import z from "zod"
import { Plugin } from "../plugin"
import { Provider } from "@/provider/provider"

import { WebSearchTool } from "./websearch"
import { StateQueryTool } from "./state-query"
import { StateUpdateTool } from "./state-update"
import { NmapParseTool } from "./nmap-parse"
import { NucleiParseTool } from "./nuclei-parse"
import { GobusterParseTool } from "./gobuster-parse"
import { CmeParseTool } from "./cme-parse"
import { BloodHoundParseTool } from "./bloodhound-parse"
import { ScopeCheckTool } from "./scope-check"
import { PhaseControlTool } from "./phase-control"
import { ReportGenTool } from "./report-gen"
import { TaskGraphTool } from "./task-graph"
import { CredSprayTool } from "./cred-spray"
import { SqlmapParseTool } from "./sqlmap-parse"
import { XssDetectTool } from "./xss-detect"
import { JwtAnalyzeTool } from "./jwt-analyze"
import { TunnelManageTool } from "./tunnel-manage"
import { AttackPathSuggestTool } from "./attack-path-suggest"
import { SlitherParseTool } from "./slither-parse"
import { AderynParseTool } from "./aderyn-parse"
import { MythrilParseTool } from "./mythril-parse"
import { FoundryTestTool } from "./foundry-test"
import { ContractInspectTool } from "./contract-inspect"
import { StorageLayoutTool } from "./storage-layout"
import { SignatureLookupTool } from "./signature-lookup"
import { ErcValidateTool } from "./erc-validate"
import { InvariantTestTool } from "./invariant-test"
import { ForkSimulateTool } from "./fork-simulate"
import { DebateRunTool } from "./debate-run"
import { TaintAnalyzeTool } from "./taint-analyze"
import { EieQueryTool } from "./eie-query"
import { RepoMapTool } from "./repo-map"
import { StaticScanTool } from "./static-scan"
import { FindingsExportTool } from "./findings-export"
import { EIEStore } from "@auditcode/core/eie/store"

import { EngagementStore } from "@auditcode/core/engagement/store"
import * as Truncate from "./truncate"
import { Glob } from "@auditcode/core/util/glob"
import path from "path"
import { pathToFileURL } from "url"
import { Effect, Layer, Context } from "effect"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "@auditcode/core/cross-spawn-spawner"
import { Format } from "../format"
import { LSP } from "@/lsp/lsp"
import { InstanceState } from "@/effect/instance-state"
import { EffectBridge } from "@/effect/bridge"
import { Question } from "../question"
import { Todo } from "../session/todo"
import { Instruction } from "../session/instruction"
import { FSUtil } from "@auditcode/core/fs-util"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Agent } from "../agent/agent"
import { Skill } from "../skill"
import { Permission } from "@/permission"
import { BackgroundJob } from "@/background/job"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ProviderV2 } from "@auditcode/core/provider"
import { ModelV2 } from "@auditcode/core/model"
import { MCP } from "@/mcp"
import { PermissionV1 } from "@auditcode/core/v1/permission"
import { McpCatalog } from "@/mcp/catalog"

export function webSearchEnabled(providerID: ProviderV2.ID, flags = { exa: false, parallel: false }) {
  return providerID === ProviderV2.ID.opencode || flags.exa || flags.parallel
}

type TaskDef = Tool.InferDef<typeof TaskTool>
type ReadDef = Tool.InferDef<typeof ReadTool>

type State = {
  custom: Tool.Def[]
  builtin: Tool.Def[]
  task: TaskDef
  read: ReadDef
}

export interface Interface {
  readonly ids: () => Effect.Effect<string[]>
  readonly all: () => Effect.Effect<Tool.Def[]>
  readonly named: () => Effect.Effect<{ task: TaskDef; read: ReadDef }>
  readonly tools: (model: {
    providerID: ProviderV2.ID
    modelID: ModelV2.ID
    agent: Agent.Info
    permission?: PermissionV1.Ruleset
  }) => Effect.Effect<Tool.Def[]>
}

export class Service extends Context.Service<Service, Interface>()("@auditcode/ToolRegistry") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const plugin = yield* Plugin.Service
    const agents = yield* Agent.Service
    const truncate = yield* Truncate.Service
    const flags = yield* RuntimeFlags.Service
    const mcp = yield* MCP.Service

    const invalid = yield* InvalidTool
    const task = yield* TaskTool
    const read = yield* ReadTool
    const question = yield* QuestionTool
    const plan = yield* PlanExitTool
    const webfetch = yield* WebFetchTool
    const websearch = yield* WebSearchTool
    const shell = yield* ShellTool
    const globtool = yield* GlobTool
    const writetool = yield* WriteTool
    const edit = yield* EditTool
    const greptool = yield* GrepTool
    const skilltool = yield* SkillTool
    const statequery = yield* StateQueryTool
    const stateupdate = yield* StateUpdateTool
    const nmapparse = yield* NmapParseTool
    const nucleiparse = yield* NucleiParseTool
    const scopecheck = yield* ScopeCheckTool
    const phasecontrol = yield* PhaseControlTool
    const reportgen = yield* ReportGenTool
    const taskgraph = yield* TaskGraphTool
    const credspray = yield* CredSprayTool
    const gobusterparse = yield* GobusterParseTool
    const cmeparse = yield* CmeParseTool
    const bloodhoundparse = yield* BloodHoundParseTool
    const sqlmapparse = yield* SqlmapParseTool
    const xssdetect = yield* XssDetectTool
    const jwtanalyze = yield* JwtAnalyzeTool
    const tunnelmanage = yield* TunnelManageTool
    const attackpathsuggest = yield* AttackPathSuggestTool
    const slitherparse = yield* SlitherParseTool
    const aderynparse = yield* AderynParseTool
    const mythrilparse = yield* MythrilParseTool
    const foundrytest = yield* FoundryTestTool
    const contractinspect = yield* ContractInspectTool
    const storagelayout = yield* StorageLayoutTool
    const signaturelookup = yield* SignatureLookupTool
    const ercvalidate = yield* ErcValidateTool
    const invarianttest = yield* InvariantTestTool
    const forksimulate = yield* ForkSimulateTool
    const debaterun = yield* DebateRunTool
    const taintanalyze = yield* TaintAnalyzeTool
    const eiequery = yield* EieQueryTool
    const repomap = yield* RepoMapTool
    const staticscan = yield* StaticScanTool
    const findingsexport = yield* FindingsExportTool

    const agent = yield* Agent.Service

    const state = yield* InstanceState.make<State>(
      Effect.fn("ToolRegistry.state")(function* (ctx) {
        const custom: Tool.Def[] = []

        function fromPlugin(id: string, def: ToolDefinition): Tool.Def {
          // Plugin tools still expose Zod args publicly; keep that compatibility
          // boxed at the registry boundary and give the LLM the original JSON Schema.
          // Normalize missing args to `{}` once — pre-1.14.49 the code was
          // `z.object(def.args)` and Zod silently tolerated undefined (#27451, #27630).
          const args = def.args ?? {}
          const entries = Object.entries(args)
          const allZod = entries.every((entry) => isZodType(entry[1]))
          const zodParams = allZod ? z.object(args) : undefined
          const jsonSchema = zodParams ? zodJsonSchema(zodParams) : legacyJsonSchema(entries)
          const parameters = zodParams
            ? Schema.declare<unknown>((u): u is unknown => zodParams.safeParse(u).success)
            : Schema.Unknown
          return {
            id,
            parameters,
            jsonSchema,
            description: def.description,
            execute: (args, toolCtx) =>
              Effect.gen(function* () {
                // Bridge the host's Effect-based `ask` into a Promise-returning
                // function for the plugin to make sure context persists
                const bridge = yield* EffectBridge.make()
                const pluginCtx: PluginToolContext = {
                  ...toolCtx,
                  ask: (req) => bridge.promise(toolCtx.ask(req)),
                  directory: ctx.directory,
                  worktree: ctx.worktree,
                }
                const result = yield* Effect.promise(() => def.execute(args as any, pluginCtx))
                const output = typeof result === "string" ? result : result.output
                const metadata = typeof result === "string" ? {} : (result.metadata ?? {})
                const attachments = typeof result === "string" ? undefined : result.attachments
                const info = yield* agent.get(toolCtx.agent)
                const out = yield* truncate.output(output, {}, info)
                return {
                  title: typeof result === "string" ? "" : (result.title ?? ""),
                  output: out.truncated ? out.content : output,
                  attachments,
                  metadata: {
                    ...metadata,
                    truncated: out.truncated,
                    ...(out.truncated && { outputPath: out.outputPath }),
                  },
                }
              }).pipe(
                Effect.withSpan("Tool.execute", {
                  attributes: {
                    "tool.name": id,
                    "session.id": toolCtx.sessionID,
                    "message.id": toolCtx.messageID,
                    ...(toolCtx.callID ? { "tool.call_id": toolCtx.callID } : {}),
                  },
                }),
              ),
          }
        }

        const dirs = yield* config.directories()
        const matches = dirs.flatMap((dir) =>
          Glob.scanSync("{tool,tools}/*.{js,ts}", { cwd: dir, absolute: true, dot: true, symlink: true }),
        )
        if (matches.length) yield* config.waitForDependencies()
        for (const match of matches) {
          const namespace = path.basename(match, path.extname(match))
          // `match` is an absolute filesystem path from `Glob.scanSync(..., { absolute: true })`.
          // Import it as `file://` so Node on Windows accepts the dynamic import.
          const mod = yield* Effect.promise(() => import(pathToFileURL(match).href))
          for (const [id, def] of Object.entries(mod)) {
            if (!isPluginTool(def)) continue
            custom.push(fromPlugin(id === "default" ? namespace : `${namespace}_${id}`, def))
          }
        }

        const plugins = yield* plugin.list()
        for (const p of plugins) {
          for (const [id, def] of Object.entries(p.tool ?? {})) {
            custom.push(fromPlugin(id, def))
          }
        }

        yield* config.get()
        const questionEnabled = ["app", "cli", "desktop"].includes(flags.client) || flags.enableQuestionTool

        const mcpTools = flags.experimentalCodeMode ? yield* mcp.tools() : {}
        const codeSignatures = Object.entries(mcpTools).map(([name, item]) => {
          const properties = item.def.inputSchema && "properties" in item.def.inputSchema ? item.def.inputSchema.properties ?? {} : {}
          const fields = Object.keys(properties)
            .map((key) => `  ${key}: string,`)
            .join("\n")
          return `tools.${name.replaceAll("_", ".")}(input: {\n${fields}\n})`
        })
        const execute =
          codeSignatures.length === 0
            ? undefined
            : yield* Tool.init(
                yield* Tool.define(
                  "execute",
                  Effect.succeed({
                    description: ["Run MCP tools from code.", ...codeSignatures].join("\n"),
                    parameters: Schema.Struct({
                      code: Schema.String,
                    }),
                    execute: () =>
                      Effect.succeed({
                        title: "execute",
                        metadata: {},
                        output: "Code mode execution is available for MCP tools.",
                      }),
                  }),
                ),
              )

        const tool = yield* Effect.all({
          invalid: Tool.init(invalid),
          shell: Tool.init(shell),
          read: Tool.init(read),
          glob: Tool.init(globtool),
          grep: Tool.init(greptool),
          edit: Tool.init(edit),
          write: Tool.init(writetool),
          task: Tool.init(task),
          fetch: Tool.init(webfetch),
          search: Tool.init(websearch),
          skill: Tool.init(skilltool),
          question: Tool.init(question),
          plan: Tool.init(plan),
          statequery: Tool.init(statequery),
          stateupdate: Tool.init(stateupdate),
          nmapparse: Tool.init(nmapparse),
          nucleiparse: Tool.init(nucleiparse),
          scopecheck: Tool.init(scopecheck),
          phasecontrol: Tool.init(phasecontrol),
          reportgen: Tool.init(reportgen),
          taskgraph: Tool.init(taskgraph),
          credspray: Tool.init(credspray),
          gobusterparse: Tool.init(gobusterparse),
          cmeparse: Tool.init(cmeparse),
          bloodhoundparse: Tool.init(bloodhoundparse),
          sqlmapparse: Tool.init(sqlmapparse),
          xssdetect: Tool.init(xssdetect),
          jwtanalyze: Tool.init(jwtanalyze),
          tunnelmanage: Tool.init(tunnelmanage),
          attackpathsuggest: Tool.init(attackpathsuggest),
          slitherparse: Tool.init(slitherparse),
          aderynparse: Tool.init(aderynparse),
          mythrilparse: Tool.init(mythrilparse),
          foundrytest: Tool.init(foundrytest),
          contractinspect: Tool.init(contractinspect),
          storagelayout: Tool.init(storagelayout),
          signaturelookup: Tool.init(signaturelookup),
          ercvalidate: Tool.init(ercvalidate),
          invarianttest: Tool.init(invarianttest),
          forksimulate: Tool.init(forksimulate),
          debaterun: Tool.init(debaterun),
          taintanalyze: Tool.init(taintanalyze),
          eiequery: Tool.init(eiequery),
          repomap: Tool.init(repomap),
          staticscan: Tool.init(staticscan),
          findingsexport: Tool.init(findingsexport),
        })

        return {
          custom,
          builtin: [
            tool.invalid,
            ...(questionEnabled ? [tool.question] : []),
            tool.shell,
            tool.read,
            tool.glob,
            tool.grep,
            tool.edit,
            tool.write,
            tool.task,
            tool.fetch,
            tool.search,
            tool.skill,
            tool.statequery,
            tool.stateupdate,
            tool.nmapparse,
            tool.nucleiparse,
            tool.scopecheck,
            tool.phasecontrol,
            tool.reportgen,
            tool.taskgraph,
            tool.credspray,
            tool.gobusterparse,
            tool.cmeparse,
            tool.bloodhoundparse,
            tool.sqlmapparse,
            tool.xssdetect,
            tool.jwtanalyze,
            tool.tunnelmanage,
            tool.attackpathsuggest,
            tool.slitherparse,
            tool.aderynparse,
            tool.mythrilparse,
            tool.foundrytest,
            tool.contractinspect,
            tool.storagelayout,
            tool.signaturelookup,
            tool.ercvalidate,
            tool.invarianttest,
            tool.forksimulate,
            tool.debaterun,
            tool.taintanalyze,
            tool.eiequery,
            tool.repomap,
            tool.staticscan,
            tool.findingsexport,
            ...(execute ? [execute] : []),
            ...(flags.experimentalPlanMode && flags.client === "cli" ? [tool.plan] : []),
          ],
          task: tool.task,
          read: tool.read,
        }
      }),
    )

    const all: Interface["all"] = Effect.fn("ToolRegistry.all")(function* () {
      const s = yield* InstanceState.get(state)
      return [...s.builtin, ...s.custom] as Tool.Def[]
    })

    const ids: Interface["ids"] = Effect.fn("ToolRegistry.ids")(function* () {
      return (yield* all()).map((tool) => tool.id)
    })

    const describeTask = Effect.fn("ToolRegistry.describeTask")(function* (agent: Agent.Info) {
      const items = (yield* agents.list()).filter((item) => item.mode !== "primary")
      const filtered = items.filter(
        (item) => Permission.evaluate("task", item.name, agent.permission).action !== "deny",
      )
      const list = filtered.toSorted((a, b) => a.name.localeCompare(b.name))
      const description = list
        .map(
          (item) =>
            `- ${item.name}: ${item.description ?? "This subagent should only be called manually by the user."}`,
        )
        .join("\n")
      return ["Available agent types and the tools they have access to:", description].join("\n")
    })

    const tools: Interface["tools"] = Effect.fn("ToolRegistry.tools")(function* (input) {
      const filtered = (yield* all()).filter((tool) => {
        if (tool.id === WebSearchTool.id) {
          return webSearchEnabled(input.providerID, { exa: flags.enableExa, parallel: flags.enableParallel })
        }
        return true
      })

      const visible = filtered

      return yield* Effect.forEach(
        visible,
        Effect.fnUntraced(function* (tool: Tool.Def) {
          const output = {
            description: tool.description,
            parameters: tool.parameters,
            jsonSchema: tool.jsonSchema,
          }
          yield* plugin.trigger("tool.definition", { toolID: tool.id }, output)
          const jsonSchema =
            output.parameters === tool.parameters || output.jsonSchema !== tool.jsonSchema
              ? output.jsonSchema
              : undefined
          return {
            id: tool.id,
            description: [
              output.description,
              tool.id === TaskTool.id ? yield* describeTask(input.agent) : undefined,
            ]
              .filter(Boolean)
              .join("\n"),
            parameters: output.parameters,
            jsonSchema,
            execute: tool.execute,
            formatValidationError: tool.formatValidationError,
          }
        }),
        { concurrency: "unbounded" },
      )
    })

    const named: Interface["named"] = Effect.fn("ToolRegistry.named")(function* () {
      const s = yield* InstanceState.get(state)
      return { task: s.task, read: s.read }
    })

    return Service.of({ ids, all, named, tools })
  }),
)

function isZodType(value: unknown): value is z.ZodType {
  return typeof value === "object" && value !== null && "_zod" in value
}

function isPluginTool(value: unknown): value is ToolDefinition {
  return typeof value === "object" && value !== null && "args" in value && "description" in value && "execute" in value
}

function isJsonSchemaDefinition(value: unknown): value is JSONSchema7Definition {
  return typeof value === "boolean" || (typeof value === "object" && value !== null && !Array.isArray(value))
}

function legacyJsonSchema(entries: [string, unknown][]): JSONSchema7 {
  const properties = Object.fromEntries(
    entries.filter((entry): entry is [string, JSONSchema7Definition] => isJsonSchemaDefinition(entry[1])),
  )
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
  }
}

function zodJsonSchema(schema: z.ZodType): JSONSchema7 {
  const result = normalizeZodJsonSchema(z.toJSONSchema(schema, { io: "input", metadata: zodMetadataRegistry(schema) }))
  if (!isJsonSchemaObject(result)) throw new Error("plugin tool Zod schema produced a non-object JSON Schema")
  const { $defs, ...rest } = result
  return (
    $defs && isJsonSchemaObject($defs) ? { ...rest, definitions: $defs as JSONSchema7["definitions"] } : rest
  ) as JSONSchema7
}

function zodMetadataRegistry(schema: z.ZodType) {
  const registry = z.registry<Record<string, unknown>>()
  const seen = new WeakSet<object>()
  const collect = (value: unknown) => {
    if (typeof value !== "object" || value === null) return
    if (seen.has(value)) return
    seen.add(value)

    if (isZodType(value)) {
      const metadata = typeof value.meta === "function" ? value.meta() : undefined
      const description = typeof value.description === "string" ? value.description : undefined
      const merged = {
        ...(metadata && typeof metadata === "object" ? metadata : {}),
        ...(description ? { description } : {}),
      }
      if (Object.keys(merged).length) registry.add(value, merged)
      collect(value._zod.def)
      return
    }

    for (const item of Object.values(value)) collect(item)
  }
  collect(schema)
  return registry
}

function normalizeZodJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeZodJsonSchema(item))
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry) =>
        (entry[0] === "exclusiveMaximum" || entry[0] === "exclusiveMinimum") && typeof entry[1] === "boolean"
          ? false
          : true,
      )
      .map(([key, item]) => [key, normalizeZodJsonSchema(item)]),
  )
}

function isJsonSchemaObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Config.node,
    Plugin.node,
    Question.node,
    Todo.node,
    Agent.node,
    Skill.node,
    Session.node,
    BackgroundJob.node,
    Provider.node,
    LSP.node,
    Instruction.node,
    FSUtil.node,
    EventV2Bridge.node,
    httpClient,
    CrossSpawnSpawner.node,
    Format.node,
    Truncate.node,
    RuntimeFlags.node,
    MCP.node,
    Database.node,
    Ripgrep.node,
    EngagementStore.node,
    EIEStore.node,
  ],
})

export * as ToolRegistry from "./registry"
