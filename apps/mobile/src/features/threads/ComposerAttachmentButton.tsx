import type { MenuAction } from "@react-native-menu/menu";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { isDocumentScannerSupported } from "../../native/documentScanner";

const CAMERA: MenuAction = { id: "camera", title: "Camera", image: "camera" };
const PHOTOS: MenuAction = { id: "photos", title: "Photos", image: "photo" };
const SCAN: MenuAction = { id: "scan", title: "Scan document", image: "doc.viewfinder" };
const FILES: MenuAction = { id: "files", title: "Files", image: "folder" };

const MEDIA_ACTIONS = isDocumentScannerSupported() ? [CAMERA, PHOTOS, SCAN] : [CAMERA, PHOTOS];
const ALL_ACTIONS = [...MEDIA_ACTIONS, FILES];

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly onPickMedia: (source?: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const { scale } = useAndroidControlSizing();
  const button = (
    <Pressable
      accessibilityLabel="Add attachment"
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
    >
      <SymbolView
        name="plus"
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  if (props.disabled) {
    return button;
  }

  return (
    <Menu
      accessible
      accessibilityLabel="Add attachment"
      accessibilityRole="button"
      actions={props.supportsFiles ? ALL_ACTIONS : MEDIA_ACTIONS}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "camera") {
          void props.onPickMedia("camera");
        } else if (nativeEvent.event === "scan") {
          void props.onPickMedia("scan");
        } else if (nativeEvent.event === "photos") {
          void props.onPickMedia("library");
        } else if (nativeEvent.event === "files") {
          void props.onPickFiles();
        }
      }}
    >
      {button}
    </Menu>
  );
}
