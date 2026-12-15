import Constants from "expo-constants";

const DIRECTORY = "bot-widget-images";
/** Widget extensions have little memory; a widget never shows an image wider than this. */
const MAX_PIXELS = 600;

const files = new Map<string, string>();
const failed = new Set<string>();

function appGroup(): string | null {
  const group: unknown = Constants.expoConfig?.extra?.notificationService?.appGroup;
  return typeof group === "string" && group.length > 0 ? group : null;
}

/** FNV-1a: a stable file name for a URL. */
function fileNameFor(url: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}.jpg`;
}

/** The image files widgets can show, by spec URL. */
export function botWidgetImageFiles(): ReadonlyMap<string, string> {
  return files;
}

/**
 * Downloads and shrinks widget images into the App Group, where the widget extension reads them,
 * and deletes images no widget uses anymore. Resolves whether any file was added.
 */
export async function syncBotWidgetImages(urls: ReadonlyArray<string>): Promise<boolean> {
  const group = appGroup();
  if (group === null) return false;
  const [{ Directory, File, Paths }, { Image }, { ImageManipulator, SaveFormat }] =
    await Promise.all([
      import("expo-file-system"),
      import("expo-image"),
      import("expo-image-manipulator"),
    ]);
  const container = Paths.appleSharedContainers[group];
  if (!container) return false;
  const directory = new Directory(container, DIRECTORY);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  const wanted = new Set(urls);
  let added = false;
  for (const url of wanted) {
    if (files.has(url) || failed.has(url)) continue;
    const file = new File(directory, fileNameFor(url));
    if (file.exists) {
      files.set(url, file.uri);
      added = true;
      continue;
    }
    try {
      const source = await Image.loadAsync(
        { uri: url },
        { maxWidth: MAX_PIXELS, maxHeight: MAX_PIXELS },
      );
      try {
        const rendered = await ImageManipulator.manipulate(source).renderAsync();
        try {
          const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
          new File(saved.uri).moveSync(file, { overwrite: true });
          files.set(url, file.uri);
          added = true;
        } finally {
          rendered.release();
        }
      } finally {
        source.release();
      }
    } catch (error) {
      // A broken link stays blank until the app restarts instead of retrying on every update.
      failed.add(url);
      if (__DEV__) console.warn("[bot-widgets] could not load an image", url, error);
    }
  }
  const keep = new Set([...wanted].map(fileNameFor));
  for (const entry of directory.list()) {
    if (entry instanceof File && !keep.has(entry.name)) entry.delete();
  }
  for (const url of files.keys()) if (!wanted.has(url)) files.delete(url);
  return added;
}
