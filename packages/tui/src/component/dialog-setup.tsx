import { createMemo } from "solid-js"
import { DialogSelect } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { useTheme } from "../context/theme"
import { ProviderRoute } from "@auditcode/core/provider-route"
import { DialogAlert } from "../ui/dialog-alert"

export function DialogSetup() {
  const dialog = useDialog()
  const { theme } = useTheme()
  const options = createMemo(() =>
    ProviderRoute.CATALOG.map((item) => ({
      title: item.primary ? `${item.title}  ·  primary` : item.title,
      value: item.id,
      description: item.summary,
      category: item.primary ? "Google" : "Providers",
    })),
  )

  return (
    <DialogSelect
      title="Choose a provider"
      options={options()}
      onSelect={(option) => {
        const route = option.value
        if (!ProviderRoute.isRouteID(route)) return
        ProviderRoute.writeRoute({ route })
        const detail =
          route === "antigravity"
            ? "Antigravity is the primary Google option. Sign in with the official CLI (`agy login`). auditcode launches unmodified `agy acp` and never reads OAuth tokens."
            : route === "claude"
              ? "Claude subscription login is not offered. Add an Anthropic API key with `auditcode setup` or /connect."
              : route === "chatgpt"
                ? "ChatGPT plan access uses the official Codex ACP adapter. Sign in with Codex itself."
                : route === "grok"
                  ? "Grok plan access uses official `grok agent stdio` after `grok login`."
                  : "Finish credential setup with `auditcode setup` or /connect."
        void DialogAlert.show(dialog, "Provider selected", detail)
      }}
      footer={
        <text fg={theme.textMuted}>
          Official agents keep their own sign-in. API keys stay on this machine.
        </text>
      }
    />
  )
}
