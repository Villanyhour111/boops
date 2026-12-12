import { type ArtifactId, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as Artifacts from "../../../artifacts/Artifacts.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { ArtifactToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const toFailure = (error: { readonly _tag: string; readonly message: string }) =>
  new OrchestratorMcpFailure({
    code: error._tag === "ArtifactsError" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

const reference = (artifact: Artifacts.StoredArtifact) => ({
  artifactId: artifact.id,
  title: artifact.title,
  version: artifact.versions.at(-1)?.version ?? 1,
});

const requireArtifactId = (artifactId: ArtifactId | undefined, action: string) =>
  artifactId === undefined
    ? Effect.fail(invalid(`${action} needs artifact_id. Call with action "list" to find it.`))
    : Effect.succeed(artifactId);

export const layer = McpToolAccess.toLayer(ArtifactToolkit, {
  artifact: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* loadCaller();
      yield* assertNotLinked(caller, "keep artifacts on this machine");
      if (caller.caller === undefined) {
        return yield* invalid("Only a bot's own thread can use artifacts.");
      }
      const projectId = caller.caller.projectId;
      const threadId = caller.caller.id;
      const artifacts = yield* Artifacts.Artifacts;
      // A bot reaches only its own artifacts; another bot's id reads as unknown.
      const owned = (artifactId: ArtifactId) =>
        artifacts.get(artifactId).pipe(
          Effect.filterOrFail(
            (artifact) => artifact.projectId === projectId,
            () =>
              invalid(`No artifact ${artifactId} in this bot. Call with action "list" to find it.`),
          ),
        );

      switch (input.action) {
        case "publish": {
          const filePath = input.file_path?.trim();
          if (!filePath || !filePath.startsWith("/")) {
            return yield* invalid("publish needs file_path, the HTML file's absolute path.");
          }
          if (input.artifact_id !== undefined) yield* owned(input.artifact_id);
          const artifact = yield* artifacts.publishFile({
            projectId,
            threadId,
            filePath,
            title: input.title,
            description: input.description,
            artifactId: input.artifact_id,
          });
          const ref = reference(artifact);
          return {
            artifact: ref,
            message:
              ref.version === 1
                ? `Published ${artifact.id}. The thread shows its card; don't describe the page.`
                : `Published version ${ref.version} of ${artifact.id}. The thread shows its card; don't describe the page.`,
          };
        }
        case "list": {
          const list = yield* artifacts.list(projectId);
          return {
            artifacts: list.map((artifact) => ({
              artifact_id: artifact.id,
              title: artifact.title,
              description: artifact.description,
              versions: artifact.versions.length,
              updated_at: artifact.updatedAt,
              file_path: artifact.sourcePath,
            })),
            message:
              list.length === 0 ? "This bot has no artifacts yet." : `${list.length} artifacts.`,
          };
        }
        case "read": {
          const artifactId = yield* requireArtifactId(input.artifact_id, "read");
          yield* owned(artifactId);
          const source = yield* artifacts.source(artifactId);
          return {
            file_path: source.path,
            message: source.isOriginal
              ? "This is the file it was published from, unchanged since. Edit it and publish it again."
              : `The published file changed or is gone; this is a copy of the latest version. Copy it to a working file, edit that, and publish it with artifact_id "${artifactId}".`,
          };
        }
        case "read_data":
        case "write_data": {
          const artifactId = yield* requireArtifactId(input.artifact_id, input.action);
          yield* owned(artifactId);
          if (input.action === "read_data") {
            const data = yield* artifacts.readData(artifactId);
            return { ...data, message: "Use this revision to save changes." };
          }
          if (input.revision === undefined || input.json === undefined) {
            return yield* invalid("write_data needs revision and json. Use read_data first.");
          }
          const revision = yield* artifacts.writeData({
            artifactId,
            revision: input.revision,
            json: input.json,
          });
          return { revision, message: "Saved. Open viewers receive the change." };
        }
        case "delete": {
          const artifactId = yield* requireArtifactId(input.artifact_id, "delete");
          const artifact = yield* owned(artifactId);
          yield* artifacts.remove(artifactId);
          return {
            message: `Deleted "${artifact.title}" and all its versions, data and refresh routines.`,
          };
        }
        case "open": {
          const artifactId = yield* requireArtifactId(input.artifact_id, "open");
          const artifact = yield* owned(artifactId);
          return {
            artifact: reference(artifact),
            message: "The thread shows its card; don't describe the page.",
          };
        }
      }
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "OrchestratorMcpFailure" ? error : toFailure(error),
      ),
    ),
  ),
});
