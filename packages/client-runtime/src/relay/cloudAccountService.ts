import { reportAtomCommandResult, settlePromise } from "../state/runtime.ts";

/**
 * The slice of a Clerk instance the account service needs. Clerk emits on
 * every resource change (token refreshes, profile edits), so the service
 * dedupes emissions down to account changes.
 */
export interface CloudAccountSource {
  readonly addListener: (
    listener: (resources: { readonly user?: { readonly id: string } | null | undefined }) => void,
  ) => () => void;
}

interface CloudAccountSignIn {
  readonly _tag: "SignIn";
  readonly accountId: string;
  /** Signed-in account being replaced; its data is removed before activation. */
  readonly switchFromAccountId: string | null;
  readonly isAccountTransition: boolean;
}

export type CloudAccountStep =
  | { readonly _tag: "None" }
  | {
      readonly _tag: "SignOut";
      /** Account whose data is removed; null removes data of any account. */
      readonly previousAccountId: string | null;
      readonly isAccountTransition: boolean;
    }
  | {
      /**
       * Clerk lost the session without the user signing out (expiry, revocation, a
       * failed refresh). Credentials drop, but the account's environments stay on
       * the device so signing back in resumes them.
       */
      readonly _tag: "SessionLost";
      readonly accountId: string | null;
      readonly isAccountTransition: boolean;
    }
  | CloudAccountSignIn;

export interface CloudAccountStepContext {
  /** The user asked to sign out, so the account's data leaves the device. */
  readonly explicitSignOut?: boolean;
  /** Account whose data stayed on the device after its session was lost. */
  readonly retainedAccountId?: string | null;
}

/**
 * `previous` is undefined until Clerk's first emission. Only an explicit
 * sign-out removes data: a signed-out first emission or a lost session keeps
 * it, and a different account signing in later removes the retained one's.
 */
export function planCloudAccountStep(
  previous: string | null | undefined,
  next: string | null,
  context: CloudAccountStepContext = {},
): CloudAccountStep {
  if (previous === next) return { _tag: "None" };
  const isAccountTransition = previous !== undefined;
  const retained = context.retainedAccountId ?? null;
  if (next === null) {
    if (context.explicitSignOut === true) {
      return {
        _tag: "SignOut",
        previousAccountId: previous ?? retained,
        isAccountTransition,
      };
    }
    return { _tag: "SessionLost", accountId: previous ?? retained, isAccountTransition };
  }
  if (previous === null && retained !== null) {
    // Resuming the lost account is not a fresh sign-in; another account replaces it.
    return retained === next
      ? { _tag: "SignIn", accountId: next, switchFromAccountId: null, isAccountTransition: false }
      : {
          _tag: "SignIn",
          accountId: next,
          switchFromAccountId: retained,
          isAccountTransition: true,
        };
  }
  return {
    _tag: "SignIn",
    accountId: next,
    switchFromAccountId: previous ?? null,
    isAccountTransition,
  };
}

export interface CloudAccountHandlers<S extends CloudAccountSource> {
  /** Synchronously drops every credential so nothing reads the old account during cleanup. */
  readonly deactivate: () => void;
  readonly cleanUp: (input: {
    readonly source: S;
    readonly accountId: string | null;
    /** Whether `accountId` finished activating, so per-account registrations exist. */
    readonly wasActive: boolean;
  }) => Promise<void>;
  /** Async work that must finish before the session is visible (draft restore etc.). */
  readonly prepare?: (input: {
    readonly source: S;
    readonly accountId: string;
    readonly isCurrent: () => boolean;
  }) => Promise<void>;
  readonly activate: (input: {
    readonly source: S;
    readonly accountId: string;
    readonly isAccountTransition: boolean;
  }) => void;
  readonly onSignOutTransition?: () => void;
  /**
   * Asks Clerk whether the server still holds a session for this client and
   * reactivates it. Runs after a lost session and on each `recover()` call.
   */
  readonly recover?: (input: { readonly source: S }) => Promise<void>;
  /** Releases credentials when the service stops observing a Clerk instance. */
  readonly detach: () => void;
}

export type CloudAccountState =
  | { readonly _tag: "Unobserved" }
  | {
      readonly _tag: "SignedOut";
      /** Account whose environments stayed on the device; null after an explicit sign-out. */
      readonly retainedAccountId: string | null;
    }
  | { readonly _tag: "Activating"; readonly accountId: string }
  | { readonly _tag: "Active"; readonly accountId: string }
  /**
   * Activation rejected. The next emission for the same account retries the
   * original step, so a transient failure recovers on Clerk's next resource
   * change (token refreshes emit regularly) without re-requesting onboarding.
   */
  | {
      readonly _tag: "Failed";
      readonly accountId: string;
      readonly step: CloudAccountSignIn;
      readonly wasActive: boolean;
    };

export interface CloudAccountService<S extends CloudAccountSource> {
  /**
   * Observes `source` until the returned function runs. Attaching while another
   * source is attached detaches that one first.
   */
  readonly attach: (source: S) => () => void;
  readonly getState: () => CloudAccountState;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Marks sign-outs as the user's own until the returned function runs, so the
   * account's data leaves the device. Hold it while a sign-out control is shown.
   */
  readonly expectSignOut: () => () => void;
  /** Retries a lost session or failed activation, e.g. when the app returns to the foreground. */
  readonly recover: () => void;
}

export function createCloudAccountService<S extends CloudAccountSource>(
  handlers: CloudAccountHandlers<S>,
): CloudAccountService<S> {
  let attached: { readonly source: S; readonly unsubscribe: () => void } | null = null;
  let state: CloudAccountState = { _tag: "Unobserved" };
  const listeners = new Set<() => void>();
  let signOutExpectations = 0;
  const setState = (next: CloudAccountState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  // Bumped on every account change so a superseded activation never applies.
  let generation = 0;
  let tail: Promise<void> = Promise.resolve();

  const enqueue = (label: string, operation: () => Promise<void>) => {
    const run = tail.then(operation, operation);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    void settlePromise(() => run).then((result) => reportAtomCommandResult(result, { label }));
  };

  const observedAccount = (): string | null | undefined => {
    switch (state._tag) {
      case "Unobserved":
        return undefined;
      case "SignedOut":
        return null;
      default:
        return state.accountId;
    }
  };

  const activate = (source: S, step: CloudAccountSignIn, wasActive: boolean) => {
    const activation = generation;
    const isCurrent = () => activation === generation;
    setState({ _tag: "Activating", accountId: step.accountId });
    if (step.switchFromAccountId !== null) handlers.deactivate();
    enqueue("cloud account activation", async () => {
      try {
        if (step.switchFromAccountId !== null) {
          await handlers.cleanUp({ source, accountId: step.switchFromAccountId, wasActive });
        }
        if (!isCurrent()) return;
        await handlers.prepare?.({ source, accountId: step.accountId, isCurrent });
      } catch (error) {
        if (isCurrent()) setState({ _tag: "Failed", accountId: step.accountId, step, wasActive });
        throw error;
      }
      if (!isCurrent()) return;
      setState({ _tag: "Active", accountId: step.accountId });
      handlers.activate({
        source,
        accountId: step.accountId,
        isAccountTransition: step.isAccountTransition,
      });
    });
  };

  const recover = (source: S) => {
    const recoverSession = handlers.recover;
    if (!recoverSession) return;
    enqueue("cloud account recovery", async () => {
      if (attached?.source !== source || state._tag !== "SignedOut") return;
      await recoverSession({ source });
    });
  };

  const observe = (source: S, next: string | null) => {
    const previousState = state;
    if (previousState._tag === "Failed" && previousState.accountId === next) {
      generation += 1;
      activate(source, previousState.step, previousState.wasActive);
      return;
    }
    const step = planCloudAccountStep(observedAccount(), next, {
      explicitSignOut: signOutExpectations > 0,
      retainedAccountId:
        previousState._tag === "SignedOut" ? previousState.retainedAccountId : null,
    });
    if (step._tag === "None") return;
    generation += 1;
    const wasActive = previousState._tag === "Active";

    if (step._tag === "SignOut") {
      setState({ _tag: "SignedOut", retainedAccountId: null });
      if (step.isAccountTransition) handlers.onSignOutTransition?.();
      handlers.deactivate();
      enqueue("cloud account cleanup", () =>
        handlers.cleanUp({ source, accountId: step.previousAccountId, wasActive }),
      );
      return;
    }

    if (step._tag === "SessionLost") {
      setState({ _tag: "SignedOut", retainedAccountId: step.accountId });
      if (step.isAccountTransition) handlers.onSignOutTransition?.();
      handlers.deactivate();
      recover(source);
      return;
    }

    activate(source, step, wasActive);
  };

  const detach = () => {
    if (!attached) return;
    attached.unsubscribe();
    attached = null;
    generation += 1;
    setState({ _tag: "Unobserved" });
    handlers.detach();
  };

  return {
    attach(source) {
      detach();
      const current = {
        source,
        unsubscribe: source.addListener((resources) => {
          // Clerk reports `user: undefined` until it loads; pending sessions
          // still carry a user and count as signed in.
          if (resources.user === undefined) return;
          observe(source, resources.user?.id ?? null);
        }),
      };
      attached = current;
      return () => {
        if (attached === current) detach();
      };
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    expectSignOut() {
      signOutExpectations += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        signOutExpectations -= 1;
      };
    },
    recover() {
      if (!attached) return;
      if (state._tag === "Failed") {
        generation += 1;
        activate(attached.source, state.step, state.wasActive);
        return;
      }
      recover(attached.source);
    },
  };
}
