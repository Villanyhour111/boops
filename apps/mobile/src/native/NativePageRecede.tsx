import { requireNativeView, requireOptionalNativeModule } from "expo";
import { Platform, type ViewProps } from "react-native";

type PageRecedeProps = ViewProps & { readonly progress: number; readonly amount: number };

function resolvePageRecede() {
  try {
    const module = requireOptionalNativeModule<{
      readonly ViewPrototypes?: { readonly T3NativeControls_PageRecede?: unknown };
    }>("T3NativeControls");
    if (!module?.ViewPrototypes?.T3NativeControls_PageRecede) return null;
    return requireNativeView<PageRecedeProps>("T3NativeControls", "PageRecede");
  } catch {
    return null;
  }
}

/**
 * iOS only: shrinks a scaled snapshot of its children by `progress * amount` and leaves the live
 * views untransformed. Null in a native build without it.
 */
export const NativePageRecede = Platform.OS === "ios" ? resolvePageRecede() : null;
