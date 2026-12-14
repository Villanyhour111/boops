import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/**
 * An environment's chat channels: which bots are in outside messengers. `links` follows
 * `chatChannels.subscribe`, which sends the whole list again after every change.
 */
export function createChatChannelEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    links: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:chat-channels:links",
      tag: WS_METHODS.chatChannelsSubscribe,
    }),
    link: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:chat-channels:link",
      tag: WS_METHODS.chatChannelsLink,
    }),
    unlink: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:chat-channels:unlink",
      tag: WS_METHODS.chatChannelsUnlink,
    }),
  };
}
