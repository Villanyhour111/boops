/**
 * The trusted pages a shared artifact link serves. The artifact itself only ever loads inside a
 * sandboxed frame; everything here is generated, with every artifact string escaped.
 */
import { OPEN_LINK_METHOD } from "@t3tools/shared/htmlRender";
import {
  T3_CODE_DARK_THEME_COLORS,
  T3_CODE_LIGHT_THEME_COLORS,
} from "@t3tools/shared/themePalettes";

const LIGHT_BACKGROUND = T3_CODE_LIGHT_THEME_COLORS.canvas;
const DARK_BACKGROUND = T3_CODE_DARK_THEME_COLORS.canvas;

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

/** JSON safe to place inside a `<script>` element. */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/** The shell runs only its own inline script and frames only this origin. */
export const SHARE_PAGE_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const BASE_STYLE = `:root{color-scheme:light dark;background:${LIGHT_BACKGROUND}}@media (prefers-color-scheme: dark){:root{background:${DARK_BACKGROUND}}}html,body{height:100%;margin:0}`;

const themeColorMeta = [
  `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${LIGHT_BACKGROUND}">`,
  `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${DARK_BACKGROUND}">`,
].join("");

/** Redeems a `#signin=` credential from the app, then reloads as a signed-in viewer. */
const SIGNIN_SCRIPT = `(() => {
  // Opening the link over this page changes only its hash.
  addEventListener("hashchange", () => {
    if (new URLSearchParams(location.hash.slice(1)).has("signin")) location.reload();
  });
  const credential = new URLSearchParams(location.hash.slice(1)).get("signin");
  if (!credential) return false;
  const base = location.pathname.replace(/\\/+$/, "");
  history.replaceState(null, "", base);
  fetch(base + "/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential }),
  }).then(
    (response) => {
      if (response.ok) location.replace(base);
      else document.documentElement.dataset.signin = "failed";
    },
    () => { document.documentElement.dataset.signin = "failed"; },
  );
  return true;
})()`;

/**
 * Loads the page in a sandboxed frame and answers its data and link requests: live data over
 * server-sent events, saves only for a signed-in viewer, links in a new tab.
 */
const SHELL_SCRIPT = `(() => {
  if (${SIGNIN_SCRIPT}) return;
  const config = JSON.parse(document.getElementById("boops-share").textContent);
  const base = location.pathname.replace(/\\/+$/, "");
  const frame = document.getElementById("page");
  const token = crypto.randomUUID();
  frame.src = base + "/page#boops-data=" + token;
  let closeData = null;
  const connectData = (port) => {
    if (closeData) closeData();
    let delivered = false;
    const events = new EventSource(base + "/data");
    events.onmessage = (event) => { delivered = true; port.postMessage(JSON.parse(event.data)); };
    events.onerror = () => {
      if (!delivered) port.postMessage({ error: "Could not load this page's data." });
    };
    port.onmessage = async ({ data: request }) => {
      if (!request || typeof request.id !== "number") return;
      if (!config.canWrite) {
        port.postMessage({ id: request.id, error: "Only the owner can save changes to this page." });
        return;
      }
      try {
        const response = await fetch(base + "/data", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ attachmentId: config.attachmentId, revision: request.revision, json: request.json }),
        });
        const result = await response.json();
        port.postMessage(response.ok ? { id: request.id, revision: result.revision } : { id: request.id, error: result.message || "Could not save." });
      } catch {
        port.postMessage({ id: request.id, error: "Could not reach the page's machine." });
      }
    };
    closeData = () => { events.close(); port.close(); };
  };
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data;
    const port = event.ports[0];
    if (data && data.type === "boops-data" && data.token === token && port) return connectData(port);
    if (!data || data.jsonrpc !== "2.0" || data.method !== ${JSON.stringify(OPEN_LINK_METHOD)}) return;
    const url = data.params && data.params.url;
    if (typeof url !== "string" || !/^https?:\\/\\//i.test(url)) return;
    if (document.activeElement !== frame || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    window.open(url, "_blank", "noopener,noreferrer");
    frame.contentWindow.postMessage({ jsonrpc: "2.0", id: data.id, result: {} }, "*");
  });
})();`;

export interface SharedPageInput {
  /** `/share/<id>`, without a trailing slash. */
  readonly basePath: string;
  readonly title: string;
  readonly description: string | null;
  readonly attachmentId: string;
  /** Viewers signed in to the machine can save data; everyone else only reads it. */
  readonly canWrite: boolean;
  /** Link previews only for public pages, so a private title never reaches a crawler. */
  readonly preview: { readonly url: string; readonly imageUrl: string | null } | null;
}

export function sharedArtifactPage(input: SharedPageInput): string {
  const title = escapeHtml(input.title);
  const description = input.description === null ? null : escapeHtml(input.description);
  const preview = input.preview;
  const base = escapeHtml(input.basePath);
  return [
    "<!doctype html>",
    '<html lang="en"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<title>${title}</title>`,
    description === null ? "" : `<meta name="description" content="${description}">`,
    themeColorMeta,
    // Credentials let a private page's manifest load for its signed-in viewer.
    `<link rel="manifest" href="${base}/manifest.webmanifest" crossorigin="use-credentials">`,
    `<link rel="icon" type="image/svg+xml" href="${base}/icon.svg">`,
    `<link rel="apple-touch-icon" href="${base}/icon.jpg">`,
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    `<meta name="apple-mobile-web-app-title" content="${title}">`,
    preview === null
      ? ""
      : [
          '<meta property="og:type" content="website">',
          `<meta property="og:title" content="${title}">`,
          `<meta property="og:url" content="${escapeHtml(preview.url)}">`,
          description === null ? "" : `<meta property="og:description" content="${description}">`,
          preview.imageUrl === null
            ? ""
            : `<meta property="og:image" content="${escapeHtml(preview.imageUrl)}"><meta name="twitter:card" content="summary_large_image">`,
        ].join(""),
    `<style>${BASE_STYLE}iframe{display:block;width:100%;height:100%;border:0}</style>`,
    `<script type="application/json" id="boops-share">${scriptJson({
      attachmentId: input.attachmentId,
      canWrite: input.canWrite,
    })}</script>`,
    "</head><body>",
    // Never allow-same-origin: the opaque origin keeps the page away from this origin's cookies.
    `<iframe id="page" title="${title}" sandbox="allow-scripts allow-forms"></iframe>`,
    `<script>${SHELL_SCRIPT}</script>`,
    "</body></html>",
  ].join("");
}

/** What a link shows when it cannot open the page: private for this browser, or gone. */
export function sharedArtifactNotice(kind: "private" | "missing"): string {
  const [heading, detail] =
    kind === "private"
      ? [
          "This page is private",
          "Only its owner can open it. If it’s yours, open it from Boops to sign in on this browser.",
        ]
      : ["This link doesn’t work", "The page was deleted, or its owner stopped sharing it."];
  return [
    "<!doctype html>",
    '<html lang="en"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<title>${heading}</title>`,
    themeColorMeta,
    `<style>${BASE_STYLE}body{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;font:15px/1.5 system-ui,-apple-system,sans-serif;color:CanvasText}main{max-width:360px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{margin:0;opacity:.7}.failed{display:none;margin-top:12px}[data-signin=failed] .failed{display:block}</style>`,
    "</head><body><main>",
    `<h1>${heading}</h1><p>${detail}</p>`,
    '<p class="failed">That sign-in link expired. Open the page from Boops again.</p>',
    "</main>",
    kind === "private" ? `<script>${SIGNIN_SCRIPT}</script>` : "",
    "</body></html>",
  ].join("");
}

export function sharedArtifactManifest(input: {
  readonly basePath: string;
  readonly title: string;
  readonly description: string | null;
}) {
  return {
    id: input.basePath,
    name: input.title,
    short_name: Array.from(input.title).slice(0, 24).join("").trim(),
    ...(input.description === null ? {} : { description: input.description }),
    start_url: input.basePath,
    scope: `${input.basePath}/`,
    display: "standalone",
    background_color: LIGHT_BACKGROUND,
    theme_color: LIGHT_BACKGROUND,
    icons: [
      { src: `${input.basePath}/icon.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" },
      // Missing without the preview browser; launchers then use the SVG.
      {
        src: `${input.basePath}/icon.jpg`,
        sizes: `${ICON_SIZE}x${ICON_SIZE}`,
        type: "image/jpeg",
        purpose: "any",
      },
    ],
  };
}

export const ICON_SIZE = 512;

/** The first character of the title, so icons of different pages tell apart at a glance. */
export const iconGlyph = (title: string) => {
  const [first] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(title.trim());
  return (first?.segment ?? "•").toLocaleUpperCase();
};

/** A full-bleed square, so launchers can apply their own mask. */
export function artifactIconSvg(input: { readonly seed: string; readonly title: string }): string {
  let hash = 0;
  for (const character of input.seed) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 512 512">`,
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
    `<stop offset="0" stop-color="hsl(${hue} 72% 58%)"/>`,
    `<stop offset="1" stop-color="hsl(${(hue + 40) % 360} 68% 42%)"/>`,
    "</linearGradient></defs>",
    '<rect width="512" height="512" fill="url(#g)"/>',
    '<text x="256" y="256" dy=".35em" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="260" font-weight="700" fill="#fff">',
    escapeHtml(iconGlyph(input.title)),
    "</text></svg>",
  ].join("");
}
