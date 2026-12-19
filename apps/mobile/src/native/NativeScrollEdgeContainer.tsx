import { requireNativeView, requireOptionalNativeModule } from "expo";
import { Platform, View, type ViewProps } from "react-native";

function resolveScrollEdgeContainer() {
  try {
    const module = requireOptionalNativeModule<{
      readonly ViewPrototypes?: { readonly T3NativeControls_ScrollEdgeContainer?: unknown };
    }>("T3NativeControls");
    if (!module?.ViewPrototypes?.T3NativeControls_ScrollEdgeContainer) return null;
    return requireNativeView<ViewProps>("T3NativeControls", "ScrollEdgeContainer");
  } catch {
    return null;
  }
}

/**
 * Overlays the top of its screen's scroll view and stretches that scroll view's top edge effect
 * under its glass, images and text, like a tall Messages header. A plain view where the native
 * build lacks it.
 */
export const NativeScrollEdgeContainer =
  (Platform.OS === "ios" ? resolveScrollEdgeContainer() : null) ?? View;
