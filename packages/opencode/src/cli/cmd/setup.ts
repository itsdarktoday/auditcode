import { UI } from "../ui"
import * as Prompt from "../effect/prompt"
import { effectCmd } from "../effect-cmd"
import { Effect, Option } from "effect"
import { ProviderRoute } from "@auditcode/core/provider-route"
import { Auth } from "../../auth"
import { probeAcp } from "@auditcode/core/acp/client"
import { antigravityInstallHint, resolveLaunch } from "@auditcode/core/acp/launch"
import { statusFor } from "@auditcode/core/acp/status"

const promptValue = <Value>(value: Option.Option<Value>) => {
  if (Option.isNone(value)) return Effect.die(new UI.CancelledError())
  return Effect.succeed(value.value)
}

export async function needsSetup() {
  return !ProviderRoute.readRoute()
}

export const SetupCommand = effectCmd({
  command: "setup",
  describe: "choose how auditcode signs in to a model provider",
  instance: false,
  builder: (yargs) =>
    yargs.option("list", {
      type: "boolean",
      describe: "print the provider catalog and exit",
      default: false,
    }),
  handler: Effect.fn("Cli.setup")(function* (args) {
    if (args.list) {
      UI.empty()
      process.stdout.write(UI.logo() + "\n\n")
      process.stdout.write("Choose a provider\n\n")
      for (const item of ProviderRoute.CATALOG) {
        const mark = item.primary ? "▸" : " "
        process.stdout.write(`${mark} ${item.title}\n    ${item.summary}\n    ${item.billing}\n\n`)
      }
      return
    }
    yield* runSetup()
  }),
})

export const runSetup = Effect.fn("Cli.setup.run")(function* () {
  const auth = yield* Auth.Service
  UI.empty()
  yield* Prompt.intro("auditcode  ·  choose a provider")
  yield* Prompt.log.info(
    [
      "Google subscription access goes through official Antigravity ACP.",
      "auditcode never reads or reuses Antigravity OAuth tokens.",
      "See docs/PROVIDERS.md for the terms basis of each route.",
    ].join("\n"),
  )

  const route = yield* promptValue(
    yield* Prompt.select({
      message: "How should auditcode connect?",
      options: ProviderRoute.CATALOG.map((item) => ({
        label: item.primary ? `${item.title}  ·  primary Google option` : item.title,
        value: item.id,
        hint: item.summary,
      })),
    }),
  )

    if (route === "antigravity") {
    const status = statusFor("antigravity")
    yield* Prompt.log.info(status.detail)
    const launch = resolveLaunch("antigravity")
    if (!launch) {
      yield* Prompt.log.warn(antigravityInstallHint())
      yield* Prompt.log.info("After install, run `agy login` so Antigravity owns the Google sign-in.")
    } else {
      const probe = yield* Effect.promise(() => probeAcp(launch).catch((error: Error) => error))
      if (probe instanceof Error) {
        yield* Prompt.log.warn(`Antigravity ACP probe failed: ${probe.message}`)
      } else {
        yield* Prompt.log.success(
          `${probe.agentInfo?.name ?? "Antigravity ACP Server"} ${probe.agentInfo?.version ?? ""}`.trim(),
        )
        const methods = (probe.authMethods ?? []).map((method) => method.id).join(", ")
        if (methods) yield* Prompt.log.info(`Official auth methods: ${methods}`)
        yield* Prompt.log.info("Sign in with `agy login` or `agy acp --login`. Credentials stay inside Antigravity.")
      }
    }
    ProviderRoute.writeRoute({ route: "antigravity" })
    yield* Prompt.outro("Antigravity selected")
    return
  }

  if (route === "chatgpt") {
    yield* Prompt.log.info(statusFor("codex").detail)
    yield* Prompt.log.info("ChatGPT plan use goes through the official Codex ACP adapter.")
    yield* Prompt.log.info("Sign in with Codex itself (`codex login`). auditcode does not collect ChatGPT tokens.")
    const key = yield* Prompt.password({ message: "Optional OpenAI API key (leave blank to use Codex login)" })
    if (Option.isSome(key) && key.value) {
      yield* Effect.orDie(auth.set("openai", { type: "api", key: key.value }))
    }
    ProviderRoute.writeRoute({ route: "chatgpt" })
    yield* Prompt.outro("ChatGPT / Codex selected")
    return
  }

  if (route === "grok") {
    yield* Prompt.log.info(statusFor("grok").detail)
    yield* Prompt.log.info("Grok plan use goes through official `grok agent stdio` after `grok login`.")
    const key = yield* Prompt.password({ message: "Optional xAI API key (leave blank to use grok login)" })
    if (Option.isSome(key) && key.value) {
      yield* Effect.orDie(auth.set("xai", { type: "api", key: key.value }))
    }
    ProviderRoute.writeRoute({ route: "grok" })
    yield* Prompt.outro("Grok selected")
    return
  }

  if (route === "claude") {
    yield* Prompt.log.warn(
      "Anthropic does not permit third-party apps to offer Claude.ai subscription login. Use an Anthropic API key.",
    )
    const key = yield* promptValue(
      yield* Prompt.password({
        message: "Anthropic API key",
        validate: (value) => (value && value.length > 0 ? undefined : "Required"),
      }),
    )
    yield* Effect.orDie(auth.set("anthropic", { type: "api", key }))
    ProviderRoute.writeRoute({ route: "claude" })
    yield* Prompt.outro("Claude API key saved")
    return
  }

  if (route === "google-ai-studio") {
    const key = yield* promptValue(
      yield* Prompt.password({
        message: "Google AI Studio API key",
        validate: (value) => (value && value.length > 0 ? undefined : "Required"),
      }),
    )
    yield* Effect.orDie(auth.set("google", { type: "api", key }))
    ProviderRoute.writeRoute({ route: "google-ai-studio" })
    yield* Prompt.outro("Google AI Studio key saved")
    return
  }

  const baseURL = yield* promptValue(
    yield* Prompt.text({
      message: "API base URL",
      placeholder: "https://api.openai.com/v1",
    }),
  )
  const model = yield* promptValue(yield* Prompt.text({ message: "Model id", placeholder: "gpt-4.1" }))
  const key = yield* promptValue(
    yield* Prompt.password({
      message: "API key",
      validate: (value) => (value && value.length > 0 ? undefined : "Required"),
    }),
  )
  yield* Effect.orDie(auth.set("custom", { type: "api", key, metadata: { baseURL, model } }))
  ProviderRoute.writeRoute({ route: "custom", baseURL, model })
  yield* Prompt.outro("Custom API saved")
})
