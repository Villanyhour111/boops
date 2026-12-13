import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { furBakeKey, furLookFor } from "@t3tools/shared/furAvatar";
import { describe, expect, it } from "vite-plus/test";

import { botAvatarFileName, planBotAvatarExport } from "./botAvatarImage";

const laptop = EnvironmentId.make("environment-laptop");
const vps = EnvironmentId.make("environment-vps");

function bot(environmentId: EnvironmentId, id: string, extra: { archivedAt?: string } = {}) {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: id,
    avatar: null,
    archivedAt: extra.archivedAt ?? null,
  };
}

function written(projects: ReadonlyArray<ReturnType<typeof bot>>) {
  const plan = planBotAvatarExport({
    projects,
    manifest: {},
    bakes: new Map(),
    exists: () => false,
    isLive: () => false,
  });
  return Object.fromEntries(
    plan.write.map((avatar) => [
      avatar.fileName,
      { signature: avatar.signature, environmentId: avatar.environmentId },
    ]),
  );
}

describe("planBotAvatarExport", () => {
  it("draws only bots whose face changed or whose file went missing", () => {
    const pip = bot(laptop, "pip");
    const manifest = written([pip, bot(laptop, "rex")]);
    const renamed = { ...bot(laptop, "rex"), title: "Rexy" };
    const plan = planBotAvatarExport({
      projects: [pip, renamed],
      manifest,
      bakes: new Map(),
      exists: (fileName) => fileName !== botAvatarFileName(laptop, "pip"),
      isLive: () => true,
    });
    expect(plan.write.map((avatar) => avatar.fileName).sort()).toEqual(
      [botAvatarFileName(laptop, "pip"), botAvatarFileName(laptop, "rex")].sort(),
    );
    expect(plan.remove).toEqual([]);
  });

  it("deletes archived bots at once, and missing ones only once their environment is live", () => {
    const manifest = written([bot(laptop, "gone"), bot(vps, "offline"), bot(laptop, "shelved")]);
    const plan = planBotAvatarExport({
      projects: [bot(laptop, "shelved", { archivedAt: "2026-11-01T00:00:00.000Z" })],
      manifest,
      bakes: new Map(),
      exists: () => true,
      isLive: (environmentId) => environmentId === laptop,
    });
    expect(plan.write).toEqual([]);
    expect([...plan.remove].sort()).toEqual(
      [botAvatarFileName(laptop, "gone"), botAvatarFileName(laptop, "shelved")].sort(),
    );
  });

  it("redraws a bot as its fur poster once its look is baked, then leaves it", () => {
    const pip = bot(laptop, "pip");
    const fileName = botAvatarFileName(laptop, "pip");
    const key = furBakeKey(furLookFor(null, "pip"));
    const bakes = new Map([
      [
        key,
        {
          environmentId: vps,
          bake: { key, poster: { small: "poster-pip", large: "poster-pip-large" }, clips: {} },
        },
      ],
    ]);
    const plan = planBotAvatarExport({
      projects: [pip],
      manifest: written([pip]),
      bakes,
      exists: () => true,
      isLive: () => true,
    });
    expect(plan.write).toEqual([
      {
        fileName,
        environmentId: laptop,
        signature: expect.any(String),
        drawing: { _tag: "poster", environmentId: vps, attachmentId: "poster-pip-large" },
      },
    ]);
    const settled = planBotAvatarExport({
      projects: [pip],
      manifest: { [fileName]: { signature: plan.write[0]!.signature, environmentId: laptop } },
      bakes,
      exists: () => true,
      isLive: () => true,
    });
    expect(settled.write).toEqual([]);
  });
});

describe("botAvatarFileName", () => {
  // NotificationService.swift's avatarFileName must produce the same name.
  it("keeps ids that are unsafe in a path inside one file name", () => {
    expect(botAvatarFileName("env/1", "bot.two")).toBe("env_1--bot_two.png");
  });
});
