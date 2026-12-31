import { LayerNode } from "@auditcode/core/effect/layer-node"
import { PermissionV1 } from "@auditcode/core/v1/permission"
import path from "path"
import { SessionV1 } from "@auditcode/core/v1/session"
import os from "os"
import { SessionID, MessageID, PartID } from "./schema"
import { MessageV2 } from "./message-v2"
import { SessionRevert } from "./revert"
import { Session } from "./session"
import { Agent } from "../agent/agent"
import { Provider } from "@/provider/provider"

import { type Tool as AITool, tool, jsonSchema } from "ai"
import type { JSONSchema7 } from "@ai-sdk/provider"
import { SessionCompaction } from "./compaction"
import { SystemPrompt } from "./system"
import { Instruction } from "./instruction"
import { Plugin } from "../plugin"
import { MAX_STEPS_PROMPT } from "@auditcode/core/session/runner/max-steps"
import { ToolRegistry } from "@/tool/registry"
import { MCP } from "../mcp"
import { LSP } from "@/lsp/lsp"
import { ulid } from "ulid"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { CrossSpawnSpawner } from "@auditcode/core/cross-spawn-spawner"
import * as Stream from "effect/Stream"
import { Command } from "../command"
import { pathToFileURL, fileURLToPath } from "url"
import { Config } from "@/config/config"
import { ConfigMarkdown } from "@/config/markdown"
import { SessionSummary } from "./summary"
import { NamedError } from "@auditcode/core/util/error"
import { SessionProcessor } from "./processor"
import { Tool } from "@/tool/tool"
import { Permission } from "@/permission"
import { SessionStatus } from "./status"
import { LLM } from "./llm"
import { Shell } from "@auditcode/core/shell"
import { ShellID } from "@/tool/shell/id"
import { FSUtil } from "@auditcode/core/fs-util"
import { Truncate } from "@/tool/truncate"
import { Image } from "@/image/image"
import { decodeDataUrl } from "@/util/data-url"
import { Process } from "@/util/process"
import { Cause, Effect, Exit, Latch, Layer, Option, Scope, Context, Schema, Types } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { TaskTool, type TaskPromptOps } from "@/tool/task"
import { makeToolOutputSummarizer } from "./small-model"
import { SessionRunState } from "./run-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Database } from "@auditcode/core/database/database"
import { ModelV2 } from "@auditcode/core/model"
import { ProviderV2 } from "@auditcode/core/provider"
import { eq } from "drizzle-orm"
import { SessionTable } from "@auditcode/core/session/sql"
import { SessionReminders } from "./reminders"
import { SessionTools } from "./tools"
import { LLMEvent } from "@auditcode/llm"
import { EngagementStore } from "@auditcode/core/engagement/store"
import { EngagementSchema } from "@auditcode/core/engagement/schema"
import { TaskGraph } from "@auditcode/core/engagement/task-graph"
import { Orchestrator } from "@auditcode/core/engagement/orchestrator"
import { BackgroundJob } from "@/background/job"
import { acpAgentForProvider } from "@/provider/acp-route"
import { cancelAcp, runAcpTurn } from "./acp-turn"
import { Todo } from "./todo"

import ORCHESTRATOR_MODE from "./prompt/orchestrator-mode.txt"

const modeDirectives: Record<string, string> = {
  auto: "Mode: AUTO — Drive the smart contract audit autonomously across all 6 phases. Run scoping, static analysis, dispatch specialist auditor subagents, verify with PoC tests, and generate the final audit report inline.",
  free: "Mode: FREE — Operator directed. Execute what the operator asks (e.g. check specific contract function, analyze specific reentrancy or math vector), report results, suggest next steps only when asked.",
  guided: "Mode: GUIDED — Step-by-step audit walkthrough. Propose each audit step (e.g. scanning contracts, dispatching math auditor, writing Foundry PoC) and wait for operator approval before proceeding.",
  deep_scan: "Mode: DEEP SCAN — Exhaustive verification with automated PoC generation for every candidate lead.",
}

const pauseDirectives: Record<string, string> = {
  always: `PAUSE BEHAVIOR: ALWAYS
After recording ANY vulnerability (add_vuln), credential (add_credential), or access (add_access):
1. STOP all further work immediately
2. Present the finding: severity, target, evidence, what it means
3. Summarize progress so far
4. Wait for user to say "continue" or give new direction
Do NOT proceed until the user responds.`,
  checkpoint: `PAUSE BEHAVIOR: CHECKPOINT
After recording ANY vulnerability (add_vuln), credential (add_credential), or access (add_access):
1. Present the finding with severity and evidence
2. Show cumulative summary of ALL findings (use state_query summary)
3. Ask: "Continue with current approach, or adjust?"
4. If user says continue or doesn't redirect — proceed autonomously
Between checkpoints, work autonomously.`,
}

function phaseTransitionHint(state: EngagementSchema.State): string | undefined {
  const s = EngagementSchema.summary(state)
  switch (state.current_phase) {
    case "scope_recon":
    case "recon":
      if (s.contracts_count > 0 || s.hosts_discovered > 0) return "Scope recon completed with in-scope contracts mapped. Consider advancing to static analysis phase (/phase next)."
      break
    case "static_analysis":
    case "enumeration":
      if (s.vulnerabilities_total > 0) return "Static analysis completed and initial findings ingested. Consider advancing to threat modeling phase (/phase next)."
      break
    case "threat_modeling":
      if (s.invariants_total > 0 || Object.keys(state.actors ?? {}).length > 0) return "Threat modeling and invariants formalized. Consider advancing to deep audit phase (/phase next)."
      break
    case "deep_audit":
    case "vuln_assess": {
      const allVulns = [...Object.values(state.vulns ?? {}), ...Object.values(state.hosts).flatMap(h => h.vulns)]
      const confirmed = allVulns.some((v) => v.status === "confirmed" || v.status === "lead")
      if (confirmed) return "Deep audit complete with candidate findings. Consider advancing to PoC verification phase (/phase next)."
      break
    }
    case "poc_verification":
    case "exploitation":
    case "post_exploit":
      if (s.pocs_total > 0 || s.vulnerabilities_total > 0) return "PoC verification completed. Ready to generate the final assessment report (/phase next or /report)."
      break
  }
  return undefined
}

// @ts-ignore
globalThis.AI_SDK_LOG_WARNINGS = false

const decodeMessageInfo = Schema.decodeUnknownExit(SessionV1.Info)
const decodeMessagePart = Schema.decodeUnknownExit(SessionV1.Part)
const MAX_MCP_RESOURCE_BLOB_BYTES = 10 * 1024 * 1024
const SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
])

const STRUCTURED_OUTPUT_DESCRIPTION = `Use this tool to return your final response in the requested structured format.

IMPORTANT:
- You MUST call this tool exactly once at the end of your response
- The input must be valid JSON matching the required schema
- Complete all necessary research and tool calls BEFORE calling this tool
- This tool provides your final answer - no further actions are taken after calling it`

const STRUCTURED_OUTPUT_SYSTEM_PROMPT = `IMPORTANT: The user has requested structured output. You MUST use the StructuredOutput tool to provide your final response. Do NOT respond with plain text - you MUST call the StructuredOutput tool with your answer formatted according to the schema.`

function mcpResourceBase64Size(value: string) {
  const trimmed = value.replace(/\s/g, "")
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding)
}

function formatMcpResourceBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`
  return `${Math.ceil(value / (1024 * 1024))} MB`
}

function isOrphanedInterruptedTool(part: SessionV1.ToolPart) {
  // cleanup() marks abandoned tool_use blocks this way after retries/aborts.
  // They are not pending work and must not trigger an assistant-prefill request.
  return part.state.status === "error" && part.state.metadata?.interrupted === true
}

export interface Interface {
  readonly cancel: (sessionID: SessionID) => Effect.Effect<void>
  readonly prompt: (input: PromptInput) => Effect.Effect<SessionV1.WithParts, Image.Error>
  readonly loop: (input: LoopInput) => Effect.Effect<SessionV1.WithParts>
  readonly shell: (input: ShellInput) => Effect.Effect<SessionV1.WithParts, Session.BusyError>
  readonly command: (input: CommandInput) => Effect.Effect<SessionV1.WithParts, Image.Error>
  readonly resolvePromptParts: (template: string) => Effect.Effect<PromptInput["parts"]>
}

export class Service extends Context.Service<Service, Interface>()("@auditcode/SessionPrompt") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const status = yield* SessionStatus.Service
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const provider = yield* Provider.Service
    const processor = yield* SessionProcessor.Service
    const compaction = yield* SessionCompaction.Service
    const plugin = yield* Plugin.Service
    const commands = yield* Command.Service
    const config = yield* Config.Service
    const permission = yield* Permission.Service
    const fsys = yield* FSUtil.Service
    const mcp = yield* MCP.Service
    const lsp = yield* LSP.Service
    const registry = yield* ToolRegistry.Service
    const truncate = yield* Truncate.Service
    const image = yield* Image.Service
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const scope = yield* Scope.Scope
    const instruction = yield* Instruction.Service
    const state = yield* SessionRunState.Service
    const revert = yield* SessionRevert.Service
    const summary = yield* SessionSummary.Service
    const sys = yield* SystemPrompt.Service
    const llm = yield* LLM.Service
    const events = yield* EventV2Bridge.Service
    const flags = yield* RuntimeFlags.Service
    const database = yield* Database.Service
    const engagement = yield* EngagementStore.Service
    const background = yield* BackgroundJob.Service
    const todos = yield* Todo.Service
    const { db } = database
    const ops = Effect.fn("SessionPrompt.ops")(function* () {
      return {
        cancel: (sessionID: SessionID) => cancel(sessionID),
        resolvePromptParts: (template: string) => resolvePromptParts(template),
        prompt: (input: PromptInput) => prompt(input).pipe(Effect.catch(Effect.die)),
      } satisfies TaskPromptOps
    })

    const cancel = Effect.fn("SessionPrompt.cancel")(function* (sessionID: SessionID) {
      yield* Effect.logInfo("cancel", { "session.id": sessionID })
      cancelAcp(sessionID)
      yield* state.cancel(sessionID)
    })

    const resolvePromptParts = Effect.fn("SessionPrompt.resolvePromptParts")(function* (template: string) {
      const ctx = yield* InstanceState.context
      const parts: Types.DeepMutable<PromptInput["parts"]> = [{ type: "text", text: template }]
      const files = ConfigMarkdown.files(template)
      const seen = new Set<string>()
      yield* Effect.forEach(
        files,
        Effect.fnUntraced(function* (match) {
          const name = match[1]
          if (!name) return
          if (seen.has(name)) return
          seen.add(name)

          const filepath = name.startsWith("~/")
            ? path.join(os.homedir(), name.slice(2))
            : path.resolve(ctx.worktree, name)

          const info = yield* fsys.stat(filepath).pipe(Effect.option)
          if (Option.isNone(info)) {
            const found = yield* agents.get(name)
            if (found) parts.push({ type: "agent", name: found.name })
            return
          }
          const stat = info.value
          parts.push({
            type: "file",
            url: pathToFileURL(filepath).href,
            filename: name,
            mime: stat.type === "Directory" ? "application/x-directory" : "text/plain",
          })
        }),
        { concurrency: "unbounded", discard: true },
      )
      return parts
    })

    const title = Effect.fn("SessionPrompt.ensureTitle")(function* (input: {
      session: Session.Info
      history: SessionV1.WithParts[]
      providerID: ProviderV2.ID
      modelID: ModelV2.ID
    }) {
      if (input.session.parentID) return
      if (!Session.isDefaultTitle(input.session.title)) return

      const real = (m: SessionV1.WithParts) =>
        m.info.role === "user" && !m.parts.every((p) => "synthetic" in p && p.synthetic)
      const idx = input.history.findIndex(real)
      if (idx === -1) return
      if (input.history.filter(real).length !== 1) return

      const context = input.history.slice(0, idx + 1)
      const firstUser = context[idx]
      if (!firstUser || firstUser.info.role !== "user") return
      const firstInfo = firstUser.info

      const subtasks = firstUser.parts.filter((p): p is SessionV1.SubtaskPart => p.type === "subtask")
      const onlySubtasks = subtasks.length > 0 && firstUser.parts.every((p) => p.type === "subtask")

      const ag = yield* agents.get("title")
      if (!ag) return
      const mdl = ag.model
        ? yield* provider.getModel(ag.model.providerID, ag.model.modelID)
        : ((yield* provider.getSmallModel(input.providerID)) ??
          (yield* provider.getModel(input.providerID, input.modelID)))
      const msgs = onlySubtasks
        ? [{ role: "user" as const, content: subtasks.map((p) => p.prompt).join("\n") }]
        : yield* MessageV2.toModelMessagesEffect(context, mdl)
      const text = yield* llm
        .stream({
          agent: ag,
          user: firstInfo,
          system: [],
          small: true,
          tools: {},
          model: mdl,
          sessionID: input.session.id,
          retries: 2,
          messages: [{ role: "user", content: "Generate a title for this conversation:\n" }, ...msgs],
        })
        .pipe(
          Stream.filter(LLMEvent.is.textDelta),
          Stream.map((e) => e.text),
          Stream.mkString,
          Effect.orDie,
        )
      const cleaned = text
        .replace(/<think>[\s\S]*?<\/think>\s*/g, "")
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 0)
      if (!cleaned) return
      const t = cleaned.length > 100 ? cleaned.substring(0, 97) + "..." : cleaned
      yield* sessions
        .setTitle({ sessionID: input.session.id, title: t })
        .pipe(Effect.catchCause((cause) => Effect.logError("failed to generate title", { error: Cause.squash(cause) })))
    })

    const handleSubtask = Effect.fn("SessionPrompt.handleSubtask")(function* (input: {
      task: SessionV1.SubtaskPart
      model: Provider.Model
      lastUser: SessionV1.User
      sessionID: SessionID
      session: Session.Info
      msgs: SessionV1.WithParts[]
    }) {
      const { task, model, lastUser, sessionID, session, msgs } = input
      const ctx = yield* InstanceState.context
      const promptOps = yield* ops()
      const { task: taskTool } = yield* registry.named()
      const taskModel = task.model ? yield* getModel(task.model.providerID, task.model.modelID, sessionID) : model
      const assistantMessage: SessionV1.Assistant = yield* sessions.updateMessage({
        id: MessageID.ascending(),
        role: "assistant",
        parentID: lastUser.id,
        sessionID,
        mode: task.agent,
        agent: task.agent,
        variant: lastUser.model.variant,
        path: { cwd: ctx.directory, root: ctx.worktree },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: taskModel.id,
        providerID: taskModel.providerID,
        time: { created: Date.now() },
      })
      let part: SessionV1.ToolPart = yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: assistantMessage.id,
        sessionID: assistantMessage.sessionID,
        type: "tool",
        callID: ulid(),
        tool: TaskTool.id,
        state: {
          status: "running",
          input: {
            prompt: task.prompt,
            description: task.description,
            subagent_type: task.agent,
            command: task.command,
          },
          time: { start: Date.now() },
        },
      })
      const taskArgs = {
        prompt: task.prompt,
        description: task.description,
        subagent_type: task.agent,
        command: task.command,
      }
      yield* plugin.trigger(
        "tool.execute.before",
        { tool: TaskTool.id, sessionID, callID: part.id },
        { args: taskArgs },
      )

      const taskAgent = yield* agents.get(task.agent)
      if (!taskAgent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${task.agent}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID, error: error.toObject() })
        throw error
      }

      let error: Error | undefined
      const taskAbort = new AbortController()
      const result = yield* taskTool
        .execute(taskArgs, {
          agent: task.agent,
          messageID: assistantMessage.id,
          sessionID,
          abort: taskAbort.signal,
          callID: part.callID,
          extra: { bypassAgentCheck: true, promptOps },
          messages: msgs,
          metadata: (val: { title?: string; metadata?: Record<string, any> }) =>
            Effect.gen(function* () {
              part = yield* sessions.updatePart({
                ...part,
                type: "tool",
                state: { ...part.state, ...val },
              } satisfies SessionV1.ToolPart)
            }),
          ask: (req: any) =>
            permission
              .ask({
                ...req,
                sessionID,
                ruleset: Permission.merge(taskAgent.permission, session.permission ?? []),
              })
              .pipe(Effect.orDie),
        })
        .pipe(
          Effect.catchCause((cause) => {
            const defect = Cause.squash(cause)
            error = defect instanceof Error ? defect : new Error(String(defect))
            return Effect.logError("subtask execution failed", {
              error,
              agent: task.agent,
              description: task.description,
            })
          }),
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              taskAbort.abort()
              assistantMessage.finish = "tool-calls"
              assistantMessage.time.completed = Date.now()
              yield* sessions.updateMessage(assistantMessage)
              if (part.state.status === "running") {
                yield* sessions.updatePart({
                  ...part,
                  state: {
                    status: "error",
                    error: "Cancelled",
                    time: { start: part.state.time.start, end: Date.now() },
                    metadata: part.state.metadata,
                    input: part.state.input,
                  },
                } satisfies SessionV1.ToolPart)
              }
            }),
          ),
        )

      const attachments = result?.attachments?.map((attachment) => ({
        ...attachment,
        id: PartID.ascending(),
        sessionID,
        messageID: assistantMessage.id,
      }))

      yield* plugin.trigger(
        "tool.execute.after",
        { tool: TaskTool.id, sessionID, callID: part.id, args: taskArgs },
        result,
      )

      assistantMessage.finish = "tool-calls"
      assistantMessage.time.completed = Date.now()
      yield* sessions.updateMessage(assistantMessage)

      if (result && part.state.status === "running") {
        yield* sessions.updatePart({
          ...part,
          state: {
            status: "completed",
            input: part.state.input,
            title: result.title,
            metadata: result.metadata,
            output: result.output,
            attachments,
            time: { ...part.state.time, end: Date.now() },
          },
        } satisfies SessionV1.ToolPart)
      }

      if (!result) {
        yield* sessions.updatePart({
          ...part,
          state: {
            status: "error",
            error: error ? `Tool execution failed: ${error.message}` : "Tool execution failed",
            time: {
              start: part.state.status === "running" ? part.state.time.start : Date.now(),
              end: Date.now(),
            },
            metadata: part.state.status === "pending" ? undefined : part.state.metadata,
            input: part.state.input,
          },
        } satisfies SessionV1.ToolPart)
      }

      if (!task.command) return

      const summaryUserMsg: SessionV1.User = {
        id: MessageID.ascending(),
        sessionID,
        role: "user",
        time: { created: Date.now() },
        agent: lastUser.agent,
        model: lastUser.model,
      }
      yield* sessions.updateMessage(summaryUserMsg)
      yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: summaryUserMsg.id,
        sessionID,
        type: "text",
        text: "Summarize the task tool output above and continue with your task.",
        synthetic: true,
      } satisfies SessionV1.TextPart)
    })

    const shellImpl = Effect.fn("SessionPrompt.shellImpl")(function* (input: ShellInput, ready?: Latch.Latch) {
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const markReady = ready ? ready.open.pipe(Effect.asVoid) : Effect.void
          const { msg, part, cwd } = yield* Effect.gen(function* () {
            const ctx = yield* InstanceState.context
            const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
            if (session.revert) {
              yield* revert.cleanup(session)
            }
            const agent = yield* agents.get(input.agent)
            if (!agent) {
              const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
              const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
              const error = new NamedError.Unknown({ message: `Agent not found: "${input.agent}".${hint}` })
              yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
              throw error
            }
            const model = input.model ?? agent.model ?? (yield* currentModel(input.sessionID))
            const userMsg: SessionV1.User = {
              id: input.messageID ?? MessageID.ascending(),
              sessionID: input.sessionID,
              time: { created: Date.now() },
              role: "user",
              agent: input.agent,
              model: { providerID: model.providerID, modelID: model.modelID },
            }
            yield* sessions.updateMessage(userMsg)
            const userPart: SessionV1.Part = {
              type: "text",
              id: PartID.ascending(),
              messageID: userMsg.id,
              sessionID: input.sessionID,
              text: "The following tool was executed by the user",
              synthetic: true,
            }
            yield* sessions.updatePart(userPart)

            const msg: SessionV1.Assistant = {
              id: MessageID.ascending(),
              sessionID: input.sessionID,
              parentID: userMsg.id,
              mode: input.agent,
              agent: input.agent,
              cost: 0,
              path: { cwd: ctx.directory, root: ctx.worktree },
              time: { created: Date.now() },
              role: "assistant",
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              modelID: model.modelID,
              providerID: model.providerID,
            }
            yield* sessions.updateMessage(msg)
            const started = Date.now()
            const part: SessionV1.ToolPart = {
              type: "tool",
              id: PartID.ascending(),
              messageID: msg.id,
              sessionID: input.sessionID,
              tool: ShellID.ToolID,
              callID: ulid(),
              state: {
                status: "running",
                time: { start: started },
                input: { command: input.command },
              },
            }
            yield* sessions.updatePart(part)
            return { msg, part, cwd: ctx.directory }
          }).pipe(Effect.ensuring(markReady))

          const cfg = yield* config.get()
          const sh = Shell.preferred(cfg.shell)
          const args = Shell.args(sh, input.command, cwd)
          let output = ""
          let aborted = false

          const finish = Effect.uninterruptible(
            Effect.gen(function* () {
              if (aborted) {
                output += "\n\n" + ["<metadata>", "User aborted the command", "</metadata>"].join("\n")
              }
              const completed = Date.now()
              if (!msg.time.completed) {
                msg.time.completed = completed
                yield* sessions.updateMessage(msg)
              }
              if (part.state.status === "running") {
                part.state = {
                  status: "completed",
                  time: { ...part.state.time, end: completed },
                  input: part.state.input,
                  title: "",
                  metadata: { output },
                  output,
                }
                yield* sessions.updatePart(part)
              }
            }),
          )

          const exit = yield* restore(
            Effect.gen(function* () {
              const shellEnv = yield* plugin.trigger(
                "shell.env",
                { cwd, sessionID: input.sessionID, callID: part.callID },
                { env: {} },
              )
              const cmd = ChildProcess.make(sh, args, {
                cwd,
                extendEnv: true,
                env: { ...shellEnv.env, TERM: "dumb" },
                stdin: "ignore",
                forceKillAfter: "3 seconds",
              })
              const handle = yield* spawner.spawn(cmd)
              yield* Stream.runForEach(Stream.decodeText(handle.all), (chunk) =>
                Effect.gen(function* () {
                  output += chunk
                  if (part.state.status === "running") {
                    part.state.metadata = { output }
                    yield* sessions.updatePart(part)
                  }
                }),
              )
              yield* handle.exitCode
            }).pipe(Effect.scoped, Effect.orDie),
          ).pipe(Effect.exit)

          if (Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause) && !Cause.hasDies(exit.cause)) {
            aborted = true
          }
          yield* finish

          if (Exit.isFailure(exit) && !aborted && !Cause.hasInterruptsOnly(exit.cause)) {
            return yield* Effect.failCause(exit.cause)
          }

          return { info: msg, parts: [part] }
        }),
      )
    })

    const getModel = Effect.fn("SessionPrompt.getModel")(function* (
      providerID: ProviderV2.ID,
      modelID: ModelV2.ID,
      sessionID: SessionID,
    ) {
      const exit = yield* provider.getModel(providerID, modelID).pipe(Effect.exit)
      if (Exit.isSuccess(exit)) return exit.value
      const err = Cause.squash(exit.cause)
      if (Provider.ModelNotFoundError.isInstance(err)) {
        const hint = err.suggestions?.length ? ` Did you mean: ${err.suggestions.join(", ")}?` : ""
        yield* events.publish(Session.Event.Error, {
          sessionID,
          error: new NamedError.Unknown({
            message: `Model not found: ${err.providerID}/${err.modelID}.${hint}`,
          }).toObject(),
        })
      }
      return yield* Effect.die(err)
    })

    const currentModel = Effect.fnUntraced(function* (sessionID: SessionID) {
      const current = yield* db
        .select({ model: SessionTable.model })
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (current?.model) {
        return {
          providerID: ProviderV2.ID.make(current.model.providerID),
          modelID: ModelV2.ID.make(current.model.id),
          ...(current.model.variant && current.model.variant !== "default" ? { variant: current.model.variant } : {}),
        }
      }
      const match = yield* sessions
        .findMessage(sessionID, (m) => m.info.role === "user" && !!m.info.model)
        .pipe(Effect.orDie)
      if (Option.isSome(match) && match.value.info.role === "user") return match.value.info.model
      return yield* provider.defaultModel().pipe(Effect.orDie)
    })

    const createUserMessage = Effect.fn("SessionPrompt.createUserMessage")(function* (input: PromptInput) {
      const agentName = input.agent
      const known = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      const acpMode = !known && agentName && acpAgentForProvider(input.model?.providerID) ? agentName : undefined
      const ag = known ?? (acpMode ? yield* agents.defaultInfo() : undefined)
      if (!ag) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }

      const model = input.model ?? ag.model ?? (yield* currentModel(input.sessionID))
      const same = ag.model && model.providerID === ag.model.providerID && model.modelID === ag.model.modelID
      const full =
        !input.variant && ag.variant && same
          ? yield* provider
              .getModel(model.providerID, model.modelID)
              .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
          : undefined
      const variant = input.variant ?? (ag.variant && full?.variants?.[ag.variant] ? ag.variant : undefined)

      const info: SessionV1.User = {
        id: input.messageID ?? MessageID.ascending(),
        role: "user",
        sessionID: input.sessionID,
        time: { created: Date.now() },
        tools: input.tools,
        agent: acpMode ?? ag.name,
        model: {
          providerID: model.providerID,
          modelID: model.modelID,
          variant,
        },
        system: input.system,
        format: input.format,
      }

      const current = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      if (
        current.agent !== info.agent ||
        current.model?.providerID !== info.model.providerID ||
        current.model?.id !== info.model.modelID ||
        (current.model?.variant === "default" ? undefined : current.model?.variant) !== info.model.variant
      ) {
        yield* sessions.setAgentModel({
          sessionID: input.sessionID,
          agent: info.agent,
          model: {
            id: info.model.modelID,
            providerID: info.model.providerID,
            variant: info.model.variant ?? "default",
          },
          time: info.time.created,
        })
      }

      yield* Effect.addFinalizer(() => instruction.clear(info.id))

      type Draft<T> = T extends SessionV1.Part ? Omit<T, "id"> & { id?: string } : never
      const assign = (part: Draft<SessionV1.Part>): SessionV1.Part => ({
        ...part,
        id: part.id ? PartID.make(part.id) : PartID.ascending(),
      })

      const resolvePart: (part: PromptInput["parts"][number]) => Effect.Effect<Draft<SessionV1.Part>[]> = Effect.fn(
        "SessionPrompt.resolveUserPart",
      )(function* (part) {
        if (part.type === "file") {
          if (part.source?.type === "resource") {
            const { clientName, uri } = part.source
            yield* Effect.logInfo("mcp resource", { clientName, uri, mime: part.mime })
            const pieces: Draft<SessionV1.Part>[] = [
              {
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Reading MCP resource: ${part.filename} (${uri})`,
              },
            ]
            const exit = yield* mcp.readResource(clientName, uri).pipe(Effect.exit)
            if (Exit.isSuccess(exit)) {
              const content = exit.value
              if (!content) throw new Error(`Resource not found: ${clientName}/${uri}`)
              const items = Array.isArray(content.contents) ? content.contents : [content.contents]
              for (const c of items) {
                if (!c || typeof c !== "object") continue
                if ("text" in c && typeof c.text === "string" && c.text) {
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: c.text,
                  })
                } else if ("blob" in c && typeof c.blob === "string" && c.blob) {
                  const mime = "mimeType" in c && typeof c.mimeType === "string" ? c.mimeType : part.mime
                  const filename = "uri" in c && typeof c.uri === "string" ? c.uri : part.filename
                  const size = mcpResourceBase64Size(c.blob)
                  if (!SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES.has(mime)) {
                    pieces.push({
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `[Binary MCP resource omitted: ${filename ?? uri} (${mime}, ${formatMcpResourceBytes(size)}) is not a supported attachment type]`,
                    })
                    continue
                  }
                  if (size > MAX_MCP_RESOURCE_BLOB_BYTES) {
                    pieces.push({
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `[Binary MCP resource omitted: ${filename ?? uri} (${mime}, ${formatMcpResourceBytes(size)}) exceeds ${formatMcpResourceBytes(MAX_MCP_RESOURCE_BLOB_BYTES)}]`,
                    })
                    continue
                  }
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `[Binary MCP resource attached: ${filename ?? uri} (${mime})]`,
                  })
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "file",
                    mime,
                    filename,
                    url: `data:${mime};base64,${c.blob}`,
                  })
                }
              }
            } else {
              const error = Cause.squash(exit.cause)
              yield* Effect.logError("failed to read MCP resource", { error, clientName, uri })
              const message = error instanceof Error ? error.message : String(error)
              pieces.push({
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Failed to read MCP resource ${part.filename}: ${message}`,
              })
            }
            return pieces
          }
          const url = new URL(part.url)
          switch (url.protocol) {
            case "data:":
              if (part.mime === "text/plain") {
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify({ filePath: part.filename })}`,
                  },
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: decodeDataUrl(part.url),
                  },
                  { ...part, messageID: info.id, sessionID: input.sessionID },
                ]
              }
              break
            case "file:": {
              yield* Effect.logInfo("file", { mime: part.mime })
              const filepath = fileURLToPath(part.url)
              const mime = (yield* fsys.isDir(filepath)) ? "application/x-directory" : part.mime

              const { read } = yield* registry.named()
              const execRead = (args: Parameters<typeof read.execute>[0], extra?: Tool.Context["extra"]) => {
                const controller = new AbortController()
                return read
                  .execute(args, {
                    sessionID: input.sessionID,
                    abort: controller.signal,
                    agent: input.agent!,
                    messageID: info.id,
                    extra: { bypassCwdCheck: true, ...extra },
                    messages: [],
                    metadata: () => Effect.void,
                    ask: () => Effect.void,
                  })
                  .pipe(Effect.onInterrupt(() => Effect.sync(() => controller.abort())))
              }

              if (mime === "text/plain") {
                let offset: number | undefined
                let limit: number | undefined
                const range = { start: url.searchParams.get("start"), end: url.searchParams.get("end") }
                if (range.start != null) {
                  const filePathURI = part.url.split("?")[0]
                  let start = parseInt(range.start)
                  let end = range.end ? parseInt(range.end) : undefined
                  if (start === end) {
                    const symbols = yield* lsp.documentSymbol(filePathURI).pipe(Effect.catch(() => Effect.succeed([])))
                    for (const symbol of symbols) {
                      let r: LSP.Range | undefined
                      if ("range" in symbol) r = symbol.range
                      else if ("location" in symbol) r = symbol.location.range
                      if (r?.start?.line && r?.start?.line === start) {
                        start = r.start.line
                        end = r?.end?.line ?? start
                        break
                      }
                    }
                  }
                  offset = Math.max(start, 1)
                  if (end) limit = end - (offset - 1)
                }
                const args = { filePath: filepath, offset, limit }
                const pieces: Draft<SessionV1.Part>[] = [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                ]
                const exit = yield* provider.getModel(info.model.providerID, info.model.modelID).pipe(
                  Effect.flatMap((mdl) => execRead(args, { model: mdl })),
                  Effect.exit,
                )
                if (Exit.isSuccess(exit)) {
                  const result = exit.value
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: result.output,
                  })
                  if (result.attachments?.length) {
                    pieces.push(
                      ...result.attachments.map((a) => ({
                        ...a,
                        synthetic: true,
                        filename: a.filename ?? part.filename,
                        messageID: info.id,
                        sessionID: input.sessionID,
                      })),
                    )
                  } else {
                    pieces.push({ ...part, mime, messageID: info.id, sessionID: input.sessionID })
                  }
                } else {
                  const error = Cause.squash(exit.cause)
                  yield* Effect.logError("failed to read file", { error, filepath })
                  const message = error instanceof Error ? error.message : String(error)
                  yield* events.publish(Session.Event.Error, {
                    sessionID: input.sessionID,
                    error: new NamedError.Unknown({ message }).toObject(),
                  })
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                  })
                }
                return pieces
              }

              if (mime === "application/x-directory") {
                const args = { filePath: filepath }
                const exit = yield* execRead(args).pipe(Effect.exit)
                if (Exit.isFailure(exit)) {
                  const error = Cause.squash(exit.cause)
                  yield* Effect.logError("failed to read directory", { error, filepath })
                  const message = error instanceof Error ? error.message : String(error)
                  yield* events.publish(Session.Event.Error, {
                    sessionID: input.sessionID,
                    error: new NamedError.Unknown({ message }).toObject(),
                  })
                  return [
                    {
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                    },
                  ]
                }
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: exit.value.output,
                  },
                  { ...part, mime, messageID: info.id, sessionID: input.sessionID },
                ]
              }

              return [
                {
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "text",
                  synthetic: true,
                  text: `Called the Read tool with the following input: {"filePath":"${filepath}"}`,
                },
                {
                  id: part.id,
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "file",
                  url:
                    `data:${mime};base64,` +
                    Buffer.from(yield* fsys.readFile(filepath).pipe(Effect.catch(Effect.die))).toString("base64"),
                  mime,
                  filename: part.filename!,
                  source: part.source,
                },
              ]
            }
          }
        }

        if (part.type === "agent") {
          const perm = Permission.evaluate("task", part.name, ag.permission)
          const hint = perm.action === "deny" ? " . Invoked by user; guaranteed to exist." : ""
          return [
            { ...part, messageID: info.id, sessionID: input.sessionID },
            {
              messageID: info.id,
              sessionID: input.sessionID,
              type: "text",
              synthetic: true,
              text:
                " Use the above message and context to generate a prompt and call the task tool with subagent: " +
                part.name +
                hint,
            },
          ]
        }

        return [{ ...part, messageID: info.id, sessionID: input.sessionID }]
      })

      const resolvedParts = yield* Effect.forEach(input.parts, resolvePart, { concurrency: "unbounded" }).pipe(
        Effect.map((x) => x.flat().map(assign)),
      )

      yield* plugin.trigger(
        "chat.message",
        {
          sessionID: input.sessionID,
          agent: input.agent,
          model: input.model,
          messageID: input.messageID,
          variant: input.variant,
        },
        { message: info, parts: resolvedParts },
      )

      const parts = yield* Effect.forEach(resolvedParts, (part) =>
        part.type === "file" && part.mime.startsWith("image/")
          ? image.normalize(part).pipe(
              Effect.catchIf(
                (error) => error instanceof Image.ResizerUnavailableError,
                () => Effect.succeed(part),
              ),
            )
          : Effect.succeed(part),
      )

      const parsed = decodeMessageInfo(info, { errors: "all", propertyOrder: "original" })
      if (Exit.isFailure(parsed)) {
        yield* Effect.logError("invalid user message before save", {
          sessionID: input.sessionID,
          messageID: info.id,
          agent: info.agent,
          model: info.model,
          cause: Cause.pretty(parsed.cause),
        })
      }
      for (const [index, part] of parts.entries()) {
        const p = decodeMessagePart(part, { errors: "all", propertyOrder: "original" })
        if (Exit.isSuccess(p)) continue
        yield* Effect.logError("invalid user part before save", {
          sessionID: input.sessionID,
          messageID: info.id,
          partID: part.id,
          partType: part.type,
          index,
          cause: Cause.pretty(p.cause),
          part,
        })
      }

      yield* sessions.updateMessage(info)
      for (const part of parts) yield* sessions.updatePart(part)

      return { info, parts }
    }, Effect.scoped)

    const prompt: (input: PromptInput) => Effect.Effect<SessionV1.WithParts, Image.Error> = Effect.fn(
      "SessionPrompt.prompt",
    )(function* (input: PromptInput) {
      const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      yield* revert.cleanup(session)
      const message = yield* createUserMessage(input)
      yield* sessions.touch(input.sessionID)

      const permissions: PermissionV1.Rule[] = []
      for (const [t, enabled] of Object.entries(input.tools ?? {})) {
        permissions.push({ permission: t, action: enabled ? "allow" : "deny", pattern: "*" })
      }
      if (permissions.length > 0) {
        session.permission = permissions
        yield* sessions.setPermission({ sessionID: session.id, permission: permissions })
      }

      if (input.noReply === true) return message
      return yield* loop({ sessionID: input.sessionID })
    })

    const lastAssistant = Effect.fnUntraced(function* (sessionID: SessionID) {
      const match = yield* sessions.findMessage(sessionID, (m) => m.info.role !== "user").pipe(Effect.orDie)
      if (Option.isSome(match)) return match.value
      const msgs = yield* sessions.messages({ sessionID, limit: 1 }).pipe(Effect.orDie)
      if (msgs.length > 0) return msgs[0]
      throw new Error("Impossible")
    })

    const runLoop: (sessionID: SessionID) => Effect.Effect<SessionV1.WithParts> = Effect.fn("SessionPrompt.run")(
      function* (sessionID: SessionID) {
        const ctx = yield* InstanceState.context
        let structured: unknown
        let step = 0
        const session = yield* sessions.get(sessionID).pipe(Effect.orDie)

        // Auto-load engagement: .selected file (from TUI dialog) > project-scoped match > zero-config bootstrap
        yield* Effect.gen(function* () {
          const current = yield* engagement.get()
          if (current) return
          const targetDir = ctx.directory || ctx.worktree || process.cwd()
          const dirName = path.basename(targetDir) || "audit"
          const rawName = dirName.replace(/[^a-zA-Z0-9_-]/g, "-")
          const baseName = rawName.toLowerCase() === "opencode" ? "auditcode" : rawName

          const selected = yield* engagement.readSelected(targetDir)
          if (selected === "__none__") return
          if (selected === "__new__") {
            const newName = `${baseName}-${Date.now().toString(36)}`
            yield* engagement.create(newName, targetDir)
            const hasFoundry = yield* fsys.existsSafe(path.join(targetDir, "foundry.toml"))
            const hasHardhat =
              (yield* fsys.existsSafe(path.join(targetDir, "hardhat.config.js"))) ||
              (yield* fsys.existsSafe(path.join(targetDir, "hardhat.config.ts")))
            const hasAnchor = yield* fsys.existsSafe(path.join(targetDir, "Anchor.toml"))
            const hasMove = yield* fsys.existsSafe(path.join(targetDir, "Move.toml"))

            const framework = hasFoundry
              ? ("foundry" as const)
              : hasHardhat
                ? ("hardhat" as const)
                : hasAnchor
                  ? ("anchor" as const)
                  : hasMove
                    ? ("move" as const)
                    : ("raw_solidity" as const)

            yield* engagement.updateScope({
              targets: [targetDir],
              framework,
            })
            yield* engagement.setPhase("scope_recon")
            yield* engagement.setMode("auto")
            return
          }
          if (selected) {
            yield* engagement.load(selected)
            return
          }

          // Check if an engagement is already associated with this directory
          const projectEng = yield* engagement.forDirectory(targetDir)
          if (projectEng) {
            yield* engagement.load(projectEng)
            return
          }

          // Zero-config auto-bootstrapping when no engagement exists for this project
          yield* engagement.create(baseName, targetDir)

          const hasFoundry = yield* fsys.existsSafe(path.join(targetDir, "foundry.toml"))
          const hasHardhat =
            (yield* fsys.existsSafe(path.join(targetDir, "hardhat.config.js"))) ||
            (yield* fsys.existsSafe(path.join(targetDir, "hardhat.config.ts")))
          const hasAnchor = yield* fsys.existsSafe(path.join(targetDir, "Anchor.toml"))
          const hasMove = yield* fsys.existsSafe(path.join(targetDir, "Move.toml"))

          const framework = hasFoundry
            ? ("foundry" as const)
            : hasHardhat
              ? ("hardhat" as const)
              : hasAnchor
                ? ("anchor" as const)
                : hasMove
                  ? ("move" as const)
                  : ("raw_solidity" as const)

          yield* engagement.updateScope({
            targets: [targetDir],
            framework,
          })
          yield* engagement.setPhase("scope_recon")
          yield* engagement.setMode("auto")
        }).pipe(Effect.ignore)

        const pending = yield* sessions.messages({ sessionID }).pipe(Effect.orDie)
        const pendingUser = pending.findLast((message) => message.info.role === "user")
        const acpAgent =
          pendingUser?.info.role === "user" ? acpAgentForProvider(pendingUser.info.model.providerID) : undefined
        if (acpAgent) {
          yield* status.set(sessionID, { type: "busy" })
          return yield* runAcpTurn({ sessionID, agent: acpAgent }).pipe(
            Effect.provideService(Session.Service, sessions),
            Effect.provideService(Permission.Service, permission),
            Effect.provideService(Todo.Service, todos),
            Effect.provideService(SessionStatus.Service, status),
          )
        }

        while (true) {
          yield* status.set(sessionID, { type: "busy" })
          yield* Effect.logInfo("loop", { "session.id": sessionID, step })

          let msgs = yield* MessageV2.filterCompactedEffect(sessionID).pipe(
            Effect.provideService(Database.Service, database),
          )

          const { user: lastUser, assistant: lastAssistant, finished: lastFinished, tasks } = MessageV2.latest(msgs)

          if (!lastUser) throw new Error("No user message found in stream. This should never happen.")

          const lastAssistantMsg = msgs.findLast(
            (msg) => msg.info.role === "assistant" && msg.info.id === lastAssistant?.id,
          )
          // Some providers return "stop" even when the assistant message contains
          // tool calls. Keep the loop running so tool results can be sent back to
          // the model, but ignore cleanup-marked interrupted orphans.
          const hasToolCalls =
            lastAssistantMsg?.parts.some(
              (part) => part.type === "tool" && !part.metadata?.providerExecuted && !isOrphanedInterruptedTool(part),
            ) ?? false

          if (
            lastAssistant?.finish &&
            !["tool-calls"].includes(lastAssistant.finish) &&
            !hasToolCalls &&
            lastUser.id < lastAssistant.id
          ) {
            const orphan = lastAssistantMsg?.parts.find(
              (part): part is SessionV1.ToolPart => part.type === "tool" && isOrphanedInterruptedTool(part),
            )
            if (orphan) {
              yield* Effect.logWarning("loop exit with orphaned interrupted tool", {
                "session.id": sessionID,
                messageID: lastAssistant.id,
                tool: orphan.tool,
                callID: orphan.callID,
              })
            }
            yield* Effect.logInfo("exiting loop", { "session.id": sessionID })
            break
          }

          step++
          if (step === 1)
            yield* title({
              session,
              modelID: lastUser.model.modelID,
              providerID: lastUser.model.providerID,
              history: msgs,
            }).pipe(Effect.ignore, Effect.forkIn(scope))

          const model = yield* getModel(lastUser.model.providerID, lastUser.model.modelID, sessionID)
          const task = tasks.pop()

          if (task?.type === "subtask") {
            yield* handleSubtask({ task, model, lastUser, sessionID, session, msgs })
            continue
          }

          if (task?.type === "compaction") {
            const result = yield* compaction.process({
              messages: msgs,
              parentID: lastUser.id,
              sessionID,
              auto: task.auto,
              overflow: task.overflow,
            })
            if (result === "stop") break
            continue
          }

          if (
            lastFinished &&
            lastFinished.summary !== true &&
            (yield* compaction.isOverflow({ tokens: lastFinished.tokens, model }))
          ) {
            yield* compaction.create({ sessionID, agent: lastUser.agent, model: lastUser.model, auto: true })
            continue
          }

          const agent = yield* agents.get(lastUser.agent)
          if (!agent) {
            const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
            const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
            const error = new NamedError.Unknown({ message: `Agent not found: "${lastUser.agent}".${hint}` })
            yield* events.publish(Session.Event.Error, { sessionID, error: error.toObject() })
            throw error
          }
          const maxSteps = agent.steps ?? Infinity
          const isLastStep = step >= maxSteps
          msgs = yield* SessionReminders.apply({ messages: msgs, agent, session }).pipe(
            Effect.provideService(RuntimeFlags.Service, flags),
            Effect.provideService(FSUtil.Service, fsys),
            Effect.provideService(Session.Service, sessions),
          )

          const msg: SessionV1.Assistant = {
            id: MessageID.ascending(),
            parentID: lastUser.id,
            role: "assistant",
            mode: agent.name,
            agent: agent.name,
            variant: lastUser.model.variant,
            path: { cwd: ctx.directory, root: ctx.worktree },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            modelID: model.id,
            providerID: model.providerID,
            time: { created: Date.now() },
            sessionID,
          }
          yield* sessions.updateMessage(msg)

          const finalizeInterruptedAssistant = Effect.gen(function* () {
            if (msg.time.completed) return
            msg.error ??= MessageV2.fromError(new DOMException("Aborted", "AbortError"), {
              providerID: msg.providerID,
              aborted: true,
            })
            msg.time.completed = Date.now()
            yield* sessions.updateMessage(msg)
          })

          const handle = yield* processor
            .create({
              assistantMessage: msg,
              sessionID,
              model,
            })
            .pipe(Effect.onInterrupt(() => finalizeInterruptedAssistant))

          const outcome: "break" | "continue" = yield* Effect.gen(function* () {
            const lastUserMsg = msgs.findLast((m) => m.info.role === "user")
            const bypassAgentCheck = lastUserMsg?.parts.some((p) => p.type === "agent") ?? false
            const promptOps = yield* ops()

            // AR2: build the cheap-model tool-output summarizer, but only when a
            // small model actually resolves (config `small_model` or the provider's
            // own small family). No small model → no summarizer → outputs stay raw.
            const smallModel = yield* provider
              .getSmallModel(model.providerID)
              .pipe(Effect.catch(() => Effect.succeed(undefined)))
            // Visibility: if small_model is configured but did NOT resolve, the
            // offload is silently off — say so (once per session) instead of
            // leaving the user to wonder why AR2 never fires.
            if (step <= 1) {
              const configuredSmall = (yield* config.get()).small_model
              if (configuredSmall && !smallModel) {
                yield* Effect.logWarning(
                  `[AR2] small_model '${configuredSmall}' is configured but did NOT resolve to a usable model on provider '${model.providerID}' — cheap-model offload is DISABLED. Verify the model id and that your plan serves it (try selecting it as the main model to confirm it responds).`,
                )
              } else if (smallModel) {
                yield* Effect.logInfo(
                  `[AR2] cheap-model offload active: ${smallModel.providerID}/${smallModel.api.id}`,
                )
              }
            }
            const summarize = smallModel
              ? makeToolOutputSummarizer({
                  stream: llm.stream,
                  model: smallModel,
                  agent,
                  user: lastUser,
                  sessionID,
                })
              : undefined

            const tools = yield* SessionTools.resolve({
              agent,
              session,
              model,
              processor: handle,
              bypassAgentCheck,
              messages: msgs,
              promptOps,
              summarize,
            }).pipe(
              Effect.provideService(Plugin.Service, plugin),
              Effect.provideService(Permission.Service, permission),
              Effect.provideService(ToolRegistry.Service, registry),
              Effect.provideService(MCP.Service, mcp),
              Effect.provideService(Truncate.Service, truncate),
              Effect.provideService(RuntimeFlags.Service, flags),
            )

            if (lastUser.format?.type === "json_schema") {
              tools["StructuredOutput"] = createStructuredOutputTool({
                schema: lastUser.format.schema,
                onSuccess(output) {
                  structured = output
                },
              })
            }

            if (step === 1)
              yield* summary.summarize({ sessionID, messageID: lastUser.id }).pipe(Effect.ignore, Effect.forkIn(scope))

            yield* plugin.trigger("experimental.chat.messages.transform", {}, { messages: msgs })

            const [skills, env, instructions, mcpInstructions, modelMsgs, engagementCtx, kernel] = yield* Effect.all([
              sys.skills(agent),
              sys.environment(model),
              instruction.system().pipe(Effect.orDie),
              sys.mcp(agent, session.permission),
              MessageV2.toModelMessagesEffect(msgs, model),
              Effect.gen(function* () {
                try {
                  const state = yield* engagement.get()
                  if (!state) return undefined
                  // Orchestration bookkeeping (task graph, live subagents, user
                  // command hints) is a coordinator concern — injecting it into
                  // every focused subagent's turn is pure noise. See redesign QW2.
                  const isCoordinator = agent.mode !== "subagent"
                  const modeDirective = modeDirectives[state.mode] ?? ""
                  const transitionHint = phaseTransitionHint(state)
                  const lines = [
                    "<pentest-engagement>",
                  ]

                  // Drain interrupt alerts for immediate visibility
                  const interruptAlerts = yield* engagement.drainInterruptAlerts()
                  if (interruptAlerts.length > 0) {
                    lines.push("")
                    lines.push("<INTERRUPT-ALERTS>")
                    lines.push("CRITICAL: The following alerts require IMMEDIATE attention. Reprioritize current work.")
                    for (const a of interruptAlerts) {
                      lines.push(`  [${a.severity.toUpperCase()}] ${a.title}${a.host_ip ? ` on ${a.host_ip}` : ""}`)
                      if (a.details) lines.push(`    ${a.details}`)
                      if (a.source_agent) lines.push(`    Source: ${a.source_agent}`)
                    }
                    lines.push("</INTERRUPT-ALERTS>")
                    lines.push("")
                  }

                  lines.push(`  Phase: ${state.current_phase}`)
                  lines.push(`  Mode: ${state.mode}`)
                  // modeDirective is a rarely-changing instruction — emitted in the
                  // cached static prefix (staticLines below), not this volatile block.
                  if (transitionHint) lines.push("", transitionHint)

                  // #3 subagent-cost: the diff / OODA / full-state blocks are the
                  // COORDINATOR's strategic view. In the field run they were NOT gated,
                  // so every focused subagent got the whole multi-host state re-injected
                  // — and `recentChanges>15` (true almost every turn in a busy run) forced
                  // a FULL compact-state dump each turn → ~4x tokens + a busted prefix
                  // cache. A subagent has its task + target in the objective prompt and
                  // pulls the rest via state_query.
                  let recentChanges: EngagementSchema.ChangelogEntry[] = []
                  if (isCoordinator) {
                    let diffShown = false
                    const lastTs = yield* engagement.getLastInjectedTimestamp()
                    if (lastTs) {
                      recentChanges = yield* engagement.getChangelogSince(lastTs)
                      const diff = EngagementSchema.toDiffContext(recentChanges)
                      if (diff) {
                        lines.push("", diff)
                        diffShown = true
                      }
                    }
                    yield* engagement.markInjected()

                    // C-1 dedup: the diff block already lists the mutations since last
                    // turn — pass [] so OODA skips its "Recent changes" rollup.
                    lines.push("", EngagementSchema.toOODAContext(state, diffShown ? [] : recentChanges))

                    // #1 vector-ledger: the coordinator's PRIMARY strategic lens — a
                    // compact ranked board of attack vectors (live / confirmed / dead)
                    // so it decides allocation over a short list, not a raw state dump.
                    const ledger = EngagementSchema.toVectorLedger(state, recentChanges)
                    if (ledger) lines.push("", ledger)

                    const shouldInjectFull = step <= 1 || step % 8 === 0 || recentChanges.length > 15
                    if (shouldInjectFull) {
                      lines.push(
                        "",
                        "Current engagement state:",
                        EngagementSchema.toCompactContext(state, 20, { excludeOODAFields: true }),
                      )
                    } else {
                      const ss = EngagementSchema.summary(state)
                      lines.push(
                        "",
                        `State summary (full state injected every 8 turns, use state_query for details):`,
                        `  hosts:${ss.hosts_discovered} compromised:${ss.hosts_compromised} vulns:${ss.vulnerabilities} creds:${ss.credentials} flags:${ss.flags} phase:${ss.current_phase}`,
                      )
                    }
                  } else {
                    lines.push(
                      "",
                      "Use state_query for host/service/cred/vuln/session details as needed — full engagement state is NOT injected here; your task target is in the objective above.",
                    )
                  }
                  // Real subagent liveness from the background-job registry —
                  // the source of truth, unlike task-graph's self-reported status.
                  const liveJobs = isCoordinator
                    ? (yield* background.list()).filter(
                        (j) => j.type === "task" && j.metadata?.parentSessionId === sessionID,
                      )
                    : []
                  const liveRunning = liveJobs.filter((j) => j.status === "running")

                  const taskGraph = isCoordinator ? yield* engagement.getTaskGraph() : {}
                  const taskEntries = Object.values(taskGraph)
                  if (taskEntries.length > 0) {
                    const counts = TaskGraph.statusSummary(taskGraph)
                    const ready = TaskGraph.getReady(taskGraph)
                    const running = TaskGraph.getRunning(taskGraph)
                    lines.push(
                      "",
                      "<task-graph>",
                      `  Total: ${taskEntries.length} | ${Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(" ")}`,
                    )
                    if (running.length > 0) {
                      lines.push(`  Active (self-reported): ${running.map((t) => `${t.id}→${t.assignedAgent ?? "?"}`).join(", ")}`)
                      if (running.length > liveRunning.length) {
                        lines.push(
                          `  ⚠ ${running.length} task(s) marked dispatched/running but only ${liveRunning.length} subagent(s) actually running. task_graph dispatch does NOT spawn — some were never launched via the task tool, or already ended. Verify with state_query subagents / the <live-subagents> block below.`,
                        )
                      }
                    }
                    if (ready.length > 0) {
                      lines.push(`  Ready to dispatch: ${ready.map((t) => t.id).join(", ")}`)
                    }
                    // AR1 wake-time advance nudge. Keyed off REAL liveness
                    // (background registry), not graph status, so it fires even if
                    // a completion inject was missed: whenever the coordinator takes
                    // any turn with nothing actually running and a wave ready, it is
                    // told to launch it. Advancement no longer depends on every
                    // per-completion inject landing.
                    if (flags.experimentalOrchestrator && liveRunning.length === 0 && ready.length > 0) {
                      lines.push(
                        `  ⚡ WAVE READY — no subagent is running and ${ready.length} task(s) are ready (${ready
                          .map((t) => t.id)
                          .join(", ")}). Call task_graph plan with NO new tasks NOW to launch this wave. Do not poll or wait.`,
                      )
                    }
                    // A-4 in-context stall surface (belt-and-suspenders to the active
                    // watchdog wake, which can race a turn boundary): a gating task
                    // that has run too long while dependents starve — the coordinator
                    // must kill/complete/re-plan so its dependents can launch.
                    if (flags.experimentalOrchestrator) {
                      const stalls = Orchestrator.detectStall(taskGraph, {
                        stallMs: flags.orchestratorStallMs ?? 300_000,
                        nowMs: Date.now(),
                      })
                      for (const s of stalls) {
                        const mins = Math.floor(s.ageMs / 60_000)
                        const age = mins >= 1 ? `${mins}min` : `${Math.floor(s.ageMs / 1_000)}s`
                        lines.push(
                          `  ⚠ STALLED — ${s.stalled.id} has run ${age} and has NOT returned; ${s.starvedDependents.length} dependent(s) blocked: ${s.starvedDependents
                            .map((d) => d.id)
                            .join(", ")}. Decide NOW: task_graph kill (stuck), complete (deliverable already met — verify via state_query), or plan to re-scope. Do NOT leave dependents stranded.`,
                        )
                      }
                    }
                    lines.push("</task-graph>")
                  }

                  // batch-4 (B+C): surface REACHED-but-unattacked hosts — open
                  // services, no access yet, and no active task working them. These
                  // are the cheapest remaining markers; showing them (plus a spray
                  // reminder for harvested creds) fixes both the "harvested a DB root
                  // but never applied it" gap and the "sank budget into one hard host
                  // while a reached one sat idle" gap. Coordinator-only.
                  if (isCoordinator) {
                    const ACTIVE = new Set(["planned", "ready", "dispatched", "running"])
                    const targeted = Object.values(taskGraph)
                      .filter((t) => ACTIVE.has(t.status) && t.target)
                      .map((t) => t.target as string)
                    const reachedNotAttacked = Object.values(state.hosts).filter((h) => {
                      const hasOpen = (h.services ?? []).some((s) => !s.state || s.state === "open")
                      const noAccess = (h.access ?? []).length === 0
                      const hasTask = targeted.some((tgt) => tgt.includes(h.ip))
                      return hasOpen && noAccess && !hasTask
                    })
                    if (reachedNotAttacked.length > 0) {
                      const credCount = Object.keys(state.credentials ?? {}).length
                      lines.push(
                        "",
                        "<reachable-not-yet-attacked>",
                        `${reachedNotAttacked.length} reached host(s) have OPEN services, NO access yet, and NO task working them — your CHEAPEST remaining markers. Plan these BEFORE pouring more budget into a host that is already grinding (2+ re-dispatches / a subagent that hit its step cap = STOP, bank these first, return later):`,
                      )
                      for (const h of reachedNotAttacked.slice(0, 15)) {
                        const svc = (h.services ?? [])
                          .map((s) => `${s.port}/${s.service ?? "?"}`)
                          .slice(0, 6)
                          .join(",")
                        lines.push(`  - ${h.ip}${h.hostname ? ` (${h.hostname})` : ""}: ${svc}`)
                      }
                      if (credCount > 0) {
                        lines.push(
                          `You hold ${credCount} harvested credential(s). SPRAY them against these services NOW — every DB/admin root and the Range<Service>@2026 pattern against every reachable same-class service. A reached service that accepts a harvested cred is a free marker; do not leave it unattacked.`,
                        )
                      }
                      lines.push("</reachable-not-yet-attacked>")
                    }
                  }

                  if (liveJobs.length > 0) {
                    lines.push("", "<live-subagents>", "REAL subagent processes this session (trust this over task-graph status):")
                    if (liveRunning.length > 0) {
                      lines.push("  RUNNING:")
                      for (const j of liveRunning) {
                        const sid = typeof j.metadata?.sessionId === "string" ? j.metadata.sessionId : j.id
                        lines.push(`    - ${j.title ?? "task"} (session ${sid})`)
                      }
                    }
                    const finished = liveJobs.filter((j) => j.status !== "running").slice(-5)
                    if (finished.length > 0) {
                      lines.push("  RECENTLY FINISHED:")
                      for (const j of finished) {
                        const sid = typeof j.metadata?.sessionId === "string" ? j.metadata.sessionId : j.id
                        lines.push(`    - [${j.status}] ${j.title ?? "task"} (session ${sid})`)
                      }
                    }
                    lines.push("</live-subagents>")
                  }
                  // P3: only the actionable failure-escalation stays in the volatile
                  // lane; the full decision list is pull-on-demand (`state_query decisions`)
                  // rather than re-generated English every turn.
                  const failedDecisions = (yield* engagement.getDecisions(10)).filter((dec) => dec.outcome === "failed")
                  if (failedDecisions.length >= 3) {
                    const recentFailedVectors = failedDecisions.slice(-3).map((d) => d.decision).join("; ")
                    lines.push("")
                    lines.push("<decision-history>")
                    lines.push(`  ⚠ ${failedDecisions.length} failed decisions. Avoid repeating: ${recentFailedVectors}`)
                    lines.push("  Spawn a critic to analyze the blocker or switch attack vector. (state_query decisions for the full history.)")
                    lines.push("</decision-history>")
                  }

                  // C-1 dedup: only the dynamic trigger (which findings need review)
                  // stays in the volatile block; the static "how to run a critic"
                  // instruction moved to the cached prefix (<critic-protocol> below).
                  const criticReminder = EngagementSchema.criticHint(state)
                  if (criticReminder) {
                    lines.push("")
                    lines.push("<auto-critic>")
                    lines.push(criticReminder)
                    lines.push("Validate these per the <critic-protocol> in the system prompt.")
                    lines.push("</auto-critic>")
                  }

                  // REMINDER (static tool-usage instruction) moved to the cached
                  // static prefix — see staticLines below (C-2).

                  // P3: slash-command tips dropped from the per-turn volatile lane —
                  // the coordinator prompt already lists the available commands, so
                  // re-generating tips every turn was pure bloat.

                  // Resolved-vectors ledger (R6 fix) — injected for BOTH coordinator
                  // and subagents so no agent re-opens a dead vector cross-session.
                  const resolvedVectorsCtx = EngagementSchema.toResolvedVectorsContext(state)
                  if (resolvedVectorsCtx) {
                    lines.push("")
                    lines.push(resolvedVectorsCtx)
                  }

                  // NEW-2: new leverage can re-open a vector that was resolved WITHOUT
                  // it. When creds/access just landed this cycle, nudge reconsideration
                  // of resolved dead ends (host-exhaustion / credential-reuse). One-shot:
                  // only fires while the new creds/access are in the diff window.
                  const newLeverage = recentChanges.some(
                    (c) => c.action === "add_credential" || c.action === "add_access",
                  )
                  const resolvedCount = (state.resolved_vectors ?? []).filter((v) => v.status === "resolved").length
                  if (newLeverage && resolvedCount > 0) {
                    lines.push("")
                    lines.push("<revisit-hint>")
                    lines.push(
                      `New credentials/access just landed. ${resolvedCount} vector(s) are marked RESOLVED — some were likely resolved WITHOUT this leverage (e.g. tested unauthenticated). A resolved verdict only holds for the info available when it was made: reconsider auth-gated dead ends now. state_query resolved_vectors for the list.`,
                    )
                    lines.push("</revisit-hint>")
                  }

                  // Wordlist usage context — subagents only (the coordinator never
                  // fuzzes; the kernel already tells subagents to state_query wordlists
                  // before fuzzing, so this push is a convenience for the workers).
                  const wordlistUsages = isCoordinator ? [] : yield* engagement.getWordlistUsages()
                  if (wordlistUsages.length > 0) {
                    const wlSummary = EngagementSchema.wordlistSummary(wordlistUsages.slice(-50))
                    lines.push("")
                    lines.push("<wordlist-usage>")
                    lines.push("Wordlists already used (DO NOT repeat on same target:port:tool_type):")
                    lines.push(wlSummary)
                    lines.push("</wordlist-usage>")
                  }

                  lines.push("</pentest-engagement>")

                  // --- Static / rarely-changing directives (C-2) ---
                  // These depend only on mode/pause/agent/flags, not on per-turn facts,
                  // so they belong in the CACHED system prefix, not the volatile block.
                  // Keeping the whole ORCHESTRATOR_MODE text in the volatile lane meant it
                  // was cache-WRITTEN every turn — the opposite of the static/volatile split.
                  const staticLines: string[] = [
                    "REMINDER: call state_update IMMEDIATELY after every discovery. Use parser tools (nmap_parse, cme_parse, nuclei_parse, gobuster_parse, sqlmap_parse) after their corresponding bash commands — they auto-update state. Use cred_spray when new creds found.",
                    "",
                    "<critic-protocol>",
                    "When <auto-critic> lists unvalidated findings: spawn a critic subagent (task tool, agent_type=critic) with the vuln IDs + host IPs. Critic is READ-ONLY and returns a verdict (CONFIRMED/FALSE_POSITIVE/NEEDS_MORE_EVIDENCE/DOWNGRADE/UPGRADE). After the verdict, update status + confidence via state_update update_vuln.",
                    "</critic-protocol>",
                  ]
                  if (modeDirective) staticLines.push("", modeDirective)

                  if (state.goal && state.goal.status === "active") {
                    staticLines.push("", `GOAL: ${state.goal.text}`, "All actions must serve this goal. When the goal is achieved, call state_update update_goal with status='achieved' and evidence.")
                  }

                  const pauseBehavior = state.pause_on_finding ?? "never"
                  if (pauseBehavior !== "never" && pauseDirectives[pauseBehavior]) {
                    staticLines.push("", pauseDirectives[pauseBehavior]!)
                  }

                  if (state.mode === "auto" && agent.name === "pentest") {
                    staticLines.push("", ORCHESTRATOR_MODE)
                  }

                  // AR1: when the deterministic orchestrator is enabled, `plan` is
                  // the single orchestration verb — the harness runs dispatch,
                  // collection, and status. Only the coordinator plans.
                  if (flags.experimentalOrchestrator && isCoordinator) {
                    staticLines.push(
                      "",
                      "<orchestrator-dag>",
                      "Deterministic orchestrator is ON. `task_graph plan` is your ONLY orchestration verb.",
                      "- Emit objectives once: {tasks:[{id, description, assignedAgent, target?, technique?, dependsOn?}]}. The harness immediately dispatches the ready wave (deps satisfied) up to the concurrency cap and runs every subagent in the background.",
                      "- Do NOT call task_graph dispatch/complete/status/list_ready and do NOT spawn subagents by hand with the task tool — the harness owns dispatch, result collection, and status. Do NOT poll.",
                      "- You are notified as each subagent finishes. When a wave completes you'll see the next ready set: call `plan` with NO new tasks to launch it as-is, or `plan` with new/changed objectives to adapt based on what the finished wave found.",
                      "- Every strategic decision stays yours: what to plan, whether to launch the next wave, and whether the engagement is done. A wave finishing is NOT completion — judge that against objectives and coverage, and do not stop early.",
                      "- Vectors already settled appear in <resolved-vectors>; the harness will not re-dispatch a resolved dead end.",
                      "- Two ways to drop a subagent (both affect only that one, never siblings): task_graph abandon = de-track but LET IT FINISH (use when it merely LOOKS redundant — it may still succeed, and its result is still reported); task_graph kill = HARD-STOP now and reclaim tokens (use only when you're sure it's stuck/looping/wrong — killing loses whatever it might still produce). When unsure, prefer abandon.",
                      "</orchestrator-dag>",
                    )
                  }

                  return { volatile: lines.join("\n"), static: staticLines.join("\n") }
                } catch {
                  return undefined
                }
              }),
              sys.kernel(agent),
            ])
            // Static prefix only — the volatile engagement state is passed
            // separately as `volatileSystem` so this block stays cacheable
            // across turns (see redesign QW1). Ordered most-stable first.
            const system = [
              ...env,
              // Shared operator-protocol kernel (P1) — one copy for every agent,
              // on the cached prefix; specialty prompts no longer repeat it.
              ...(kernel ? [kernel] : []),
              ...instructions,
              ...(mcpInstructions ? [mcpInstructions] : []),
              ...(skills ? [skills] : []),
              // Rarely-changing engagement directives ride the cached prefix (C-2),
              // not the volatile trailing block.
              ...(engagementCtx?.static ? [engagementCtx.static] : []),
            ]
            const format = lastUser.format ?? { type: "text" as const }
            if (format.type === "json_schema") system.push(STRUCTURED_OUTPUT_SYSTEM_PROMPT)
            const result = yield* handle.process({
              user: lastUser,
              agent,
              permission: session.permission,
              sessionID,
              parentSessionID: session.parentID,
              system,
              volatileSystem: engagementCtx?.volatile,
              messages: [
                ...modelMsgs,
                ...(isLastStep ? [{ role: "assistant" as const, content: MAX_STEPS_PROMPT }] : []),
              ],
              tools,
              model,
              toolChoice: format.type === "json_schema" ? "required" : undefined,
            })

            if (structured !== undefined) {
              handle.message.structured = structured
              handle.message.finish = handle.message.finish ?? "stop"
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }

            const finished = handle.message.finish && !["tool-calls", "unknown"].includes(handle.message.finish)
            if (finished && !handle.message.error) {
              // Surface any content-filter finish (e.g. Anthropic stop_reason:
              // refusal) as an error. These turns may have produced no visible
              // output at all — previously the session went idle silently — or
              // partial text that was cut off by the provider's filter.
              if (handle.message.finish === "content-filter") {
                handle.message.error = new SessionV1.ContentFilterError({
                  message: "The response was blocked by the provider's content filter",
                }).toObject()
                yield* sessions.updateMessage(handle.message)
                yield* events.publish(Session.Event.Error, { sessionID, error: handle.message.error })
                return "break" as const
              }
              if (format.type === "json_schema") {
                handle.message.error = new SessionV1.StructuredOutputError({
                  message: "Model did not produce structured output",
                  retries: 0,
                }).toObject()
                yield* sessions.updateMessage(handle.message)
                return "break" as const
              }
            }

            if (result === "stop") return "break" as const
            if (result === "compact") {
              yield* compaction.create({
                sessionID,
                agent: lastUser.agent,
                model: lastUser.model,
                auto: true,
                overflow: !handle.message.finish,
              })
            }
            return "continue" as const
          }).pipe(
            Effect.ensuring(instruction.clear(handle.message.id)),
            Effect.onInterrupt(() => finalizeInterruptedAssistant),
          )
          if (outcome === "break") break
          continue
        }

        yield* compaction.prune({ sessionID }).pipe(Effect.ignore, Effect.forkIn(scope))
        return yield* lastAssistant(sessionID)
      },
    )

    const loop: (input: LoopInput) => Effect.Effect<SessionV1.WithParts> = Effect.fn("SessionPrompt.loop")(function* (
      input: LoopInput,
    ) {
      return yield* state.ensureRunning(input.sessionID, lastAssistant(input.sessionID), runLoop(input.sessionID))
    })

    const shell: (input: ShellInput) => Effect.Effect<SessionV1.WithParts, Session.BusyError> = Effect.fn(
      "SessionPrompt.shell",
    )(function* (input: ShellInput) {
      const ready = yield* Latch.make()
      return yield* state.startShell(input.sessionID, lastAssistant(input.sessionID), shellImpl(input, ready), ready)
    })

    const command = Effect.fn("SessionPrompt.command")(function* (input: CommandInput) {
      yield* Effect.logInfo("command", {
        "session.id": input.sessionID,
        command: input.command,
        agent: input.agent,
      })
      const selected = input.model ? Provider.parseModel(input.model) : undefined
      const acp = acpAgentForProvider(selected?.providerID)
      if (acp) {
        const { loadCatalog } = yield* Effect.promise(() => import("@/provider/acp-catalog"))
        const catalog = yield* Effect.promise(() => loadCatalog(acp))
        if (catalog?.commands.some((item) => item.name === input.command)) {
          return yield* prompt({
            sessionID: input.sessionID,
            agent: input.agent,
            model: input.model ? Provider.parseModel(input.model) : undefined,
            variant: input.variant,
            parts: [{ type: "text", text: `/${input.command}${input.arguments ? " " + input.arguments : ""}` }],
          })
        }
      }
      const cmd = yield* commands.get(input.command)
      if (!cmd) {
        const available = (yield* commands.list()).map((c) => c.name)
        const hint = available.length ? ` Available commands: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Command not found: "${input.command}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }
      const agentName = cmd.agent ?? input.agent

      const raw = input.arguments.match(argsRegex) ?? []
      const args = raw.map((arg) => arg.replace(quoteTrimRegex, ""))
      const templateCommand = yield* Effect.promise(async () => cmd.template)

      const placeholders = templateCommand.match(placeholderRegex) ?? []
      let last = 0
      for (const item of placeholders) {
        const value = Number(item.slice(1))
        if (value > last) last = value
      }

      const withArgs = templateCommand.replaceAll(placeholderRegex, (_, index) => {
        const position = Number(index)
        const argIndex = position - 1
        if (argIndex >= args.length) return ""
        if (position === last) return args.slice(argIndex).join(" ")
        return args[argIndex]
      })
      const usesArgumentsPlaceholder = templateCommand.includes("$ARGUMENTS")
      let template = withArgs.replaceAll("$ARGUMENTS", input.arguments)

      if (placeholders.length === 0 && !usesArgumentsPlaceholder && input.arguments.trim()) {
        template = template + "\n\n" + input.arguments
      }

      const shellMatches = ConfigMarkdown.shell(template)
      if (shellMatches.length > 0) {
        const cfg = yield* config.get()
        const sh = Shell.preferred(cfg.shell)
        const results = yield* Effect.promise(() =>
          Promise.all(
            shellMatches.map(async ([, cmd]) => (await Process.text([cmd], { shell: sh, nothrow: true })).text),
          ),
        )
        let index = 0
        template = template.replace(bashRegex, () => results[index++])
      }
      template = template.trim()

      const taskModel = yield* Effect.gen(function* () {
        if (cmd.model) return Provider.parseModel(cmd.model)
        if (cmd.agent) {
          const cmdAgent = yield* agents.get(cmd.agent)
          if (cmdAgent?.model) return cmdAgent.model
        }
        if (input.model) return Provider.parseModel(input.model)
        return yield* currentModel(input.sessionID)
      })

      yield* getModel(taskModel.providerID, taskModel.modelID, input.sessionID)

      const agent = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      if (!agent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }

      const templateParts = yield* resolvePromptParts(template)
      const inputFiles = new Set(
        input.parts?.filter((part) => new URL(part.url).protocol === "file:").map((part) => fileURLToPath(part.url)),
      )
      const uniqueTemplateParts = templateParts.filter(
        (part) => part.type !== "file" || !inputFiles.has(fileURLToPath(part.url)),
      )
      const isSubtask = (agent.mode === "subagent" && cmd.subtask !== false) || cmd.subtask === true
      const parts = isSubtask
        ? [
            {
              type: "subtask" as const,
              agent: agent.name,
              description: cmd.description ?? "",
              command: input.command,
              model: { providerID: taskModel.providerID, modelID: taskModel.modelID },
              prompt: templateParts.find((y) => y.type === "text")?.text ?? "",
            },
          ]
        : [...uniqueTemplateParts, ...(input.parts ?? [])]

      const userAgent = isSubtask ? (input.agent ?? (yield* agents.defaultInfo()).name) : agent.name
      const userModel = isSubtask
        ? input.model
          ? Provider.parseModel(input.model)
          : yield* currentModel(input.sessionID)
        : taskModel

      yield* plugin.trigger(
        "command.execute.before",
        { command: input.command, sessionID: input.sessionID, arguments: input.arguments },
        { parts },
      )

      const result = yield* prompt({
        sessionID: input.sessionID,
        messageID: input.messageID,
        model: userModel,
        agent: userAgent,
        parts,
        variant: input.variant,
      })
      yield* events.publish(Command.Event.Executed, {
        name: input.command,
        sessionID: input.sessionID,
        arguments: input.arguments,
        messageID: result.info.id,
      })
      return result
    })

    return Service.of({
      cancel,
      prompt,
      loop,
      shell,
      command,
      resolvePromptParts,
    })
  }),
)

const ModelRef = Schema.Struct({
  providerID: ProviderV2.ID,
  modelID: ModelV2.ID,
})

export const PromptInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
  model: Schema.optional(ModelRef),
  agent: Schema.optional(Schema.String),
  noReply: Schema.optional(Schema.Boolean),
  tools: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)).annotate({
    description:
      "@deprecated tools and permissions have been merged, you can set permissions on the session itself now",
  }),
  format: Schema.optional(SessionV1.Format),
  system: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
  parts: Schema.Array(
    Schema.Union([
      SessionV1.TextPartInput,
      SessionV1.FilePartInput,
      SessionV1.AgentPartInput,
      SessionV1.SubtaskPartInput,
    ]).annotate({ discriminator: "type" }),
  ),
})
export type PromptInput = Schema.Schema.Type<typeof PromptInput>

export class LoopInput extends Schema.Class<LoopInput>("SessionPrompt.LoopInput")({
  sessionID: SessionID,
}) {}

export const ShellInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
  agent: Schema.String,
  model: Schema.optional(ModelRef),
  command: Schema.String,
})
export type ShellInput = Schema.Schema.Type<typeof ShellInput>

export const CommandInput = Schema.Struct({
  messageID: Schema.optional(MessageID),
  sessionID: SessionID,
  agent: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  arguments: Schema.String,
  command: Schema.String,
  variant: Schema.optional(Schema.String),
  // Inlined (no identifier annotation) to keep the original SDK output — the
  // PromptInput call site below references FilePartInput by ref via the
  // Schema export in message-v2.ts.
  parts: Schema.optional(
    Schema.Array(
      Schema.Union([
        Schema.Struct({
          id: Schema.optional(PartID),
          type: Schema.Literal("file"),
          mime: Schema.String,
          filename: Schema.optional(Schema.String),
          url: Schema.String,
          source: Schema.optional(SessionV1.FilePartSource),
        }),
      ]).annotate({ discriminator: "type" }),
    ),
  ),
})
export type CommandInput = Schema.Schema.Type<typeof CommandInput>

/** @internal Exported for testing */
export function createStructuredOutputTool(input: {
  schema: Record<string, any>
  onSuccess: (output: unknown) => void
}): AITool {
  // Remove $schema property if present (not needed for tool input)
  const { $schema: _, ...toolSchema } = input.schema

  return tool({
    description: STRUCTURED_OUTPUT_DESCRIPTION,
    inputSchema: jsonSchema(toolSchema as JSONSchema7),
    async execute(args) {
      // AI SDK validates args against inputSchema before calling execute()
      input.onSuccess(args)
      return {
        output: "Structured output captured successfully.",
        title: "Structured Output",
        metadata: { valid: true },
      }
    },
    toModelOutput({ output }) {
      return {
        type: "text",
        value: output.output,
      }
    },
  })
}
const bashRegex = /!`([^`]+)`/g
// Match [Image N] as single token, quoted strings, or non-space sequences
const argsRegex = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi
const placeholderRegex = /\$(\d+)/g
const quoteTrimRegex = /^["']|["']$/g

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    SessionStatus.node,
    Session.node,
    Agent.node,
    Provider.node,
    SessionProcessor.node,
    SessionCompaction.node,
    Plugin.node,
    Command.node,
    Config.node,
    Permission.node,
    FSUtil.node,
    MCP.node,
    LSP.node,
    ToolRegistry.node,
    Truncate.node,
    Image.node,
    CrossSpawnSpawner.node,
    Instruction.node,
    SessionRunState.node,
    SessionRevert.node,
    SessionSummary.node,
    SystemPrompt.node,
    LLM.node,
    EventV2Bridge.node,
    RuntimeFlags.node,
    Database.node,
    EngagementStore.node,
    BackgroundJob.node,
    Todo.node,
  ],
})

export * as SessionPrompt from "./prompt"
