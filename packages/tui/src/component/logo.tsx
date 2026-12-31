import { TextAttributes } from "@opentui/core"
import { For } from "solid-js"
import { useTheme } from "../context/theme"
import { logo, tagline } from "../logo"

export function Logo() {
  const { theme } = useTheme()

  return (
    <box alignItems="center">
      <For each={logo.left}>
        {(line, index) => (
          <box flexDirection="row">
            <text fg={theme.primary} attributes={TextAttributes.BOLD} selectable={false}>
              {line}
            </text>
            <text selectable={false}>{"   "}</text>
            <text fg={theme.secondary} attributes={TextAttributes.BOLD} selectable={false}>
              {logo.right[index()]}
            </text>
          </box>
        )}
      </For>
      <box height={1} />
      <text fg={theme.textMuted} selectable={false}>
        {tagline}
      </text>
    </box>
  )
}
