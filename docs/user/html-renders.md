# Visual replies

Agents can answer with a page instead of only text: a chart, table, diagram, image collage, or mockup. Ask for one ("show this as a chart", "make a collage of these screenshots") and the agent builds a self-contained HTML page, which appears in the thread above its written reply. It works with every provider, on web, desktop, and mobile.

Pages use your current theme, including custom themes, and follow light and dark mode as you switch. Scripts run inside the page, but it is sandboxed away from Boops and your session. Links you click in a page open in your browser. Use the expand button to open a page full screen. On web and desktop, use the zoom controls to see more detail.

Agents can place local images in a page by file path. Boops embeds them when the page is published, so the page keeps working after the original files move or are deleted. Deleting the thread deletes its pages.

Before publishing, agents check their work with screenshots from a small headless browser that Boops keeps for itself; it never uses a browser you installed. The first preview on a machine downloads it once (about 120 MB) into Boops' data folder, so that preview can take a minute. Browser tabs on a remote environment use the same browser, so whichever comes first downloads it. Some Linux hosts need [setup](remote-access.md#browser-host-setup) before it can start. Pages publish without it.

## Artifacts

An artifact is a page a bot keeps: a report, plan, dashboard, or small tool you come back to. Agents make one when a page is worth keeping, or when you ask ("keep this as an artifact"). It appears in the thread as a card that opens it. To keep a page that appeared inline, use its Save as artifact button.

Find a bot's artifacts in the Artifacts tab of the side panel on web and desktop, or from the bot's profile on mobile. Switch to All bots to see every bot's artifacts on that machine. On web and desktop, Artifacts at the bottom of the sidebar opens every bot's artifacts from all your machines at once, with a preview of each. Ask the agent to change an artifact and it saves a new version. Earlier versions stay, and you can switch between them while viewing it.

To ask for a change to one part of an artifact, turn on **Point at something** in its toolbar, then tap or click that part of the page. A small panel opens at the bottom, so you can keep looking at the page while you write. Your message goes to the thread that saved the version you're viewing, with the element you picked attached so the agent knows exactly what you mean. Tap something else to change your pick. While pointing is on, taps don't reach the page, so turn it off to use the page again.

Ask for an editable page, for example “Make a grocery checklist I can tick off on my phone.” An artifact can save changes on its machine and sync them to other open views. The latest version can edit the data. Earlier versions show that same data, so switching versions won’t undo edits.

For automatic updates, try “Every weekday at 8, add new assignments to this checklist and keep my checkmarks.” Each refresh runs an agent turn on the bot’s machine, even with the page closed. Ask the bot to change, pause or stop the routine, or manage it in Settings. Deleting the artifact also deletes its data and refresh routines.

Artifacts belong to the bot, not the thread, so deleting a thread keeps them. Deleting a bot deletes its artifacts. People you invited to a bot can't see its artifacts.

### Share an artifact

Sharing gives an artifact a link on its machine's [Boops Connect](./remote-access.md) address, so sign in and link that machine first. The link always shows the latest version, and only opens while the machine is online. Open an artifact and use **Share** in its toolbar on web and desktop, or in its menu on mobile, to choose who can open the link:

- **Only you**: the link opens only in browsers you have signed in. Choose **Open in browser** (**Open in Safari** on iPhone) to sign that browser in. The sign-in in the link you open lasts 10 minutes; after that, the browser stays signed in.
- **Anyone with the link**: anyone can view the page and its saved data. Only signed-in browsers can save changes, so visitors can't edit a checklist.

Choose **Not shared** to end the link. Sharing again makes a new link, and the old one and its sign-ins stop working.

To use an artifact like an app, open it in your phone's browser and add it to the Home Screen. It opens full screen with its own icon.

## MCP apps

Some MCP servers return an interactive app with their tool results, following the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard. When an agent calls one of those tools, the app appears in the thread below the tool call, on web, desktop, and mobile. The tool call keeps its input and result, so you can still read them when an app shows nothing. Codex and Claude support this today, for Boops' own tools, the bot's connectors, and MCP servers you pass in the provider's launch arguments. A bot does not load your own Claude or Codex MCP configuration. Claude needs Claude Code 2.1.301 or newer; older versions and other providers show these calls as ordinary tool calls.

Apps follow your theme. An app can call tools on its own server and post a message to the thread; Boops asks first unless the server marks the tool as read-only, and it asks before every message. On mobile, an app also asks before opening a link, and Boops asks before saving a file an app offers. An app stays viewable after its agent stops, but using it needs the agent of the thread that created it running, so send a message in that thread first if the app says it is unavailable. An app that navigates away from its own page is stopped.

An app can open full screen right after you tap or click in it. On web and desktop, a tap in the app within five seconds of a click or key press elsewhere in Boops doesn't count, so tap it again after that. Use the button in its top corner, or press Escape outside the app, to return it to the thread. Anything else that needs your attention, such as an approval, also returns it to the thread. On mobile, full screen opens the app again in its own screen, so anything the app does not save itself starts over. An app can also keep the agent informed of what you did in it, such as a filter you picked; Boops sends the latest note from each app with your next message.
