import { AcpClient, mockLaunch, type AcpEvent } from "@auditcode/core/acp/client"
import { mockEnabled, resolveLaunch, type AcpAgentID } from "@auditcode/core/acp/launch"
import { SessionV1 } from "@auditcode/core/v1/session"
import { Effect } from "effect"
import { Permission } from "@/permission"
import { InstanceState } from "@/effect/instance-state"
import { MessageID, PartID, type SessionID } from "./schema"
import { Session } from "./session"
import { Todo } from "./todo"
import { SessionStatus } from "./status"
import { acpProviderLabel } from "@/provider/acp-route"
import { readSelection, readSessionMap, rememberCatalog, writeSelection, writeSessionMap } from "@/provider/acp-catalog"
import type { AcpCatalog } from "@auditcode/core/acp/catalog"

type Live = {
  client: AcpClient
  acpSession: string
  agent: AcpAgentID
  catalog: AcpCatalog
}

const live = new Map<string, Live>()

export function cancelAcp(sessionID: string) {
  const current = live.get(sessionID)
  if (!current) return
  current.client.cancel(current.acpSession)
}

function toolName(kind: string | undefined, title: string) {
  const value = (kind ?? title).toLowerCase()
  if (value.includes("read")) return "read"
  if (value.includes("edit") || value.includes("write") || value.includes("delete") || value.includes("move")) return "edit"
  if (value.includes("search") || value.includes("grep")) return "grep"
  if (value.includes("execute") || value.includes("bash") || value.includes("shell")) return "bash"
  if (value.includes("fetch")) return "webfetch"
  return kind || "acp"
}

function userText(message: SessionV1.WithParts) {
  return message.parts
    .filter((part): part is SessionV1.TextPart => part.type === "text" && !part.synthetic)
    .map((part) => part.text)
    .join("\n")
    .trim()
}

export const runAcpTurn = Effect.fn("SessionAcp.run")(function* (input: {
  sessionID: SessionID
  agent: AcpAgentID
}) {
  const sessions = yield* Session.Service
  const permission = yield* Permission.Service
  const todos = yield* Todo.Service
  const status = yield* SessionStatus.Service
  const ctx = yield* InstanceState.context
  const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
  const messages = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)
  const lastUser = messages.findLast((message) => message.info.role === "user")
  if (!lastUser || lastUser.info.role !== "user") throw new Error("ACP turn is missing the user message")
  const user = lastUser.info

  const prompt = userText(lastUser)
  if (Session.isDefaultTitle(session.title) && prompt) {
    const title = prompt.length > 100 ? prompt.slice(0, 97) + "..." : prompt.split("\n")[0]!
    yield* sessions.setTitle({ sessionID: input.sessionID, title }).pipe(Effect.ignore)
  }

  const assistant: SessionV1.Assistant = yield* sessions.updateMessage({
    id: MessageID.ascending(),
    role: "assistant",
    parentID: lastUser.info.id,
    sessionID: input.sessionID,
    mode: lastUser.info.agent,
    agent: lastUser.info.agent,
    path: { cwd: ctx.directory, root: ctx.worktree },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: lastUser.info.model.modelID,
    providerID: lastUser.info.model.providerID,
    time: { created: Date.now() },
  })

  const finish = (error?: string) =>
    sessions.updateMessage({
      ...assistant,
      time: { created: assistant.time.created, completed: Date.now() },
      finish: error ? "error" : "stop",
      error: error ? { name: "UnknownError", data: { message: error } } : undefined,
    })

  const launch = mockEnabled() ? mockLaunch() : resolveLaunch(input.agent)
  if (!launch) {
    const message = `${acpProviderLabel(input.agent)} is not installed, so this ACP session cannot start.`
    yield* sessions.updatePart({
      id: PartID.ascending(),
      sessionID: input.sessionID,
      messageID: assistant.id,
      type: "text",
      text: message,
      time: { start: Date.now(), end: Date.now() },
    })
    yield* finish(message)
    return yield* lastAssistant(sessions, input.sessionID)
  }

  let current = live.get(input.sessionID)
  if (!current || current.agent !== input.agent) {
    current?.client.close()
    const client = new AcpClient(launch, ctx.directory)
    try {
      const init = yield* Effect.promise(() => client.initialize())
      if (!mockEnabled() && init.authMethods?.length) {
        yield* Effect.promise(() => client.authenticate(init.authMethods![0]!.id)).pipe(Effect.ignore)
      }
      const saved = readSessionMap()[input.sessionID]
      const catalog = yield* Effect.promise(async () => {
        if (saved) {
          const resumed = await client.resumeSession(saved).catch(() => undefined)
          if (resumed?.sessionId) return resumed
          const loaded = await client.loadSession(saved).catch(() => undefined)
          if (loaded?.sessionId) return loaded
        }
        return client.openSession()
      })
      rememberCatalog(input.agent, catalog)
      writeSessionMap(input.sessionID, catalog.sessionId)
      current = { client, acpSession: catalog.sessionId, agent: input.agent, catalog }
      live.set(input.sessionID, current)
      yield* Effect.promise(() => applySelection(current!, user.model.modelID, user.agent))
    } catch (error) {
      client.close()
      const message = error instanceof Error ? error.message : "Could not start the ACP session."
      yield* sessions.updatePart({
        id: PartID.ascending(),
        sessionID: input.sessionID,
        messageID: assistant.id,
        type: "text",
        text: message,
        time: { start: Date.now(), end: Date.now() },
      })
      yield* finish(message)
      return yield* lastAssistant(sessions, input.sessionID)
    }
  }

  yield* Effect.promise(() => applySelection(current!, user.model.modelID, user.agent))

  const queue: AcpEvent[] = []
  let wake: (() => void) | undefined
  current.client.onEvent((event) => {
    queue.push(event)
    wake?.()
  })

  let textPart: SessionV1.TextPart | undefined
  let thoughtPart: SessionV1.ReasoningPart | undefined
  let sawContent = false
  const tools = new Map<string, SessionV1.ToolPart>()

  const closeText = Effect.fn("SessionAcp.closeText")(function* () {
    if (!textPart) return
    textPart = { ...textPart, time: { start: textPart.time?.start ?? Date.now(), end: Date.now() } }
    yield* sessions.updatePart(textPart)
    textPart = undefined
  })

  const closeThought = Effect.fn("SessionAcp.closeThought")(function* () {
    if (!thoughtPart) return
    thoughtPart = { ...thoughtPart, time: { start: thoughtPart.time.start, end: Date.now() } }
    yield* sessions.updatePart(thoughtPart)
    thoughtPart = undefined
  })

  const appendText = Effect.fn("SessionAcp.appendText")(function* (chunk: string, replace = false) {
    yield* closeThought()
    if (replace && textPart) {
      textPart = { ...textPart, text: chunk }
      yield* sessions.updatePart(textPart)
      return
    }
    if (!textPart) {
      textPart = {
        id: PartID.ascending(),
        sessionID: input.sessionID,
        messageID: assistant.id,
        type: "text",
        text: chunk,
        time: { start: Date.now() },
      }
      yield* sessions.updatePart(textPart)
      return
    }
    textPart = { ...textPart, text: textPart.text + chunk }
    yield* sessions.updatePartDelta({
      sessionID: input.sessionID,
      messageID: assistant.id,
      partID: textPart.id,
      field: "text",
      delta: chunk,
    })
  })

  const appendThought = Effect.fn("SessionAcp.appendThought")(function* (chunk: string, replace = false) {
    yield* closeText()
    if (replace && thoughtPart) {
      thoughtPart = { ...thoughtPart, text: chunk }
      yield* sessions.updatePart(thoughtPart)
      return
    }
    if (!thoughtPart) {
      thoughtPart = {
        id: PartID.ascending(),
        sessionID: input.sessionID,
        messageID: assistant.id,
        type: "reasoning",
        text: chunk,
        time: { start: Date.now() },
      }
      yield* sessions.updatePart(thoughtPart)
      return
    }
    thoughtPart = { ...thoughtPart, text: thoughtPart.text + chunk }
    yield* sessions.updatePartDelta({
      sessionID: input.sessionID,
      messageID: assistant.id,
      partID: thoughtPart.id,
      field: "text",
      delta: chunk,
    })
  })

  const applyTool = Effect.fn("SessionAcp.tool")(function* (event: Extract<AcpEvent, { type: "tool" }>) {
    yield* closeText()
    yield* closeThought()
    const existing = tools.get(event.id)
    const started = existing?.state.status === "running" || existing?.state.status === "completed" ? existing.state.time.start : Date.now()
    const toolInput = event.input ?? (existing && "input" in existing.state ? existing.state.input : {})
    const failed = event.status === "failed"
    const done = event.status === "completed" || failed
    const part: SessionV1.ToolPart = {
      id: existing?.id ?? PartID.ascending(),
      sessionID: input.sessionID,
      messageID: assistant.id,
      type: "tool",
      callID: event.id,
      tool: event.diff ? "edit" : toolName(event.kind, event.title),
      state: done
        ? failed
          ? {
              status: "error",
              input: toolInput,
              error: event.output || event.title,
              time: { start: started, end: Date.now() },
            }
          : {
              status: "completed",
              input: toolInput,
              output: event.output ?? event.diff ?? event.title,
              title: event.title,
              metadata: event.diff ? { diff: event.diff } : {},
              time: { start: started, end: Date.now() },
            }
        : {
            status: "running",
            input: toolInput,
            title: event.title,
            time: { start: started },
          },
    }
    tools.set(event.id, part)
    yield* sessions.updatePart(part)
  })

  const handle = Effect.fn("SessionAcp.event")(function* (event: AcpEvent) {
    if (event.type === "message") {
      sawContent = true
      yield* appendText(event.text, event.replace)
    }
    if (event.type === "thought") {
      sawContent = true
      yield* appendThought(event.text, event.replace)
    }
    if (event.type === "tool") {
      sawContent = true
      yield* applyTool(event)
    }
    if (event.type === "commands" && current) {
      current.catalog = { ...current.catalog, commands: event.commands }
      rememberCatalog(input.agent, current.catalog)
    }
    if (event.type === "mode") writeSelection(input.agent, { mode: event.modeId })
    if (event.type === "plan") {
      yield* todos.update({
        sessionID: input.sessionID,
        todos: event.entries.map((entry) => ({
          content: entry.content,
          status: entry.status ?? "pending",
          priority: entry.priority ?? "medium",
        })),
      })
    }
    if (event.type === "auth") {
      sawContent = true
      yield* appendText((textPart ? "\n\n" : "") + `Sign in: ${event.url}`)
    }
    if (event.type === "permission") {
      const allowed = yield* permission
        .ask({
          sessionID: input.sessionID,
          permission: event.title,
          patterns: [event.title],
          metadata: { title: event.title },
          always: [event.title],
          ruleset: [],
        })
        .pipe(
          Effect.as(true),
          Effect.catch(() => Effect.succeed(false)),
        )
      current!.client.answerPermission(event.id, allowed ? "allow" : "deny")
    }
  })

  yield* status.set(input.sessionID, { type: "busy" })
  const promptDone = current.client.prompt(current.acpSession, prompt).then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  )

  let result: { ok: true } | { ok: false; error: unknown } | undefined
  while (!result || queue.length > 0) {
    while (queue.length > 0) {
      const event = queue.shift()!
      yield* handle(event)
    }
    if (result) break
    result = yield* Effect.promise(
      () =>
        new Promise<{ ok: true } | { ok: false; error: unknown } | undefined>((resolve) => {
          const timer = setTimeout(() => resolve(undefined), 40)
          wake = () => {
            clearTimeout(timer)
            resolve(undefined)
          }
          void promptDone.then((value) => {
            clearTimeout(timer)
            resolve(value)
          })
        }),
    )
  }

  yield* closeText()
  yield* closeThought()
  for (const part of tools.values()) {
    if (part.state.status === "running") {
      yield* sessions.updatePart({
        ...part,
        state: {
          status: "completed",
          input: part.state.input,
          output: part.state.title ?? part.tool,
          title: part.state.title ?? part.tool,
          metadata: {},
          time: { start: part.state.time.start, end: Date.now() },
        },
      })
    }
  }

  if (result && !result.ok) {
    const message = result.error instanceof Error ? result.error.message : "ACP prompt failed"
    yield* appendText((textPart ? "\n\n" : "") + message)
    yield* closeText()
    yield* finish(message)
  } else {
    if (!sawContent) {
      yield* appendText("The ACP agent finished without a reply.")
      yield* closeText()
    }
    yield* finish()
  }

  return yield* lastAssistant(sessions, input.sessionID)
})

async function applySelection(current: Live, modelID: string, modeID: string) {
  const selection = readSelection(current.agent)
  const model = current.catalog.models.some((item) => item.id === modelID)
    ? modelID
    : selection.model ?? current.catalog.currentModelId
  const mode = current.catalog.modes.some((item) => item.id === modeID)
    ? modeID
    : selection.mode ?? current.catalog.currentModeId
  if (model && model !== "acp" && model !== current.catalog.currentModelId) {
    if (current.catalog.setConfigOption) await current.client.setConfigOption(current.acpSession, "model", model).catch(() => undefined)
    else await current.client.setModel(current.acpSession, model).catch(() => undefined)
    current.catalog.currentModelId = model
  }
  if (mode && mode !== current.catalog.currentModeId) {
    if (current.catalog.setConfigOption) await current.client.setConfigOption(current.acpSession, "mode", mode).catch(() => undefined)
    else await current.client.setMode(current.acpSession, mode).catch(() => undefined)
    current.catalog.currentModeId = mode
  }
  if (model || mode) writeSelection(current.agent, { model, mode })
}

const lastAssistant = Effect.fn("SessionAcp.lastAssistant")(function* (sessions: Session.Interface, sessionID: SessionID) {
  const messages = yield* sessions.messages({ sessionID }).pipe(Effect.orDie)
  const match = messages.findLast((message) => message.info.role === "assistant")
  if (!match) throw new Error("ACP turn produced no assistant message")
  return match
})
