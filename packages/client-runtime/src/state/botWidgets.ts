import { BOT_WIDGET_SPEC_VERSION, WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/**
 * The spec version a client renders. Subscribing tells the environment's bots that widgets can be
 * shown, so only clients with a widget renderer subscribe.
 */
export const BOT_WIDGET_RENDERER = BOT_WIDGET_SPEC_VERSION;

/** An environment's bot widgets, and the ways a person acts on them. */
export function createBotWidgetEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Read as `widgets({ environmentId, input: { renderer: BOT_WIDGET_RENDERER } })`. */
    widgets: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:bot-widgets",
      tag: WS_METHODS.botWidgetsSubscribe,
    }),
    toggle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-widgets:toggle",
      tag: WS_METHODS.botWidgetsToggle,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-widgets:remove",
      tag: WS_METHODS.botWidgetsRemove,
    }),
  };
}
