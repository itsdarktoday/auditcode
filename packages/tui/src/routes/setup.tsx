import { createMemo, createSignal, For } from "solid-js"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { ProviderRoute } from "@auditcode/core/provider-route"
import { statusFor } from "@auditcode/core/acp/status"
import { useTheme } from "../context/theme"
import { useRoute } from "../context/route"
import { useSync } from "../context/sync"
import { Logo } from "../component/logo"

const ACP_ROUTE = {
  antigravity: "antigravity",
  chatgpt: "codex",
  grok: "grok",
} as const

export function Setup() {
  const { theme } = useTheme()
  const route = useRoute()
  const sync = useSync()
  const dimensions = useTerminalDimensions()
  const [index, setIndex] = createSignal(0)
  const [note, setNote] = createSignal("Official agents keep their own sign-in. auditcode never reads their tokens.")
  const width = createMemo(() => Math.max(52, Math.min(78, dimensions().width - 8)))

  const choose = (id: (typeof ProviderRoute.ROUTES)[number]) => {
    ProviderRoute.writeRoute({ route: id })
    if (id === "antigravity" || id === "chatgpt" || id === "grok") {
      const agent = ACP_ROUTE[id]
      const status = statusFor(agent)
      if (!status.installed && process.env.AUDITCODE_ACP_MOCK !== "1") {
        setNote(status.detail)
        return
      }
      void sync.bootstrap()
      route.navigate({ type: "home" })
      return
    }
    setNote(
      id === "claude"
        ? "Claude uses an Anthropic API key. Run `auditcode setup` to save it, then return home."
        : "Save the API key with `auditcode setup`, then start an audit from home.",
    )
    route.navigate({ type: "home" })
  }

  useKeyboard((event) => {
    if (event.name === "up") setIndex((value) => Math.max(0, value - 1))
    if (event.name === "down") setIndex((value) => Math.min(ProviderRoute.CATALOG.length - 1, value + 1))
    if (event.name === "return") choose(ProviderRoute.CATALOG[index()]!.id)
    if (event.name === "escape") route.navigate({ type: "home" })
  })

  return (
    <box flexGrow={1} alignItems="center" justifyContent="center" backgroundColor={theme.background}>
      <Logo />
      <box height={1} />
      <box
        width={width()}
        border
        borderColor={theme.borderActive}
        backgroundColor={theme.backgroundPanel}
        paddingLeft={2}
        paddingRight={2}
        paddingTop={1}
        paddingBottom={1}
      >
        <text fg={theme.primary}>
          <b>Choose a provider</b>
        </text>
        <text fg={theme.textMuted}>↑↓ move   enter select   esc home</text>
        <box height={1} />
        <For each={ProviderRoute.CATALOG}>
          {(item, itemIndex) => {
            const active = () => itemIndex() === index()
            return (
              <box
                backgroundColor={active() ? theme.primary : theme.backgroundPanel}
                paddingLeft={1}
                paddingRight={1}
              >
                <text fg={active() ? theme.background : theme.text}>
                  {item.primary ? "▸ " : "  "}
                  {item.title}
                </text>
                <text fg={active() ? theme.background : theme.textMuted}>{item.summary}</text>
              </box>
            )
          }}
        </For>
      </box>
      <box height={1} />
      <box width={width()}>
        <text fg={theme.textMuted}>{note()}</text>
      </box>
    </box>
  )
}
