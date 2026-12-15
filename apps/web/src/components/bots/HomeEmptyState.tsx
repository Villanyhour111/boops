import { useAuth } from "@clerk/react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CloudIcon, LogInIcon, PlusIcon, SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";

import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { getOnboardingProviderState } from "../../onboarding/providerReadiness.logic";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { BoopsWordmark } from "../BoopsWordmark";
import { useT3ConnectAuthPrompt } from "../clerk/useT3ConnectAuthPrompt";
import { openCreateBotDialog } from "../CreateBotDialog";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";

/** Home before the first bot: the create CTA plus whatever setup is still missing. */
export function HomeEmptyState() {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return (
    <Empty className="flex-1">
      <div className="w-full max-w-md px-4 py-12">
        <EmptyHeader className="max-w-none">
          <BoopsWordmark className="mx-auto mb-5 h-10 w-auto" />
          <EmptyTitle>Create your first bot</EmptyTitle>
          <EmptyDescription>
            Bots are assistants that live on your computer. Talk to them here, on your phone or on
            your watch.
          </EmptyDescription>
          <div className="mt-6 flex justify-center">
            <Button onClick={openCreateBotDialog}>
              <PlusIcon className="size-4" />
              Create bot
            </Button>
          </div>
        </EmptyHeader>
        <div className="mt-8 flex flex-col gap-2 text-left">
          {primaryEnvironmentId === null ? null : (
            <ProviderSetupRow environmentId={primaryEnvironmentId} />
          )}
          {hasCloudPublicConfig() ? <ConnectSignInRow /> : null}
        </div>
      </div>
    </Empty>
  );
}

function ProviderSetupRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const navigate = useNavigate();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const states = (providers ?? []).map((provider) => getOnboardingProviderState(provider));
  // Until a snapshot lands, or while a probe runs, nothing proves that no provider is ready.
  if (states.length === 0 || states.some((state) => state === "ready" || state === "checking")) {
    return null;
  }
  return (
    <SetupRow
      icon={<SparklesIcon className="size-5" />}
      title="Set up an AI provider"
      description="Bots need Claude Code or Codex installed and signed in on this computer."
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={() => void navigate({ to: "/welcome", hash: `agents:${environmentId}` })}
        >
          Set up
        </Button>
      }
    />
  );
}

function ConnectSignInRow() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  if (!isLoaded || isSignedIn) return null;
  return (
    <SetupRow
      icon={<CloudIcon className="size-5" />}
      title="Sign in with Boops Connect"
      description="Reach your bots from your phone, your watch and other computers."
      action={
        <Button size="sm" variant="outline" onClick={openAuthPrompt}>
          <LogInIcon className="size-3.5" />
          Sign in
        </Button>
      }
    />
  );
}

function SetupRow({
  icon,
  title,
  description,
  action,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly action: ReactNode;
}) {
  return (
    <div className="flex w-full items-center gap-3 rounded-lg border border-border bg-background px-4 py-3">
      <span className="shrink-0 text-muted-foreground">{icon}</span>
      <div className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}
