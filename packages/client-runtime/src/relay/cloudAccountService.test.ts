import { describe, expect, it } from "vite-plus/test";

import {
  type CloudAccountSource,
  createCloudAccountService,
  planCloudAccountStep,
} from "./cloudAccountService.ts";

type Emit = (user: { readonly id: string } | null | undefined) => void;

function makeSource() {
  let listener: Parameters<CloudAccountSource["addListener"]>[0] | null = null;
  const source: CloudAccountSource = {
    addListener: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  const emit: Emit = (user) => listener?.({ user });
  return { source, emit, isSubscribed: () => listener !== null };
}

function makeService(options: { readonly recover?: () => Promise<void> } = {}) {
  const log: string[] = [];
  const activated: Array<PromiseWithResolvers<void>> = [];
  const cleanedUp: Array<PromiseWithResolvers<void>> = [];
  const gates = new Map<
    string,
    { readonly started: PromiseWithResolvers<void>; readonly release: PromiseWithResolvers<void> }
  >();
  const service = createCloudAccountService<CloudAccountSource>({
    deactivate: () => log.push("deactivate"),
    detach: () => log.push("detach"),
    onSignOutTransition: () => log.push("signOutTransition"),
    cleanUp: async ({ accountId, wasActive }) => {
      log.push(`cleanUp:${accountId}:${wasActive}`);
      cleanedUp.shift()?.resolve();
    },
    prepare: async ({ accountId }) => {
      log.push(`prepare:${accountId}`);
      const gate = gates.get(accountId);
      gate?.started.resolve();
      await gate?.release.promise;
    },
    activate: ({ accountId, isAccountTransition }) => {
      log.push(`activate:${accountId}:${isAccountTransition}`);
      activated.shift()?.resolve();
    },
    ...(options.recover
      ? {
          recover: async () => {
            log.push("recover");
            await options.recover?.();
          },
        }
      : {}),
  });
  const nextActivation = () => {
    const deferred = Promise.withResolvers<void>();
    activated.push(deferred);
    return deferred.promise;
  };
  const nextCleanUp = () => {
    const deferred = Promise.withResolvers<void>();
    cleanedUp.push(deferred);
    return deferred.promise;
  };
  const gate = (accountId: string) => {
    const deferred = {
      started: Promise.withResolvers<void>(),
      release: Promise.withResolvers<void>(),
    };
    gates.set(accountId, deferred);
    return deferred;
  };
  return { service, log, nextActivation, nextCleanUp, gate };
}

describe("planCloudAccountStep", () => {
  it.each([
    {
      name: "first sign-in observation",
      previous: undefined,
      next: "a",
      context: {},
      step: {
        _tag: "SignIn",
        accountId: "a",
        switchFromAccountId: null,
        isAccountTransition: false,
      },
    },
    {
      name: "signed-out first observation keeps data",
      previous: undefined,
      next: null,
      context: {},
      step: { _tag: "SessionLost", accountId: null, isAccountTransition: false },
    },
    { name: "repeat", previous: "a", next: "a", context: {}, step: { _tag: "None" } },
    { name: "repeat sign-out", previous: null, next: null, context: {}, step: { _tag: "None" } },
    {
      name: "account switch",
      previous: "a",
      next: "b",
      context: {},
      step: { _tag: "SignIn", accountId: "b", switchFromAccountId: "a", isAccountTransition: true },
    },
    {
      name: "unrequested sign-out keeps the account's data",
      previous: "a",
      next: null,
      context: {},
      step: { _tag: "SessionLost", accountId: "a", isAccountTransition: true },
    },
    {
      name: "requested sign-out removes the account's data",
      previous: "a",
      next: null,
      context: { explicitSignOut: true },
      step: { _tag: "SignOut", previousAccountId: "a", isAccountTransition: true },
    },
    {
      name: "signing back in resumes the retained account",
      previous: null,
      next: "a",
      context: { retainedAccountId: "a" },
      step: {
        _tag: "SignIn",
        accountId: "a",
        switchFromAccountId: null,
        isAccountTransition: false,
      },
    },
    {
      name: "another account replaces the retained one",
      previous: null,
      next: "b",
      context: { retainedAccountId: "a" },
      step: { _tag: "SignIn", accountId: "b", switchFromAccountId: "a", isAccountTransition: true },
    },
  ] as const)("$name", ({ previous, next, context, step }) => {
    expect(planCloudAccountStep(previous, next, context)).toEqual(step);
  });
});

describe("createCloudAccountService", () => {
  it("activates once per account however often Clerk emits", async () => {
    const { service, log, nextActivation } = makeService();
    const { source, emit } = makeSource();
    service.attach(source);

    emit(undefined);
    expect(service.getState()).toEqual({ _tag: "Unobserved" });
    const activation = nextActivation();
    emit({ id: "a" });
    emit({ id: "a" });
    expect(service.getState()).toEqual({ _tag: "Activating", accountId: "a" });
    await activation;

    expect(service.getState()).toEqual({ _tag: "Active", accountId: "a" });
    expect(log).toEqual(["prepare:a", "activate:a:false"]);
  });

  it("drops credentials synchronously and cleans up before activating the next account", async () => {
    const { service, log, nextActivation } = makeService();
    const { source, emit } = makeSource();
    service.attach(source);
    const first = nextActivation();
    emit({ id: "a" });
    await first;
    log.length = 0;

    const second = nextActivation();
    emit({ id: "b" });
    expect(log).toEqual(["deactivate"]);
    await second;

    expect(log).toEqual(["deactivate", "cleanUp:a:true", "prepare:b", "activate:b:true"]);
  });

  it("keeps a lost session's data, recovers it, and resumes without onboarding", async () => {
    const { source, emit } = makeSource();
    // Clerk still holds the session server-side, so recovery reactivates it.
    const { service, log, nextActivation } = makeService({
      recover: async () => emit({ id: "a" }),
    });
    service.attach(source);
    const first = nextActivation();
    emit({ id: "a" });
    await first;
    log.length = 0;

    const resumed = nextActivation();
    emit(null);
    expect(service.getState()).toEqual({ _tag: "SignedOut", retainedAccountId: "a" });
    await resumed;

    expect(log).toEqual([
      "signOutTransition",
      "deactivate",
      "recover",
      "prepare:a",
      "activate:a:false",
    ]);
  });

  it("removes a lost account's data once another account signs in", async () => {
    const { service, log, nextActivation } = makeService();
    const { source, emit } = makeSource();
    service.attach(source);
    const first = nextActivation();
    emit({ id: "a" });
    await first;
    emit(null);
    log.length = 0;

    const second = nextActivation();
    emit({ id: "b" });
    await second;

    expect(log).toEqual(["deactivate", "cleanUp:a:false", "prepare:b", "activate:b:true"]);
  });

  it("cleans up only on a sign-out the user asked for", async () => {
    const { service, log, nextActivation, nextCleanUp } = makeService();
    const { source, emit } = makeSource();
    service.attach(source);

    emit(null);
    expect(log).toEqual(["deactivate"]);
    const activation = nextActivation();
    emit({ id: "a" });
    await activation;
    log.length = 0;

    const release = service.expectSignOut();
    const cleanUp = nextCleanUp();
    emit(null);
    release();
    await cleanUp;
    expect(service.getState()).toEqual({ _tag: "SignedOut", retainedAccountId: null });
    expect(log).toEqual(["signOutTransition", "deactivate", "cleanUp:a:true"]);
  });

  it("never activates an account that signed out while it was activating", async () => {
    const { service, log, nextCleanUp, gate } = makeService();
    const { source, emit } = makeSource();
    service.attach(source);
    const prepared = gate("a");
    emit({ id: "a" });
    await prepared.started.promise;
    const cleanUp = nextCleanUp();
    using _expected = { [Symbol.dispose]: service.expectSignOut() };
    emit(null);
    prepared.release.resolve();
    await cleanUp;

    expect(service.getState()).toEqual({ _tag: "SignedOut", retainedAccountId: null });
    expect(log).toEqual(["prepare:a", "signOutTransition", "deactivate", "cleanUp:a:false"]);
  });

  it("retries a rejected activation on the next emission for the same account", async () => {
    const log: string[] = [];
    const failed = Promise.withResolvers<void>();
    const activated = Promise.withResolvers<void>();
    let attempts = 0;
    const service = createCloudAccountService<CloudAccountSource>({
      deactivate: () => log.push("deactivate"),
      detach: () => log.push("detach"),
      cleanUp: async ({ accountId, wasActive }) => {
        log.push(`cleanUp:${accountId}:${wasActive}`);
      },
      prepare: async ({ accountId }) => {
        attempts += 1;
        log.push(`prepare:${accountId}`);
        if (attempts === 1) {
          // Queued before the rejection, so the service's catch runs before
          // the test's `await failed.promise` continuation.
          queueMicrotask(failed.resolve);
          throw new Error("restore failed");
        }
      },
      activate: ({ accountId, isAccountTransition }) => {
        log.push(`activate:${accountId}:${isAccountTransition}`);
        activated.resolve();
      },
    });
    const { source, emit } = makeSource();
    service.attach(source);
    emit(null);
    emit({ id: "a" });
    await failed.promise;
    expect(service.getState()).toMatchObject({ _tag: "Failed", accountId: "a" });

    emit({ id: "a" });
    await activated.promise;

    expect(service.getState()).toEqual({ _tag: "Active", accountId: "a" });
    expect(log).toEqual(["deactivate", "prepare:a", "prepare:a", "activate:a:true"]);
  });

  it("detaches from a replaced Clerk instance", () => {
    const { service, log } = makeService();
    const first = makeSource();
    const second = makeSource();
    service.attach(first.source);
    service.attach(second.source);

    expect(first.isSubscribed()).toBe(false);
    expect(second.isSubscribed()).toBe(true);
    expect(log).toEqual(["detach"]);
  });

  it("releases credentials and stops observing when detached", async () => {
    const { service, log, nextActivation } = makeService();
    const { source, emit, isSubscribed } = makeSource();
    const detach = service.attach(source);
    const activation = nextActivation();
    emit({ id: "a" });
    await activation;

    detach();
    expect(isSubscribed()).toBe(false);
    expect(service.getState()).toEqual({ _tag: "Unobserved" });
    expect(log).toEqual(["prepare:a", "activate:a:false", "detach"]);
  });
});
