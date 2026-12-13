import { type ArtifactPointPick, artifactPointLabel } from "@t3tools/shared/artifactPoint";
import { useState } from "react";
import { Platform, View } from "react-native";
import { FormSheet } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

const SHEET_PADDING = 16;

/**
 * A short note about the element picked in an artifact. It fits its content and leaves the
 * page above it live on iOS, so another tap re-picks without losing the text.
 */
export function ArtifactPointSheet(props: {
  readonly pick: ArtifactPointPick | null;
  /** Resolves true once queued; the sheet then closes through `pick` turning null. */
  readonly onSend: (comment: string) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const containerStyle = useResolveClassNames(Platform.OS === "android" ? "bg-header" : "bg-sheet");
  // Keeps the last pick drawn while the sheet slides away.
  const [presented, setPresented] = useState({
    pick: props.pick,
    open: props.pick !== null,
    session: 0,
  });
  if (props.pick !== null && props.pick !== presented.pick) {
    setPresented({
      pick: props.pick,
      open: true,
      session: presented.open ? presented.session : presented.session + 1,
    });
  } else if (props.pick === null && presented.open) {
    setPresented({ ...presented, open: false });
  }
  const dismissed = () => setPresented((current) => ({ ...current, pick: null }));
  if (presented.pick === null) return null;

  return (
    <FormSheet
      key={presented.session}
      isOpen={presented.open}
      detents="fitToContents"
      largestUndimmedDetentIndex="last"
      prefersGrabberVisible
      preferredCornerRadius={Platform.OS === "android" ? 28 : undefined}
      nativeContainerStyle={containerStyle}
      onDismiss={dismissed}
      onNativeDismiss={() => {
        props.onClose();
        dismissed();
      }}
    >
      <PointNote pick={presented.pick} onSend={props.onSend} />
    </FormSheet>
  );
}

function PointNote(props: {
  readonly pick: ArtifactPointPick;
  readonly onSend: (comment: string) => Promise<boolean>;
}) {
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const send = () => {
    if (!comment.trim() || sending) return;
    setSending(true);
    void props.onSend(comment).then((sent) => {
      if (!sent) setSending(false);
    });
  };
  return (
    <View
      collapsable={false}
      className="gap-3 bg-sheet"
      style={{ padding: SHEET_PADDING, paddingTop: SHEET_PADDING + 8 }}
    >
      <View className="flex-row items-center gap-2">
        <SymbolView
          name="hand.point.up.left.fill"
          size={14}
          tintColorClassName="accent-icon-subtle"
        />
        <Text numberOfLines={1} className="flex-1 text-sm text-foreground-muted">
          {artifactPointLabel(props.pick)}
        </Text>
        <Button
          label="Send"
          tone="primary"
          size="compact"
          disabled={!comment.trim()}
          loading={sending}
          onPress={send}
        />
      </View>
      <TextInput
        autoFocus
        multiline
        value={comment}
        onChangeText={setComment}
        accessibilityLabel="What should change here?"
        placeholder="What should change here?"
        textAlignVertical="top"
        className="max-h-40 min-h-20 rounded-2xl bg-foreground/[0.07] px-4 pb-3 pt-3 text-base text-foreground"
      />
    </View>
  );
}
