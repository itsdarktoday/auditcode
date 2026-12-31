import { ConfigV1 } from "@auditcode/core/v1/config/config"
import { LayerNode } from "@auditcode/core/effect/layer-node"
import { CrossSpawnSpawner } from "@auditcode/core/cross-spawn-spawner"
import { FSUtil } from "@auditcode/core/fs-util"
import { Database } from "@auditcode/core/database/database"
import { expect } from "bun:test"
import { Effect, Layer } from "effect"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Agent as AgentSvc } from "../../src/agent/agent"
import { BackgroundJob } from "../../src/background/job"
import { Command } from "../../src/command"
import { Config } from "../../src/config/config"
import { Env } from "../../src/env"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Format } from "../../src/format"
import { Git } from "../../src/git"
import { Image } from "../../src/image/image"
import { Instruction } from "../../src/session/instruction"
import { LLM } from "../../src/session/llm"
import { LSP } from "../../src/lsp/lsp"
import { MCP } from "../../src/mcp"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { Provider as ProviderSvc } from "../../src/provider/provider"
import { Question } from "../../src/question"
import { Ripgrep } from "@auditcode/core/ripgrep"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { Session } from "../../src/session/session"
import { SessionCompaction } from "../../src/session/compaction"
import { SessionProcessor } from "../../src/session/processor"
import { SessionPrompt } from "../../src/session/prompt"
import { SessionRevert } from "../../src/session/revert"
import { SessionRunState } from "../../src/session/run-state"
import { SessionStatus } from "../../src/session/status"
import { SessionSummary } from "../../src/session/summary"
import { Skill } from "../../src/skill"
import { Snapshot } from "../../src/snapshot"
import { SystemPrompt } from "../../src/session/system"
import { Todo } from "../../src/session/todo"
import { ToolRegistry } from "../../src/tool/registry"
import { Truncate } from "../../src/tool/truncate"
import { MessageV2 } from "../../src/session/message-v2"
import { SessionProjector } from "@auditcode/core/session/projector"
import { ModelV2 } from "@auditcode/core/model"
import { ProviderV2 } from "@auditcode/core/provider"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { TestLLMServer } from "../lib/llm-server"

const summary = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: () => Effect.void,
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)

const lsp = Layer.succeed(
  LSP.Service,
  LSP.Service.of({
    init: () => Effect.void,
    status: () => Effect.succeed([]),
    hasClients: () => Effect.succeed(false),
    touchFile: () => Effect.void,
    diagnostics: () => Effect.succeed({}),
    hover: () => Effect.succeed(undefined),
    definition: () => Effect.succeed([]),
    references: () => Effect.succeed([]),
    implementation: () => Effect.succeed([]),
    documentSymbol: () => Effect.succeed([]),
    workspaceSymbol: () => Effect.succeed([]),
    prepareCallHierarchy: () => Effect.succeed([]),
    incomingCalls: () => Effect.succeed([]),
    outgoingCalls: () => Effect.succeed([]),
  }),
)

const mcp = Layer.succeed(
  MCP.Service,
  MCP.Service.of({
    status: () => Effect.succeed({}),
    clients: () => Effect.succeed({}),
    instructions: () => Effect.succeed([]),
    tools: () => Effect.succeed({}),
    prompts: () => Effect.succeed({}),
    resources: () => Effect.succeed({}),
    resourceTemplates: () => Effect.succeed({}),
    add: () => Effect.succeed({ status: { status: "disabled" as const } }),
    connect: () => Effect.void,
    disconnect: () => Effect.void,
    getPrompt: () => Effect.succeed(undefined),
    readResource: () => Effect.succeed(undefined),
    startAuth: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
    authenticate: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
    finishAuth: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
    removeAuth: () => Effect.void,
    supportsOAuth: () => Effect.succeed(false),
    hasStoredTokens: () => Effect.succeed(false),
    getAuthStatus: () => Effect.succeed("not_authenticated" as const),
  }),
)

const promptRoot = LayerNode.group([
  SessionPrompt.node,
  Session.node,
  SessionProjector.node,
  MessageV2.node,
  Snapshot.node,
  LLM.node,
  Env.node,
  AgentSvc.node,
  Command.node,
  Permission.node,
  Plugin.node,
  Config.node,
  ProviderSvc.node,
  LSP.node,
  MCP.node,
  FSUtil.node,
  BackgroundJob.node,
  SessionStatus.node,
  SessionRunState.node,
  Database.node,
  EventV2Bridge.node,
  Question.node,
  Todo.node,
  ToolRegistry.node,
  Skill.node,
  Git.node,
  Ripgrep.node,
  Format.node,
  Truncate.node,
  SessionProcessor.node,
  Image.node,
  SessionCompaction.node,
  SessionRevert.node,
  Instruction.node,
  SystemPrompt.node,
  CrossSpawnSpawner.node,
  RuntimeFlags.node,
])

const testLLMServerNode = LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] })
const it = testEffect(
  LayerNode.compile(LayerNode.group([promptRoot, testLLMServerNode]), [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, mcp],
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true })],
  ]),
)

function providerCfg(url: string): Partial<ConfigV1.Info> {
  return {
    provider: {
      test: {
        name: "Test",
        id: "test",
        env: [],
        npm: "@ai-sdk/openai-compatible",
        models: {
          "test-model": {
            id: "test-model",
            name: "Test Model",
            attachment: false,
            reasoning: false,
            temperature: false,
            tool_call: true,
            release_date: "2025-01-01",
            limit: { context: 100000, output: 10000 },
            cost: { input: 0, output: 0 },
            options: {},
          },
        },
        options: { apiKey: "test-key", baseURL: url },
      },
    },
  }
}

it.instance("routes each prompt by the selected model", () =>
  Effect.gen(function* () {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "auditcode-acp-route-"))
    const promptLog = path.join(configDir, "acp-prompts.log")
    process.env.AUDITCODE_CONFIG_DIR = configDir
    process.env.AUDITCODE_ACP_MOCK = "1"
    process.env.AUDITCODE_ACP_PROMPT_LOG = promptLog
    fs.writeFileSync(
      path.join(configDir, "route.json"),
      JSON.stringify({ route: "antigravity", model: "gemini-3-flash", updatedAt: new Date().toISOString() }),
    )
    fs.writeFileSync(
      path.join(configDir, "acp-selection.json"),
      JSON.stringify({ antigravity: { model: "gemini-3-flash", mode: "code" } }),
    )

    const { directory } = yield* TestInstance
    const llm = yield* TestLLMServer
    const files = yield* FSUtil.Service
    yield* files.writeWithDirs(path.join(directory, "opencode.json"), JSON.stringify(providerCfg(llm.url)))

    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "route" })

    const acp = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "audit",
      model: { providerID: ProviderV2.ID.make("antigravity"), modelID: ModelV2.ID.make("gemini-3-flash") },
      parts: [{ type: "text", text: "hi" }],
    })
    const acpText = acp.parts.filter((part) => part.type === "text").map((part) => part.text).join("\n")
    expect(acpText).toContain("Hi! How can I help you today?")
    expect(acpText).not.toContain("native provider reply")
    expect(fs.readFileSync(promptLog, "utf8")).toContain("hi")
    expect(yield* llm.hits).toHaveLength(0)

    yield* llm.text("native provider reply")
    const native = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "audit",
      model: { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") },
      parts: [{ type: "text", text: "native please" }],
    })
    const nativeText = native.parts.filter((part) => part.type === "text").map((part) => part.text).join("\n")
    expect(nativeText).toContain("native provider reply")
    expect(nativeText).not.toContain("Antigravity")
    expect(fs.readFileSync(promptLog, "utf8").trim().split("\n")).toEqual(["hi"])
    expect(yield* llm.hits).toHaveLength(1)

    const fresh = yield* sessions.create({ title: "fresh" })
    yield* llm.text("fresh native reply")
    const again = yield* prompt.prompt({
      sessionID: fresh.id,
      agent: "audit",
      model: { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") },
      parts: [{ type: "text", text: "still native" }],
    })
    const againText = again.parts.filter((part) => part.type === "text").map((part) => part.text).join("\n")
    expect(againText).toContain("fresh native reply")
    expect(fs.readFileSync(promptLog, "utf8").trim().split("\n")).toEqual(["hi"])
    expect(yield* llm.hits).toHaveLength(2)
  }),
)
