import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useNavigation } from "@react-navigation/native";
import type { ArtifactDataTarget } from "@t3tools/client-runtime/state/artifacts";
import type { ArtifactId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  ARTIFACT_POINT_PICKED_METHOD,
  ARTIFACT_POINT_READY_METHOD,
  readArtifactPointNativeMessage,
  readArtifactPointPick,
  type ArtifactPointPick,
} from "@t3tools/shared/artifactPoint";
import {
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  type HtmlRenderReference,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View, type ColorValue } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { uuidv4 } from "../../lib/uuid";
import { connectArtifactData } from "../../state/artifacts";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAssetUrlState, useRefreshAssetUrl } from "../../state/assets";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const ROW_BOTTOM_MARGIN = 8;

export function htmlRenderRowHeight(frameHeight: number) {
  return frameHeight + ROW_BOTTOM_MARGIN;
}

function useHtmlRenderTheme() {
  const { themeId, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  return mobileHtmlRenderTheme({
    themeId,
    appearance: themeAppearance,
    variables: themeVariables,
    systemColors: systemColorsActive,
    platform: Platform.OS,
  });
}

function postTheme(view: WebView<object> | null, theme: HtmlRenderTheme) {
  view?.injectJavaScript(
    `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(theme))}, "*"); true;`,
  );
}

const OVERFLOW_MESSAGE_TYPE = "t3-html-render-overflow";

const OVERFLOW_SCRIPT = `(function(){var last;function report(){var d=document.documentElement,b=document.body;var x=Math.max(d.scrollWidth,b?b.scrollWidth:0)>window.innerWidth+1,y=Math.max(d.scrollHeight,b?b.scrollHeight:0)>window.innerHeight+1,o=x+","+y;if(o===last)return;last=o;window.ReactNativeWebView.postMessage(JSON.stringify({type:${JSON.stringify(OVERFLOW_MESSAGE_TYPE)},x:x,y:y}));}report();if(window.ResizeObserver){var r=new ResizeObserver(report);r.observe(document.documentElement);if(document.body)r.observe(document.body);}window.addEventListener("resize",report);})();true;`;

type Overflow = { readonly x: boolean; readonly y: boolean };

const NO_OVERFLOW: Overflow = { x: false, y: false };

function readOverflowMessage(data: string): Overflow | null {
  try {
    const message: unknown = JSON.parse(data);
    return typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === OVERFLOW_MESSAGE_TYPE &&
      "x" in message &&
      typeof message.x === "boolean" &&
      "y" in message &&
      typeof message.y === "boolean"
      ? { x: message.x, y: message.y }
      : null;
  } catch {
    return null;
  }
}

const withoutFragment = (url: string) => url.split("#", 1)[0];

/** Point at an element in the page; only artifact pages offer it. */
export interface HtmlRenderPoint {
  readonly mode: boolean;
  /** While true the page keeps its highlight; turning it false clears it. */
  readonly picked: boolean;
  /** True once the page's picker is installed, false when that page goes away. */
  readonly onReady: (ready: boolean) => void;
  readonly onPick: (pick: ArtifactPointPick) => void;
}

function postPointMode(view: WebView<object> | null, enabled: boolean) {
  view?.injectJavaScript(`window.__boopsPointMode && window.__boopsPointMode(${enabled}); true;`);
}

export function HtmlRenderWebView(props: {
  readonly uri: string;
  readonly dataTarget?: ArtifactDataTarget | undefined;
  readonly title: string;
  readonly nested: boolean;
  readonly point?: HtmlRenderPoint | undefined;
  readonly onLoadError?: () => void;
}) {
  const theme = useHtmlRenderTheme();
  const [initialTheme] = useState(theme);
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [overflow, setOverflow] = useState(NO_OVERFLOW);
  const webView = useRef<WebView<object>>(null);
  const crashes = useRef(0);
  const shownTheme = useRef<HtmlRenderTheme | null>(null);
  const [token] = useState(() => (props.dataTarget ? uuidv4() : null));
  const connection = useRef<ReturnType<typeof connectArtifactData> | null>(null);
  const source = {
    uri: props.uri + htmlRenderThemeFragment(initialTheme) + (token ? `&boops-data=${token}` : ""),
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- close the data stream when the WebView leaves the screen
  useEffect(() => () => connection.current?.stop(), []);
  const pointGone = useEffectEvent(() => props.point?.onReady(false));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's picker leaves with the WebView
  useEffect(() => () => pointGone(), []);
  const pointable = props.point !== undefined;
  const pointMode = props.point?.mode ?? false;
  const pointPicked = props.point?.picked ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors point mode into the loaded page, which also clears its highlight
  useEffect(() => {
    if (pointable && !pointPicked) postPointMode(webView.current, pointMode);
  }, [pointable, pointMode, pointPicked]);
  const onDataMessage = (event: WebViewMessageEvent) => {
    if (
      !props.dataTarget ||
      !token ||
      withoutFragment(event.nativeEvent.url) !== withoutFragment(props.uri)
    )
      return;
    let envelope: unknown;
    try {
      envelope = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (
      typeof envelope !== "object" ||
      envelope === null ||
      !("token" in envelope) ||
      envelope.token !== token ||
      !("message" in envelope)
    )
      return;
    if (envelope.message === null) {
      connection.current?.stop();
      const view = webView.current;
      connection.current = connectArtifactData(appAtomRegistry, props.dataTarget, (data) => {
        view?.injectJavaScript(
          `if(location.href.split("#")[0] === ${JSON.stringify(withoutFragment(props.uri))}) window.__boopsReceive?.(${JSON.stringify(data)}); true;`,
        );
      });
    } else {
      void connection.current?.write(envelope.message);
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts theme changes into the already loaded WebView
  useEffect(() => {
    if (shownTheme.current === null || shownTheme.current === theme) return;
    shownTheme.current = theme;
    postTheme(webView.current, theme);
  }, [theme]);
  const onPointMessage = (event: WebViewMessageEvent): boolean => {
    const point = props.point;
    if (!point) return false;
    const message = readArtifactPointNativeMessage(event.nativeEvent.data);
    if (message === null) return false;
    if (withoutFragment(event.nativeEvent.url) !== withoutFragment(props.uri)) return true;
    if (message.method === ARTIFACT_POINT_READY_METHOD) {
      // A reloaded page starts with point mode off.
      postPointMode(webView.current, point.mode);
      point.onReady(true);
    } else if (message.method === ARTIFACT_POINT_PICKED_METHOD && point.mode) {
      const pick = readArtifactPointPick(message.params);
      if (pick !== null) point.onPick(pick);
    }
    return true;
  };
  const onMessage = (event: WebViewMessageEvent) => {
    if (onPointMessage(event)) return;
    if (props.nested) {
      const next = readOverflowMessage(event.nativeEvent.data);
      if (next !== null) setOverflow(next);
    } else {
      onDataMessage(event);
    }
  };
  const restart = () => {
    props.point?.onReady(false);
    crashes.current += 1;
    if (crashes.current > 1) {
      props.onLoadError?.();
      return;
    }
    shownTheme.current = null;
    setLoaded(false);
    setOverflow(NO_OVERFLOW);
    setGeneration((value) => value + 1);
  };
  const scrollable = !props.nested || overflow.x || overflow.y;
  return (
    <View
      style={
        props.nested ? { flex: 1 } : { flex: 1, backgroundColor: theme.variables["--background"] }
      }
    >
      <WebView<object>
        key={generation}
        ref={webView}
        source={source}
        accessibilityLabel={props.title}
        style={{ flex: 1, backgroundColor: "transparent" }}
        allowsInlineMediaPlayback
        contentInsetAdjustmentBehavior={props.nested ? "never" : "automatic"}
        bounces={!props.nested}
        showsVerticalScrollIndicator={!props.nested}
        showsHorizontalScrollIndicator={!props.nested}
        scrollEnabled={scrollable}
        // Patched Android WebView hands vertical drags to the feed at its edges; horizontal-only overflow leaves them to the feed.
        nestedScrollEnabled={props.nested && overflow.y}
        overScrollMode={props.nested ? "never" : "always"}
        onShouldStartLoadWithRequest={(request) =>
          request.isTopFrame === false ||
          withoutFragment(request.url) === withoutFragment(props.uri)
        }
        onOpenWindow={(event) => {
          const url = event.nativeEvent.targetUrl;
          if (/^https?:/i.test(url)) void tryOpenExternalUrl(url, "html-render");
        }}
        onLoadEnd={() => {
          setLoaded(true);
          shownTheme.current = theme;
          if (theme !== initialTheme) postTheme(webView.current, theme);
        }}
        onError={props.onLoadError}
        onHttpError={props.onLoadError}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
        {...(props.nested ? { injectedJavaScript: OVERFLOW_SCRIPT } : {})}
        // Without a message handler the page has no `ReactNativeWebView` to post to.
        {...(props.nested || props.dataTarget || props.point ? { onMessage } : {})}
      />
      {loaded ? null : (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </View>
  );
}

export function ThreadHtmlRender(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly render: HtmlRenderReference;
  readonly frameWidth: number;
  readonly iconColor: ColorValue;
}) {
  const navigation = useNavigation();
  const { attachmentId, title } = props.render;
  const height = htmlRenderFrameHeight(props.render, props.frameWidth);
  const fileName = htmlRenderFileName(title);
  return (
    <View style={{ marginBottom: ROW_BOTTOM_MARGIN }}>
      <View style={{ height }}>
        <HtmlRenderPage
          environmentId={props.environmentId}
          attachmentId={attachmentId}
          title={title}
          nested
          overlay={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${title}`}
              hitSlop={8}
              className="absolute right-1.5 top-1.5 h-7 w-7 items-center justify-center rounded-full border border-border/60 bg-card/80"
              onPress={() =>
                navigation.navigate("ThreadAttachment", {
                  environmentId: String(props.environmentId),
                  threadId: String(props.threadId),
                  attachmentId,
                  name: fileName,
                  mimeType: "text/html",
                  sizeBytes: "0",
                  htmlRender: "1",
                })
              }
            >
              <SymbolView
                name="arrow.up.left.and.arrow.down.right"
                size={12}
                tintColor={props.iconColor}
                type="monochrome"
              />
            </Pressable>
          }
        />
      </View>
    </View>
  );
}

/** A `-html` attachment page, minting and refreshing its signed URL. */
export function HtmlRenderPage(props: {
  readonly artifactId?: ArtifactId;
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly title: string;
  readonly nested: boolean;
  readonly point?: HtmlRenderPoint;
  /** Drawn over the page once it shows, not over a spinner or the unavailable notice. */
  readonly overlay?: ReactNode;
}) {
  const resource = {
    _tag: "attachment" as const,
    attachmentId: props.attachmentId,
    fileName: htmlRenderFileName(props.title),
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  const asset = useAssetUrlState(props.environmentId, resource);
  const refresh = useRefreshAssetUrl(props.environmentId, resource);
  // Signed URLs are re-minted periodically; following them would reload the page.
  const [uri, setUri] = useState<string | null>(null);
  if (uri === null && asset._tag === "Success") setUri(asset.url);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retried = useRef(false);
  const handleLoadError = () => {
    if (retried.current) {
      setFailed(true);
      return;
    }
    retried.current = true;
    void refresh().then((next) => {
      if (next === null) setFailed(true);
      else if (next !== uri) setUri(next);
      else setAttempt((value) => value + 1);
    });
  };

  if (uri !== null && !failed) {
    return (
      <>
        <HtmlRenderWebView
          key={`${uri}:${attempt}`}
          uri={uri}
          dataTarget={
            props.artifactId
              ? {
                  environmentId: props.environmentId,
                  artifactId: props.artifactId,
                  attachmentId: props.attachmentId,
                }
              : undefined
          }
          title={props.title}
          nested={props.nested}
          point={props.point}
          onLoadError={handleLoadError}
        />
        {props.overlay}
      </>
    );
  }
  if (failed || asset._tag === "Failure") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Reload ${props.title}`}
        className="flex-1 items-center justify-center"
        onPress={() => {
          retried.current = false;
          setFailed(false);
          if (uri === null) void refresh().then((next) => next !== null && setUri(next));
        }}
      >
        <Text className="text-sm text-foreground-muted">Page unavailable</Text>
      </Pressable>
    );
  }
  return (
    <View className="flex-1 items-center justify-center">
      <AppActivityIndicator />
    </View>
  );
}
