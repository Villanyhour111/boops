function dataFromNotificationResponse(response: unknown): Record<string, unknown> | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const content = (request as { readonly content?: unknown }).content;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const data = (content as { readonly data?: unknown }).data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
}

function identifierFromNotificationResponse(response: unknown): string | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const identifier = (request as { readonly identifier?: unknown }).identifier;
  return typeof identifier === "string" ? identifier : null;
}

function encodeThreadDeepLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
}): string | null {
  if (input.environmentId.length === 0 || input.threadId.length === 0) {
    return null;
  }
  try {
    return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
  } catch {
    return null;
  }
}

function normalizeThreadDeepLink(value: string): string | null {
  if (
    value.trim() !== value ||
    value.startsWith("//") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }

  const parts = value.split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "threads") {
    return null;
  }

  try {
    return encodeThreadDeepLink({
      environmentId: decodeURIComponent(parts[2] ?? ""),
      threadId: decodeURIComponent(parts[3] ?? ""),
    });
  } catch {
    return null;
  }
}

/** Route params such as `?menuRoot=1` ride along in the path; only the thread names the conversation. */
export function threadDeepLinkOnScreen(pathname: string): string | null {
  const match = /^\/threads\/([^/?#]+)\/([^/?#]+)(?:[/?#]|$)/.exec(pathname);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  try {
    return encodeThreadDeepLink({
      environmentId: decodeURIComponent(match[1]),
      threadId: decodeURIComponent(match[2]),
    });
  } catch {
    return null;
  }
}

export function extractAgentNotificationDeepLink(response: unknown): string | null {
  const data = dataFromNotificationResponse(response);
  const deepLink = data?.deepLink;
  if (typeof deepLink === "string") {
    const normalizedDeepLink = normalizeThreadDeepLink(deepLink);
    if (normalizedDeepLink) {
      return normalizedDeepLink;
    }
  }

  const environmentId = data?.environmentId;
  const threadId = data?.threadId;
  if (typeof environmentId === "string" && typeof threadId === "string") {
    return encodeThreadDeepLink({ environmentId, threadId });
  }
  return null;
}

export function routeAgentNotificationResponseOnce(input: {
  readonly handledResponseIds: Set<string>;
  readonly response: unknown;
  readonly navigate: (deepLink: string) => void;
}): void {
  const responseId = identifierFromNotificationResponse(input.response);
  if (responseId && input.handledResponseIds.has(responseId)) {
    return;
  }
  const deepLink = extractAgentNotificationDeepLink(input.response);
  if (deepLink) {
    input.navigate(deepLink);
  }
  if (responseId) {
    input.handledResponseIds.add(responseId);
  }
}

export interface AgentNotificationThread {
  readonly environmentId: string;
  readonly threadId: string;
}

function threadFromDeepLink(value: unknown): AgentNotificationThread | null {
  if (typeof value !== "string") return null;
  const deepLink = normalizeThreadDeepLink(value);
  const parts = deepLink?.split("/");
  if (parts?.[1] !== "threads") return null;
  return {
    environmentId: decodeURIComponent(parts[2] ?? ""),
    threadId: decodeURIComponent(parts[3] ?? ""),
  };
}

/**
 * The thread a background notification task was woken for. APNs hands the task the push's
 * `body` as `dataString`; Android forwards its agent alert data, which routes by `alert_path`.
 */
export function extractAgentNotificationTaskThread(
  payload: unknown,
): AgentNotificationThread | null {
  if (typeof payload !== "object" || payload === null) return null;
  const data = (payload as { readonly data?: unknown }).data;
  if (typeof data !== "object" || data === null) return null;
  const { dataString, alert_path: alertPath } = data as Record<string, unknown>;
  if (typeof dataString === "string") {
    try {
      const body: unknown = JSON.parse(dataString);
      if (typeof body === "object" && body !== null) {
        return threadFromDeepLink((body as { readonly deepLink?: unknown }).deepLink);
      }
    } catch {}
  }
  return threadFromDeepLink(alertPath);
}

/** The environment a silent bot widget refresh push came from, or null for any other push. */
export function extractBotWidgetRefreshEnvironment(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const data = (payload as { readonly data?: unknown }).data;
  if (typeof data !== "object" || data === null) return null;
  const { dataString } = data as Record<string, unknown>;
  if (typeof dataString !== "string") return null;
  try {
    const body: unknown = JSON.parse(dataString);
    if (typeof body !== "object" || body === null) return null;
    const { kind, environmentId } = body as Record<string, unknown>;
    return kind === "bot-widgets" && typeof environmentId === "string" && environmentId.length > 0
      ? environmentId
      : null;
  } catch {
    return null;
  }
}
