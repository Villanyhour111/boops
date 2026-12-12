import { useRef, useState } from "react";
import { Modal, Pressable, View, useWindowDimensions, type ViewInstance } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { ComposerMediaSource } from "../../lib/composerImages";

type AttachmentOption = {
  readonly id: "camera" | "photos" | "files";
  readonly title: string;
  readonly icon: AppSymbolName;
};

const CAMERA: AttachmentOption = { id: "camera", title: "Camera", icon: "camera" };
const PHOTOS: AttachmentOption = { id: "photos", title: "Photos", icon: "photo" };
const FILES: AttachmentOption = { id: "files", title: "Files", icon: "folder" };

/** Space between the button and the menu that opens above it. */
const MENU_GAP = 8;

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly onPickMedia: (source?: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const { scale } = useAndroidControlSizing();
  const window = useWindowDimensions();
  const buttonRef = useRef<ViewInstance>(null);
  // The button's top-left in the window, while the menu is open.
  const [anchor, setAnchor] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const options = props.supportsFiles ? [CAMERA, PHOTOS, FILES] : [CAMERA, PHOTOS];

  const choose = (option: AttachmentOption) => {
    setAnchor(null);
    if (option.id === "files") void props.onPickFiles();
    else void props.onPickMedia(option.id === "camera" ? "camera" : "library");
  };

  return (
    <>
      <Pressable
        ref={buttonRef}
        accessibilityLabel="Add attachment"
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled, expanded: anchor !== null }}
        className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
        disabled={props.disabled}
        onPress={() =>
          buttonRef.current?.measureInWindow((x, y) => setAnchor({ x: Math.max(12, x), y }))
        }
      >
        <SymbolView
          name="plus"
          size={Math.round((props.size === "large" ? 26 : 20) * scale)}
          weight="regular"
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </Pressable>
      <Modal
        visible={anchor !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setAnchor(null)}
      >
        <Pressable
          accessibilityLabel="Close attachment menu"
          className="flex-1"
          onPress={() => setAnchor(null)}
        />
        {anchor ? (
          <View
            accessibilityRole="menu"
            className="absolute min-w-[220px] overflow-hidden rounded-[28px] border border-border/60 bg-card-alt p-2"
            style={{
              left: anchor.x,
              bottom: window.height - anchor.y + MENU_GAP,
              shadowColor: "#000",
              shadowOpacity: 0.18,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 8 },
              elevation: 12,
            }}
          >
            {/* Lifts the card off message bubbles, which share its color in dark themes. */}
            <View pointerEvents="none" className="absolute inset-0 bg-foreground/10" />
            {options.map((option) => (
              <Pressable
                key={option.id}
                accessibilityRole="menuitem"
                accessibilityLabel={option.title}
                className="flex-row items-center gap-3.5 rounded-[20px] py-2 pr-6 pl-2 active:bg-foreground/5"
                onPress={() => choose(option)}
              >
                <View className="size-11 items-center justify-center rounded-full bg-foreground/10">
                  <SymbolView
                    name={option.icon}
                    size={20}
                    tintColorClassName="accent-foreground"
                    type="monochrome"
                  />
                </View>
                <Text className="font-t3-medium text-[18px] text-foreground">{option.title}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Modal>
    </>
  );
}
