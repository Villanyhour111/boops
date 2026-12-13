import { ComposerContextId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ARTIFACT_POINT_PICKED_METHOD,
  artifactPointContextRecord,
  artifactPointMessageText,
  artifactPointThreadId,
  readArtifactPointNativeMessage,
  readArtifactPointPick,
} from "./artifactPoint.ts";
import { projectComposerContextForProvider } from "./composerContextReferences.ts";

describe("readArtifactPointPick", () => {
  it("accepts a pick and clamps what the page controls", () => {
    expect(
      readArtifactPointPick({
        tagName: " BUTTON ",
        selector: "",
        text: "x".repeat(500),
        htmlPreview: "<button>Add</button>",
        styles: 4,
      }),
    ).toEqual({
      tagName: "button",
      selector: null,
      text: "x".repeat(80),
      htmlPreview: "<button>Add</button>",
      styles: "",
    });
    for (const params of [null, "button", { tagName: "" }, { tagName: "<img onerror>" }]) {
      expect(readArtifactPointPick(params)).toBeNull();
    }
  });

  it("reads only point messages from a native WebView", () => {
    const params = { tagName: "h2" };
    expect(
      readArtifactPointNativeMessage(
        JSON.stringify({ type: ARTIFACT_POINT_PICKED_METHOD, params }),
      ),
    ).toEqual({ method: ARTIFACT_POINT_PICKED_METHOD, params });
    expect(
      readArtifactPointNativeMessage(JSON.stringify({ token: "t", message: null })),
    ).toBeNull();
    expect(readArtifactPointNativeMessage("t3/notifications/point-{")).toBeNull();
  });
});

describe("artifactPointMessageText", () => {
  it("references an element record that names the artifact and version", () => {
    const record = artifactPointContextRecord({
      contextId: ComposerContextId.make("ctx_1"),
      artifactId: "art_1",
      title: "Groceries",
      version: 3,
      pick: {
        tagName: "li",
        selector: "ul > li",
        text: "Milk",
        htmlPreview: "<li>Milk</li>",
        styles: "",
      },
    });
    const projected = projectComposerContextForProvider({
      text: artifactPointMessageText(record, "  remove this  "),
      records: [record],
    });
    expect(projected).toContain("remove this");
    expect(projected).toContain("url: artifact://art_1?version=3");
    expect(projected).toContain("selector: ul > li");
  });
});

describe("artifactPointThreadId", () => {
  const main = ThreadId.make("main");
  const thread = (id: string, overrides: { archivedAt?: string; subagent?: boolean } = {}) => ({
    id: ThreadId.make(id),
    projectId: ProjectId.make("bot"),
    archivedAt: overrides.archivedAt ?? null,
    lineage: {
      parentThreadId: overrides.subagent ? main : null,
      relationshipToParent: overrides.subagent ? ("subagent" as const) : null,
      rootThreadId: ThreadId.make(id),
    },
  });

  it.each([
    ["a conversation that saved it", thread("chat"), main, "chat"],
    ["a routine run", thread("routine:refresh"), main, "main"],
    ["a helper", thread("helper", { subagent: true }), main, "main"],
    [
      "an archived thread",
      thread("chat", { archivedAt: "2026-12-01T00:00:00.000Z" }),
      main,
      "main",
    ],
    ["a deleted thread", null, main, "main"],
    ["no thread and no main thread", null, null, null],
  ])("sends %s's comments to the right thread", (_, versionThread, mainThreadId, expected) => {
    expect(artifactPointThreadId({ versionThread, mainThreadId })).toBe(expected);
  });
});
