import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { Tool } from "./tool"
import { mapRepo } from "@/audit/scan"

export const RepoMapTool = Tool.define(
  "repo_map",
  Effect.succeed({
    description: "Map the repository: file counts, languages, manifests, and likely entry points. Use this before a deep audit.",
    parameters: Schema.Struct({
      path: Schema.optional(Schema.String).annotate({ description: "Directory to map. Defaults to the workspace." }),
    }),
    execute: (params: { path?: string }) =>
      Effect.gen(function* () {
        const cwd = yield* InstanceState.directory.pipe(Effect.orElseSucceed(() => process.cwd()))
        const mapped = mapRepo(params.path ?? cwd)
        return {
          title: "Repository map",
          metadata: mapped,
          output: JSON.stringify(mapped, null, 2),
        }
      }),
  }),
)
