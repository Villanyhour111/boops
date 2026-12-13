import { ArtifactId, EnvironmentId } from "@t3tools/contracts";
import {
  ARTIFACT_POINT_MODE_METHOD,
  ARTIFACT_POINT_PICKED_METHOD,
  ARTIFACT_POINT_READY_METHOD,
} from "@t3tools/shared/artifactPoint";
import { injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

import { HtmlRenderDocument } from "./BrowserDocumentFrame";

vi.mock(import("~/state/artifacts"), () => ({
  connectArtifactData: (_registry, target, send) => {
    send({ revision: 3, json: JSON.stringify([target.artifactId]) });
    return {
      write: async (request) => {
        if (
          typeof request !== "object" ||
          request === null ||
          !("id" in request) ||
          typeof request.id !== "number"
        )
          return;
        // A second device saves a newer value before the first write's acknowledgment arrives.
        send({ revision: 5, json: '["other"]' });
        send({ id: request.id, revision: 4 });
      },
      stop: () => {},
    };
  },
}));

const sizeChanged = (height: number) => ({
  jsonrpc: "2.0",
  method: "ui/notifications/size-changed",
  params: { height },
});

describe("HtmlRenderDocument", () => {
  it("reads and edits a sandboxed artifact without rolling back a newer push", async () => {
    const html = injectHtmlRenderBootstrap(`<script>
      (async () => {
        const first = await boopsData.read();
        const updates = [];
        boopsData.subscribe(({value}) => updates.push(value[0]));
        const saved = await boopsData.write(["local"], first.revision);
        const latest = await boopsData.read();
        parent.postMessage({ artifactResult: { updates, saved, latest } }, "*");
      })();
    </script>`);
    const src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    using _url = { [Symbol.dispose]: () => URL.revokeObjectURL(src) };
    const result = vi.fn();
    const onMessage = (event: MessageEvent) => {
      if (event.data?.artifactResult) result(event.data.artifactResult);
    };
    window.addEventListener("message", onMessage);
    using _listener = { [Symbol.dispose]: () => window.removeEventListener("message", onMessage) };
    await using _screen = await render(
      <HtmlRenderDocument
        src={src}
        title="List"
        dataTarget={{
          artifactId: ArtifactId.make("list"),
          environmentId: EnvironmentId.make("server"),
          attachmentId: "page",
        }}
      />,
    );
    await vi.waitFor(() =>
      expect(result).toHaveBeenCalledWith({
        updates: ["list", "other"],
        saved: 4,
        latest: { value: ["other"], revision: 5 },
      }),
    );
  });

  it("reports the page's first height and ignores messages from other windows", async () => {
    using pageUrl = (() => {
      const page = `<script>parent.postMessage(${JSON.stringify(sizeChanged(321))}, "*");</script>`;
      const url = URL.createObjectURL(new Blob([page], { type: "text/html" }));
      return { url, [Symbol.dispose]: () => URL.revokeObjectURL(url) };
    })();
    const onContentHeight = vi.fn();
    await using _screen = await render(
      <HtmlRenderDocument src={pageUrl.url} title="Report" onContentHeight={onContentHeight} />,
    );

    await vi.waitFor(() => expect(onContentHeight).toHaveBeenCalledWith(321));

    // Listeners run in registration order, so once this one sees the message the frame's has too.
    const delivered = new Promise<void>((resolve) =>
      window.addEventListener("message", () => resolve(), { once: true }),
    );
    window.postMessage(sizeChanged(999), "*");
    await delivered;
    expect(onContentHeight).toHaveBeenCalledTimes(1);
  });

  it("sends point mode on load and reports the page's ready and validated picks", async () => {
    const notify = (method: string, params: unknown) =>
      `parent.postMessage(${JSON.stringify({ jsonrpc: "2.0", method, params })}, "*");`;
    using pageUrl = (() => {
      const page = `<script>
        ${notify(ARTIFACT_POINT_READY_METHOD, {})}
        addEventListener("message", (event) => {
          if (event.data?.method !== ${JSON.stringify(ARTIFACT_POINT_MODE_METHOD)}) return;
          if (!event.data.params.enabled) return;
          ${notify(ARTIFACT_POINT_PICKED_METHOD, { tagName: "<img onerror>" })}
          ${notify(ARTIFACT_POINT_PICKED_METHOD, { tagName: "H1", text: " Title ", selector: "h1" })}
        });
      </script>`;
      const url = URL.createObjectURL(new Blob([page], { type: "text/html" }));
      return { url, [Symbol.dispose]: () => URL.revokeObjectURL(url) };
    })();
    const onPointReady = vi.fn();
    const onPointPick = vi.fn();
    await using _screen = await render(
      <HtmlRenderDocument
        src={pageUrl.url}
        title="Point"
        point="picking"
        onPointReady={onPointReady}
        onPointPick={onPointPick}
      />,
    );

    await vi.waitFor(() =>
      expect(onPointPick).toHaveBeenCalledWith({
        tagName: "h1",
        selector: "h1",
        text: "Title",
        htmlPreview: "",
        styles: "",
      }),
    );
    expect(onPointReady).toHaveBeenCalledTimes(1);
    // The host validates picks, so the malformed one never arrives.
    expect(onPointPick.mock.calls.map(([pick]) => pick.tagName)).not.toContain("<img onerror>");
  });
});

it("keeps the first and last selected card rings inside the fitted renderer frame", async () => {
  const html = injectHtmlRenderBootstrap(`<!doctype html><html><head><style>
    main { display: grid; gap: 12px; }
    button { box-sizing: border-box; width: 100%; height: 72px; border: 0; }
    button[aria-pressed="true"] { outline: 3px solid blue; outline-offset: 2px; }
  </style></head><body><main>
    <button id="first" aria-pressed="false">Meadow</button>
    <button id="middle" aria-pressed="false">Harbor</button>
    <button id="last" aria-pressed="false">Orchid</button>
  </main><script>
    document.querySelectorAll("button").forEach(function(button) {
      button.addEventListener("click", function() {
        document.querySelectorAll("button").forEach(function(card) {
          card.setAttribute("aria-pressed", String(card === button));
        });
      });
    });
    window.addEventListener("message", function(event) {
      if (event.source !== window.parent || event.data.type !== "select-card") return;
      var button = document.getElementById(event.data.id);
      button.click();
      var rect = button.getBoundingClientRect();
      var style = getComputedStyle(button);
      var ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      window.parent.postMessage({
        type: "selected-card-bounds",
        id: button.id,
        selected: button.getAttribute("aria-pressed") === "true",
        ring: ring,
        left: rect.left - ring,
        right: rect.right + ring,
        top: rect.top - ring,
        bottom: rect.bottom + ring,
        pageHeight: document.documentElement.getBoundingClientRect().height,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth
      }, "*");
    });
  </script></body></html>`);
  const src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  using _url = { [Symbol.dispose]: () => URL.revokeObjectURL(src) };
  const container = document.createElement("div");
  container.style.width = "728px";
  const reports = new Map<
    string,
    {
      selected: boolean;
      ring: number;
      left: number;
      right: number;
      top: number;
      bottom: number;
      pageHeight: number;
      viewportHeight: number;
      viewportWidth: number;
      scrollWidth: number;
    }
  >();
  const messages = new AbortController();
  using _messages = { [Symbol.dispose]: () => messages.abort() };
  window.addEventListener(
    "message",
    (event) => {
      const frame = container.querySelector("iframe");
      if (event.source === frame?.contentWindow && event.data?.type === "selected-card-bounds") {
        reports.set(event.data.id, event.data);
      }
    },
    { signal: messages.signal },
  );
  const contentHeight = vi.fn((height: number) => {
    container.style.setProperty("--content-height", `${height}px`);
  });
  await using screen = await render(
    <>
      <style>{`iframe[title="Edge cards"] {
        display: block; width: 100%; height: var(--content-height, 120px); border: 0;
      }`}</style>
      <HtmlRenderDocument src={src} title="Edge cards" onContentHeight={contentHeight} />
    </>,
    { container },
  );

  await vi.waitFor(() => expect(contentHeight).toHaveBeenCalled());
  const frame = screen.getByTitle("Edge cards").element() as HTMLIFrameElement;
  await vi.waitFor(() => {
    expect(frame.getBoundingClientRect().height).toBe(contentHeight.mock.lastCall?.[0]);
  });

  for (const id of ["first", "last"]) {
    frame.contentWindow?.postMessage({ type: "select-card", id }, "*");
    await vi.waitFor(() => expect(reports.get(id)?.selected).toBe(true));
    const bounds = reports.get(id)!;
    expect(bounds.ring).toBe(5);
    expect(bounds.viewportWidth).toBe(728);
    expect(bounds.pageHeight).toBe(contentHeight.mock.lastCall?.[0]);
    expect(bounds.viewportHeight).toBe(bounds.pageHeight);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(bounds.viewportWidth);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewportHeight);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.viewportWidth);
  }
});
