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

const ScrollEdgeContainer = Platform.OS === "ios" ? resolveScrollEdgeContainer() : null;

/**
 * Lets its children, views floating over the top of the screen's scroll view, shape that scroll
 * view's top edge effect, so content fades softly around them. A plain view where the native build
 * lacks it.
 */
export function NativeScrollEdgeContainer(props: ViewProps) {
  return ScrollEdgeContainer ? <ScrollEdgeContainer {...props} /> : <View {...props} />;
}
