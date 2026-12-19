import { requireNativeView, requireOptionalNativeModule } from "expo";
import { Platform, type ViewProps } from "react-native";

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
 * An invisible band over the top of its screen's scroll view that stretches the scroll view's top
 * edge effect down to its bottom, like a tall Messages header. Takes no children. Nothing where
 * the native build lacks it.
 */
export function NativeScrollEdgeBand(props: { readonly style: ViewProps["style"] }) {
  return ScrollEdgeContainer ? (
    <ScrollEdgeContainer pointerEvents="none" style={props.style} />
  ) : null;
}
