import { parseUrl } from "./url.ts";

const GITHUB_ISSUE_KINDS = new Set(["pull", "issues", "discussions"]);

function comparableUrlText(value: string): string {
  let text = value.trim().replace(/^https?:\/\//i, "");
  try {
    text = decodeURI(text);
  } catch {}
  return text.replace(/\/+$/, "");
}

function googleLabel(host: string, pathname: string): string | null {
  switch (host) {
    case "mail.google.com":
      return "Gmail";
    case "drive.google.com":
      return "Google Drive";
    case "calendar.google.com":
      return "Google Calendar";
    case "meet.google.com":
      return "Google Meet";
    case "docs.google.com":
      if (pathname.startsWith("/spreadsheets")) return "Google Sheets";
      if (pathname.startsWith("/presentation")) return "Google Slides";
      if (pathname.startsWith("/forms")) return "Google Forms";
      return "Google Docs";
    default:
      return null;
  }
}

function githubLabel(pathname: string): string {
  const [owner, repo, kind, number] = pathname.split("/").filter(Boolean);
  if (!owner) return "GitHub";
  if (!repo) return `GitHub ${owner}`;
  if (kind && GITHUB_ISSUE_KINDS.has(kind) && number && /^\d+$/.test(number)) {
    return `${owner}/${repo}#${number}`;
  }
  return `GitHub ${owner}/${repo}`;
}

/**
 * A short name for a link whose visible text is its own http(s) URL, or null when the
 * link has a written label worth keeping.
 */
export function bareUrlLinkLabel(text: string, href: string): string | null {
  const url = parseUrl(href);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  if (comparableUrlText(text) !== comparableUrlText(href)) return null;
  const host = url.host.toLowerCase().replace(/^www\./, "");
  if (host === "github.com") return githubLabel(url.pathname);
  return googleLabel(host, url.pathname) ?? host;
}
