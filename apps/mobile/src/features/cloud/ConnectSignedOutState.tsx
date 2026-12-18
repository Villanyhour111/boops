import { useAtomValue } from "@effect/atom-react";
import { removedWithRelay } from "@t3tools/client-runtime/connection";
import { useNavigation } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { EmptyState } from "../../components/ui/EmptyState";
import { environmentCatalog } from "../../connection/catalog";
import { cloudAccountService } from "./cloudAccountService";

// Environments only Boops Connect reaches, or none at all: without Connect nothing loads.
const reliesOnConnectAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  if (!catalog.isReady) return false;
  const entries = [...catalog.entries.values()];
  return entries.length === 0 || entries.some(removedWithRelay);
}).pipe(Atom.withLabel("mobile:cloud:relies-on-connect"));

/** Opens Boops Connect sign-in, or null while signed in or when Connect is not needed. */
export function useConnectSignIn(): (() => void) | null {
  const state = useSyncExternalStore(cloudAccountService.subscribe, cloudAccountService.getState);
  const reliesOnConnect = useAtomValue(reliesOnConnectAtom);
  const navigation = useNavigation();
  if (state._tag !== "SignedOut" || !reliesOnConnect) return null;
  return () => navigation.navigate("SettingsAuth");
}

export function ConnectSignedOutState(props: {
  readonly onSignIn: () => void;
  readonly variant: "card" | "plain";
}) {
  return (
    <EmptyState
      variant={props.variant}
      title="You're signed out of Boops Connect"
      detail="Sign in to reach your bots again."
      actionLabel="Sign in"
      onAction={props.onSignIn}
    />
  );
}
