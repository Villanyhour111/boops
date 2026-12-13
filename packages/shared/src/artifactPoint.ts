import {
  type ComposerContextId,
  type ElementContextRecord,
  isBotConversationThread,
  type ThreadId,
} from "@t3tools/contracts";

import { formatComposerContextReference } from "./composerContextReferences.ts";

/** Host → page: `{ enabled }`. Every call also clears the picked highlight. */
export const ARTIFACT_POINT_MODE_METHOD = "t3/notifications/point-mode";
/** Page → host once the picker is installed, so hosts only offer pointing where it works. */
export const ARTIFACT_POINT_READY_METHOD = "t3/notifications/point-ready";
/** Page → host with an {@link ArtifactPointPick} for the tapped element. */
export const ARTIFACT_POINT_PICKED_METHOD = "t3/notifications/point-picked";

const HTML_MAX_CHARS = 4_000;
const STYLES_MAX_CHARS = 2_000;
const TEXT_MAX_CHARS = 80;

// Inert until the host turns it on; then a tap picks the element (or the control or icon it sits
// in) instead of reaching the page. Taps come from pointer events since iOS skips `click` on
// elements without a handler, and a scroll cancels the pointer, so scrolling still works.
export const ARTIFACT_POINT_SCRIPT = `(function(){
if(window.__boopsPointMode)return;
var framed=window.parent!==window,native=!framed&&window.ReactNativeWebView;
if(!framed&&!native)return;
var on=false,hover=null,picked=null,root=document.documentElement;
function post(method,params){if(framed)window.parent.postMessage({jsonrpc:"2.0",method:method,params:params},"*");else window.ReactNativeWebView.postMessage(JSON.stringify({type:method,params:params}));}
function box(fill){var b=document.createElement("div");b.setAttribute("aria-hidden","true");b.style.cssText="position:absolute;pointer-events:none;z-index:2147483647;box-sizing:border-box;border-radius:4px;border:2px solid var(--ring,#3b82f6);margin:0;padding:0;"+(fill?"background:color-mix(in srgb,var(--ring,#3b82f6) 14%,transparent);":"border-style:dashed;");return b;}
function place(b,el){var r=el.getBoundingClientRect();b.style.left=r.left+window.scrollX+"px";b.style.top=r.top+window.scrollY+"px";b.style.width=r.width+"px";b.style.height=r.height+"px";if(!b.parentNode)root.appendChild(b);}
function drop(b){if(b&&b.parentNode)b.parentNode.removeChild(b);}
function esc(s){return window.CSS&&CSS.escape?CSS.escape(s):s.replace(/[^a-zA-Z0-9_-]/g,"\\\\$&");}
function selector(el){var parts=[];for(var n=el;n&&n.nodeType===1&&n!==root&&parts.length<6;n=n.parentElement){if(n.id&&document.querySelectorAll("#"+esc(n.id)).length===1){parts.unshift("#"+esc(n.id));break;}var s=n.tagName.toLowerCase(),c=[].slice.call(n.classList,0,2),p=n.parentElement;for(var i=0;i<c.length;i++)s+="."+esc(c[i]);if(p){var same=[].filter.call(p.children,function(x){return x.tagName===n.tagName;});if(same.length>1)s+=":nth-of-type("+(same.indexOf(n)+1)+")";}parts.unshift(s);if(n===document.body)break;}return parts.join(" > ");}
var PROPS=["display","position","width","height","margin","padding","color","background-color","font-family","font-size","font-weight","line-height","text-align","border","border-radius","gap"];
function styles(el){var cs=getComputedStyle(el),out=[];for(var i=0;i<PROPS.length;i++){var v=cs.getPropertyValue(PROPS[i]);if(v)out.push(PROPS[i]+": "+v+";");}return out.join("\\n").slice(0,${STYLES_MAX_CHARS});}
function target(e){var t=e.composedPath?e.composedPath()[0]:e.target;while(t&&t.nodeType!==1)t=t.parentNode;if(!t||!t.closest)return t;var c=t.closest('button,a[href],label,summary,select,[role="button"],[role="link"],[role="checkbox"],[role="tab"],[role="menuitem"]');if(c)return c;var g=t.closest("svg"),o;while(g&&(o=g.parentElement&&g.parentElement.closest("svg")))g=o;return g||t;}
function block(e){if(!on||!e.isTrusted)return;e.preventDefault();e.stopImmediatePropagation();}
var down=null;
function press(e){if(!on||!e.isTrusted||!e.isPrimary)return;block(e);down={x:e.clientX,y:e.clientY};}
function pick(e){if(!on||!e.isTrusted||!e.isPrimary)return;block(e);var d=down;down=null;if(!d||Math.abs(e.clientX-d.x)>10||Math.abs(e.clientY-d.y)>10)return;var el=target(e);if(!el)return;var a=document.activeElement;if(a&&a!==document.body&&a.blur)a.blur();drop(hover);picked=picked||box(true);place(picked,el);var html=el.outerHTML||"";post(${JSON.stringify(ARTIFACT_POINT_PICKED_METHOD)},{tagName:el.tagName.toLowerCase(),selector:selector(el),text:(el.innerText||el.getAttribute("aria-label")||el.getAttribute("title")||el.getAttribute("alt")||el.getAttribute("placeholder")||"").replace(/\\s+/g," ").trim().slice(0,${TEXT_MAX_CHARS}),htmlPreview:html.length>${HTML_MAX_CHARS}?html.slice(0,${HTML_MAX_CHARS})+"…":html,styles:styles(el)});}
function move(e){if(!on||e.pointerType!=="mouse")return;var el=target(e);if(!el)return;hover=hover||box(false);place(hover,el);}
["click","mousedown","mouseup","dblclick","contextmenu","auxclick","submit","keydown"].forEach(function(t){window.addEventListener(t,block,true);});
window.addEventListener("pointerdown",press,true);
window.addEventListener("pointerup",pick,true);
window.addEventListener("pointercancel",function(){down=null;},true);
window.addEventListener("pointermove",move,true);
function mode(enabled){on=!!enabled;drop(hover);drop(picked);hover=picked=null;root.style.cursor=on?"crosshair":"";}
window.__boopsPointMode=mode;
if(framed)window.addEventListener("message",function(e){var d=e.data;if(e.source===window.parent&&d&&d.jsonrpc==="2.0"&&d.method===${JSON.stringify(ARTIFACT_POINT_MODE_METHOD)}&&d.params)mode(d.params.enabled);});
post(${JSON.stringify(ARTIFACT_POINT_READY_METHOD)},{});
})();`;

export interface ArtifactPointPick {
  readonly tagName: string;
  readonly selector: string | null;
  readonly text: string;
  readonly htmlPreview: string;
  readonly styles: string;
}

const clamp = (value: unknown, max: number): string | null =>
  typeof value === "string" ? value.slice(0, max) : null;

/** The page is the artifact's own code, so its picks are untrusted input. */
export function readArtifactPointPick(params: unknown): ArtifactPointPick | null {
  if (typeof params !== "object" || params === null) return null;
  const record = params as Record<string, unknown>;
  const tagName = clamp(record.tagName, 64)?.trim().toLowerCase();
  if (!tagName || !/^[a-z][a-z0-9-]*$/.test(tagName)) return null;
  return {
    tagName,
    selector: clamp(record.selector, 1_000) || null,
    text: clamp(record.text, TEXT_MAX_CHARS)?.trim() ?? "",
    htmlPreview: clamp(record.htmlPreview, HTML_MAX_CHARS + 1) ?? "",
    styles: clamp(record.styles, STYLES_MAX_CHARS) ?? "",
  };
}

/** React Native WebViews post strings; this returns the method and params of a point message. */
export function readArtifactPointNativeMessage(
  data: string,
): { readonly method: string; readonly params: unknown } | null {
  if (!data.includes("t3/notifications/point-")) return null;
  try {
    const message: unknown = JSON.parse(data);
    return typeof message === "object" &&
      message !== null &&
      "type" in message &&
      (message.type === ARTIFACT_POINT_READY_METHOD ||
        message.type === ARTIFACT_POINT_PICKED_METHOD)
      ? { method: message.type, params: "params" in message ? message.params : undefined }
      : null;
  } catch {
    return null;
  }
}

/**
 * Comments go to the conversation that saved the version, so the agent has its history. A routine
 * or helper thread, or one that is gone or archived, hands over to the bot's main thread.
 */
export function artifactPointThreadId(input: {
  readonly versionThread:
    | (Parameters<typeof isBotConversationThread>[0] & { readonly archivedAt: string | null })
    | null;
  readonly mainThreadId: ThreadId | null;
}): ThreadId | null {
  const thread = input.versionThread;
  return thread !== null &&
    thread.archivedAt === null &&
    isBotConversationThread(thread, input.mainThreadId)
    ? thread.id
    : input.mainThreadId;
}

export function artifactPointLabel(pick: ArtifactPointPick): string {
  return pick.text ? `“${pick.text.slice(0, 40)}”` : pick.tagName;
}

export function artifactPointContextRecord(input: {
  readonly contextId: ComposerContextId;
  readonly artifactId: string;
  readonly title: string;
  readonly version: number;
  readonly pick: ArtifactPointPick;
}): ElementContextRecord {
  return {
    version: 1,
    contextId: input.contextId,
    kind: "element",
    label: artifactPointLabel(input.pick),
    // The artifact tool's `read` action takes this id; the version says which one the person saw.
    pageUrl: `artifact://${input.artifactId}?version=${input.version}`,
    pageTitle: `${input.title} (artifact version ${input.version})`.slice(0, 2_048),
    tagName: input.pick.tagName,
    selector: input.pick.selector,
    htmlPreview: input.pick.htmlPreview,
    componentName: null,
    source: null,
    styles: input.pick.styles,
  };
}

/** The pointed-at element leads, so the comment reads as being about it. */
export function artifactPointMessageText(record: ElementContextRecord, comment: string): string {
  return `${formatComposerContextReference(record)} ${comment.trim()}`;
}
