import { createSignal, For, onCleanup, onMount } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { AcpClient, mockLaunch } from "@auditcode/core/acp/client"
import { resolveLaunch } from "@auditcode/core/acp/launch"
import { statusFor } from "@auditcode/core/acp/status"
import { useTheme } from "../context/theme"
import { useRoute, useRouteData } from "../context/route"

type Line = { kind: "user" | "agent" | "tool" | "status" | "permission"; text: string }

export function AcpSession() {
  const { theme } = useTheme()
  const route = useRoute()
  const data = useRouteData("acp")
  const dimensions = useTerminalDimensions()
  const [lines, setLines] = createSignal<Line[]>([])
  const [draft, setDraft] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [permission, setPermission] = createSignal<{ id: number; title: string } | undefined>()
  let client: AcpClient | undefined
  let sessionId = ""

  const push = (line: Line) => setLines((current) => [...current, line])

  onMount(() => {
    void start()
  })
  onCleanup(() => client?.close())

  async function start() {
    const status = statusFor(data.agent)
    const useMock = data.mock || process.env.AUDITCODE_ACP_MOCK === "1"
    push({ kind: "status", text: useMock ? "Simulated ACP session. No provider login is used." : status.detail })
    const launch = useMock ? mockLaunch() : resolveLaunch(data.agent)
    if (!launch) {
      push({ kind: "status", text: status.detail })
      return
    }
    if (!useMock && status.signedIn === false) {
      push({ kind: "status", text: status.detail })
    }
    client = new AcpClient(launch, process.cwd())
    client.onEvent((event) => {
      if (event.type === "message") push({ kind: "agent", text: event.text })
      if (event.type === "thought") push({ kind: "status", text: event.text })
      if (event.type === "tool") push({ kind: "tool", text: `${event.title}${event.status ? " · " + event.status : ""}` })
      if (event.type === "status") push({ kind: "status", text: event.text })
      if (event.type === "auth") push({ kind: "status", text: `Sign in: ${event.url}` })
      if (event.type === "permission") {
        setPermission({ id: event.id, title: event.title })
        push({ kind: "permission", text: event.title })
      }
    })
    try {
      const init = await client.initialize()
      push({ kind: "status", text: `${init.agentInfo?.name ?? data.agent} ${init.agentInfo?.version ?? ""}`.trim() })
      if (!useMock && init.authMethods?.some((method) => method.id === "oauth-personal" || method.id === "cached_token")) {
        try {
          await client.authenticate(init.authMethods[0]!.id)
        } catch (error) {
          push({
            kind: "status",
            text: error instanceof Error ? error.message : "Sign-in is required in the official agent.",
          })
        }
      }
      sessionId = await client.newSession()
      push({ kind: "status", text: "Session ready. Type a prompt and press enter." })
    } catch (error) {
      push({ kind: "status", text: error instanceof Error ? error.message : "Could not start the ACP session." })
    }
  }

  async function submit() {
    const text = draft().trim()
    if (!text || !client || !sessionId || busy()) return
    setDraft("")
    push({ kind: "user", text })
    setBusy(true)
    try {
      await client.prompt(sessionId, text)
    } catch (error) {
      push({ kind: "status", text: error instanceof Error ? error.message : "Prompt failed" })
    }
    setBusy(false)
  }

  useKeyboard((event) => {
    if (event.name === "escape") {
      route.navigate({ type: "home" })
      return
    }
    const pending = permission()
    if (pending && (event.name === "y" || event.name === "return")) {
      client?.answerPermission(pending.id, "allow")
      setPermission(undefined)
      push({ kind: "status", text: "Allowed" })
      return
    }
    if (pending && event.name === "n") {
      client?.answerPermission(pending.id, "deny")
      setPermission(undefined)
      push({ kind: "status", text: "Denied" })
      return
    }
    if (event.name === "return") {
      void submit()
      return
    }
    if (event.name === "backspace") {
      setDraft((value) => value.slice(0, -1))
      return
    }
    if (event.sequence && event.sequence.length === 1 && !event.ctrl && !event.meta) {
      setDraft((value) => value + event.sequence)
    }
  })

  const width = () => Math.max(56, Math.min(100, dimensions().width - 6))

  return (
    <box flexGrow={1} flexDirection="column" backgroundColor={theme.background} paddingLeft={2} paddingRight={2}>
      <box flexDirection="row" justifyContent="space-between" paddingTop={1}>
        <text fg={theme.primary}>
          <b>auditcode</b>
        </text>
        <text fg={theme.textMuted}>{data.agent} · ACP session · esc home</text>
      </box>
      <box flexGrow={1} border borderColor={theme.border} marginTop={1} paddingLeft={1} paddingRight={1}>
        <For each={lines()}>
          {(line) => (
            <text
              fg={
                line.kind === "user"
                  ? theme.secondary
                  : line.kind === "tool"
                    ? theme.primary
                    : line.kind === "permission"
                      ? theme.warning
                      : line.kind === "status"
                        ? theme.textMuted
                        : theme.text
              }
            >
              {line.kind === "user" ? "you  " : line.kind === "agent" ? "agent  " : ""}
              {line.text}
            </text>
          )}
        </For>
      </box>
      <box width="100%" alignItems="center" marginTop={1} marginBottom={1}>
        <box width={width()} border borderColor={theme.borderActive} paddingLeft={1} paddingRight={1}>
          <text fg={theme.text}>{draft() || (busy() ? "Working…" : "Ask the agent…")}</text>
        </box>
      </box>
    </box>
  )
}
