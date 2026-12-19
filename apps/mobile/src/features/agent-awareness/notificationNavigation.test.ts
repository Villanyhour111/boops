import type { Notification, NotificationResponse } from "expo-notifications";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

import {
  extractAgentNotificationDeepLink,
  extractAgentNotificationTaskThread,
  extractBotWidgetRefreshEnvironment,
  routeAgentNotificationResponseOnce,
  threadDeepLinkOnScreen,
} from "./notificationPayload";

function responseWithData(data: Record<string, unknown>, identifier = "notification-1") {
  return {
    notification: {
      request: {
        identifier,
        content: {
          data,
        },
      },
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("consumeLastAgentNotificationResponse", () => {
  it("reports routing failures before clearing the response", async () => {
    const cause = new Error("notification routing unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseWithData({}, "notification-route") as NotificationResponse;
    const clearLastResponse = vi.fn(() => Promise.resolve());

    await consumeLastAgentNotificationResponse({
      getLastResponse: () => Promise.resolve(response),
      clearLastResponse,
      handleResponse: () => {
        throw cause;
      },
    });

    expect(clearLastResponse).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        _tag: "NotificationNavigationError",
        operation: "route",
        notificationId: "notification-route",
      }),
    );
  });
});

describe("extractAgentNotificationDeepLink", () => {
  it("uses explicit deep links from APNs payload data", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/threads/env/thread",
          environmentId: "ignored",
          threadId: "ignored",
        }),
      ),
    ).toBe("/threads/env/thread");
  });

  it("falls back to the thread route from environment and thread ids", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          environmentId: "env 1",
          threadId: "thread/2",
        }),
      ),
    ).toBe("/threads/env%201/thread%2F2");
  });

  it("falls back to ids when explicit deep link is not an agent thread route", () => {
    expect(
      extractAgentNotificationDeepLink(
        responseWithData({
          deepLink: "/",
          environmentId: "env",
          threadId: "thread",
        }),
      ),
    ).toBe("/threads/env/thread");
  });

  it("ignores malformed or external links", () => {
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "https://example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/settings" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "//example.com" })),
    ).toBeNull();
    expect(
      extractAgentNotificationDeepLink(responseWithData({ deepLink: "/threads/env/thread?x=1" })),
    ).toBeNull();
    expect(extractAgentNotificationDeepLink({})).toBeNull();
  });
});

describe("threadDeepLinkOnScreen", () => {
  it("names the conversation on screen, so its banners stay quiet", () => {
    expect(threadDeepLinkOnScreen("/threads/env/thread/files")).toBe("/threads/env/thread");
    expect(threadDeepLinkOnScreen("/threads/env/thread?menuRoot=1")).toBe("/threads/env/thread");
    expect(threadDeepLinkOnScreen("/threads/env/thread#x")).toBe("/threads/env/thread");
    expect(threadDeepLinkOnScreen("/settings")).toBeNull();
  });
});

describe("foregroundNotificationBehavior", () => {
  const notification = (data: Record<string, unknown>) =>
    responseWithData(data).notification as unknown as Notification;

  it.each([
    { name: "a bot opened from the menu", onScreen: "/threads/env/t1?menuRoot=1", shown: false },
    { name: "the same thread", onScreen: "/threads/env/t1", shown: false },
    { name: "the thread's files", onScreen: "/threads/env/t1/files", shown: false },
    { name: "another thread", onScreen: "/threads/env/t2?menuRoot=1", shown: true },
    { name: "another environment", onScreen: "/threads/env2/t1", shown: true },
    { name: "Home", onScreen: "/", shown: true },
  ])("shows a reply to env/t1 over $name: $shown", ({ onScreen, shown }) => {
    const behavior = foregroundNotificationBehavior(
      notification({ environmentId: "env", threadId: "t1", deepLink: "/threads/env/t1" }),
      threadDeepLinkOnScreen(onScreen),
    );
    expect(behavior).toMatchObject({
      shouldShowBanner: shown,
      shouldShowList: shown,
      shouldPlaySound: shown,
    });
  });
});

describe("routeAgentNotificationResponseOnce", () => {
  it("retries a failed initial response and deduplicates it after navigation succeeds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseWithData({ deepLink: "/threads/env/thread" }) as NotificationResponse;
    const handledResponseIds = new Set<string>();
    const navigate = vi.fn().mockImplementationOnce(() => {
      throw new Error("navigation not ready");
    });
    const clearLastResponse = vi.fn(() => Promise.resolve());
    const consume = () =>
      consumeLastAgentNotificationResponse({
        getLastResponse: () => Promise.resolve(response),
        clearLastResponse,
        handleResponse: (response) =>
          routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate }),
      });

    await consume();
    expect(handledResponseIds.size).toBe(0);
    expect(clearLastResponse).not.toHaveBeenCalled();

    await consume();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenLastCalledWith("/threads/env/thread");
    expect(clearLastResponse).toHaveBeenCalledOnce();

    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it("discards malformed destination ids without leaving the response pending", async () => {
    const response = responseWithData({
      environmentId: "env",
      threadId: "\ud800",
    }) as NotificationResponse;
    const handledResponseIds = new Set<string>();
    const navigate = vi.fn();
    const clearLastResponse = vi.fn(() => Promise.resolve());

    await consumeLastAgentNotificationResponse({
      getLastResponse: () => Promise.resolve(response),
      clearLastResponse,
      handleResponse: (response) =>
        routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate }),
    });

    expect(navigate).not.toHaveBeenCalled();
    expect(clearLastResponse).toHaveBeenCalledOnce();
    expect(handledResponseIds.has("notification-1")).toBe(true);
  });

  it("does not navigate twice when the initial and listener responses refer to one notification", () => {
    const handledResponseIds = new Set<string>();
    const navigations: Array<string> = [];
    const response = responseWithData({
      environmentId: "env",
      threadId: "thread",
    });

    routeAgentNotificationResponseOnce({
      handledResponseIds,
      response,
      navigate: (deepLink) => navigations.push(deepLink),
    });
    routeAgentNotificationResponseOnce({
      handledResponseIds,
      response,
      navigate: (deepLink) => navigations.push(deepLink),
    });

    expect(navigations).toEqual(["/threads/env/thread"]);
  });
});

describe("extractAgentNotificationTaskThread", () => {
  it.each([
    {
      name: "APNs body",
      payload: {
        data: {
          dataString: JSON.stringify({ deepLink: "/threads/env%201/thread", threadId: "ignored" }),
        },
        aps: { "content-available": 1 },
      },
      expected: { environmentId: "env 1", threadId: "thread" },
    },
    {
      name: "Android alert path",
      payload: {
        data: { t3_kind: "agent_activity", dataString: null, alert_path: "/threads/env/t" },
      },
      expected: { environmentId: "env", threadId: "t" },
    },
    { name: "an overview alert", payload: { data: { alert_path: "/" } }, expected: null },
    { name: "a malformed body", payload: { data: { dataString: "{" } }, expected: null },
    { name: "a tapped response", payload: { actionIdentifier: "default" }, expected: null },
  ])("reads $name", ({ payload, expected }) => {
    expect(extractAgentNotificationTaskThread(payload)).toEqual(expected);
  });
});

describe("extractBotWidgetRefreshEnvironment", () => {
  it("recognizes a silent bot widget refresh and no other push", () => {
    const widgets = {
      data: { dataString: JSON.stringify({ kind: "bot-widgets", environmentId: "env-1" }) },
      aps: { "content-available": 1 },
    };
    const thread = { data: { dataString: JSON.stringify({ deepLink: "/threads/env-1/t" }) } };
    expect(extractBotWidgetRefreshEnvironment(widgets)).toBe("env-1");
    expect(extractAgentNotificationTaskThread(widgets)).toBeNull();
    expect(extractBotWidgetRefreshEnvironment(thread)).toBeNull();
  });
});
