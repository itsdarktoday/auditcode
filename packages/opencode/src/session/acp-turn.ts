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

type Live = {
  client: AcpClient
  acpSession: string
  agent: AcpAgentID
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
      const acpSession = yield* Effect.promise(() => client.newSession())
      current = { client, acpSession, agent: input.agent }
      live.set(input.sessionID, current)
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

  const queue: AcpEvent[] = []
  let wake: (() => void) | undefined
  current.client.onEvent((event) => {
    queue.push(event)
    wake?.()
  })

  let textPart: SessionV1.TextPart | undefined
  let thoughtPart: SessionV1.ReasoningPart | undefined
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

  const appendText = Effect.fn("SessionAcp.appendText")(function* (chunk: string) {
    yield* closeThought()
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

  const appendThought = Effect.fn("SessionAcp.appendThought")(function* (chunk: string) {
    yield* closeText()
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
      tool: toolName(event.kind, event.title),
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
              output: event.output ?? event.title,
              title: event.title,
              metadata: {},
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
    if (event.type === "message") yield* appendText(event.text)
    if (event.type === "thought") yield* appendThought(event.text)
    if (event.type === "tool") yield* applyTool(event)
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
    if (event.type === "status" || event.type === "auth") {
      yield* appendText((textPart ? "\n\n" : "") + (event.type === "auth" ? `Sign in: ${event.url}` : event.text))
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
    if (!textPart && tools.size === 0) {
      yield* appendText("The ACP agent finished without a reply.")
      yield* closeText()
    }
    yield* finish()
  }

  return yield* lastAssistant(sessions, input.sessionID)
})

const lastAssistant = Effect.fn("SessionAcp.lastAssistant")(function* (sessions: Session.Interface, sessionID: SessionID) {
  const messages = yield* sessions.messages({ sessionID }).pipe(Effect.orDie)
  const match = messages.findLast((message) => message.info.role === "assistant")
  if (!match) throw new Error("ACP turn produced no assistant message")
  return match
})
