import { requireOptionalNativeModule } from "expo";

interface T3DocumentScannerModule {
  isSupported(): boolean;
  scan(pageLimit: number): Promise<ReadonlyArray<string>>;
}

const native = requireOptionalNativeModule<T3DocumentScannerModule>("T3DocumentScanner");

/** False on the iOS simulator and on builds without the native module. */
export function isDocumentScannerSupported(): boolean {
  return native?.isSupported() ?? false;
}

/** Resolves page JPEG file URIs; an empty list means the user cancelled. */
export async function scanDocument(pageLimit: number): Promise<ReadonlyArray<string>> {
  if (!native) throw new Error("Document scanning isn't available on this device.");
  return native.scan(pageLimit);
}
