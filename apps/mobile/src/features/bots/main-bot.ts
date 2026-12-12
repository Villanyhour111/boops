import { splitPinnedBots, type BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { EnvironmentId, MainBotSetting } from "@t3tools/contracts";

/**
 * The bot the phone opens into: the one marked main most recently on any environment, else the
 * first pinned bot, else the most recently active one, preferring bots that are reachable now.
 */
export function resolveMainBot<
  Row extends Pick<BotRow, "key" | "environmentId" | "projectId" | "pinnedAt">,
>(input: {
  readonly rows: ReadonlyArray<Row>;
  readonly marks: ReadonlyArray<MainBotSetting & { readonly environmentId: EnvironmentId }>;
  readonly connected: ReadonlyArray<EnvironmentId>;
}): Row | null {
  const marked = [...input.marks]
    .sort((left, right) => right.setAt.localeCompare(left.setAt))
    .map((mark) =>
      input.rows.find(
        (row) => row.environmentId === mark.environmentId && row.projectId === mark.projectId,
      ),
    )
    .find((row) => row !== undefined);
  const reachable = input.rows.filter((row) => input.connected.includes(row.environmentId));
  const candidates = reachable.length > 0 ? reachable : input.rows;
  return marked ?? splitPinnedBots(candidates).pinned[0] ?? candidates[0] ?? null;
}
