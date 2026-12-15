export type T3McpToolLogo = "t3-code";

export interface T3McpToolPresentation {
  readonly displayName: string;
  readonly logo: T3McpToolLogo;
}

export type T3McpToolSummaryAction =
  | "capabilities"
  | "delegate"
  | "task-status"
  | "task-cancel"
  | "schedule-run"
  | "schedule-create"
  | "schedule-list"
  | "schedule-update"
  | "schedule-delete"
  | "thread-create"
  | "thread-list"
  | "thread-read"
  | "thread-send"
  | "thread-wait"
  | "thread-interrupt"
  | "workflow-stop"
  | "background-wait"
  | "thread-configuration"
  | "thread-configure"
  | "thread-fork"
  | "thread-merge"
  | "thread-search"
  | "thread-transfers"
  | "thread-organize"
  | "thread-update"
  | "queue-list"
  | "queue-read"
  | "queue-edit"
  | "queue-cancel"
  | "queue-reorder"
  | "queue-steer"
  | "question-list"
  | "question-read"
  | "question-respond"
  | "secret-request"
  | "user-action-request"
  | "worktree-handoff"
  | "worktree-list"
  | "worktree-status"
  | "project-list"
  | "project-read"
  | "project-create"
  | "project-update"
  | "project-delete"
  | "project-clone"
  | "environment-read"
  | "environment-links"
  | "environment-link"
  | "environment-unlink"
  | "environment-update"
  | "theme-read"
  | "theme-set"
  | "attachment-prepare"
  | "attachment-discard"
  | "attachment-send"
  | "link-pr"
  | "unlink-pr"
  | "list-prs"
  | "watch-pr"
  | "unwatch-pr"
  | "write-pr-guides"
  | "read-pr-guide"
  | "browser"
  | "device"
  | "html-preview"
  | "html-render"
  | "artifact"
  | "home-feed"
  | "widget"
  | "send-to-user";

export interface T3McpToolDefinition {
  readonly displayName: string;
  readonly labels: readonly [action: string, running: string, completed: string, detail: string];
  readonly icon: "t3-code" | "browser" | "device" | "pull-request";
  readonly summaryAction: T3McpToolSummaryAction;
}

function tool(
  labels: T3McpToolDefinition["labels"],
  summaryAction: T3McpToolSummaryAction,
  icon: T3McpToolDefinition["icon"] = "t3-code",
  displayName = `${labels[0]} ${labels[3]}`,
): T3McpToolDefinition {
  return { displayName, labels, icon, summaryAction };
}

// Codex registers "boops-direct" for tools kept out of Code Mode. The t3 names are from older threads.
const T3_MCP_SERVER_ALIASES = new Set([
  "boops",
  "boops-direct",
  "boops_direct",
  "t3-code",
  "t3_code",
  "t3code",
  "t3-code-direct",
  "t3_code_direct",
]);

/** Whether an MCP server name is the app's own, which users should not see as a third party. */
export function isT3McpServerName(name: string): boolean {
  return T3_MCP_SERVER_ALIASES.has(name.trim().toLowerCase());
}

const T3_MCP_TOOLS: Readonly<Record<string, T3McpToolDefinition>> = {
  message_child_bot: tool(["Message", "Messaging", "Messaged", "a bot"], "thread-send"),
  message_bot: tool(["Message", "Messaging", "Messaged", "a bot"], "thread-send"),
  report_to_parent: tool(["Report", "Reporting", "Reported", "to the parent bot"], "thread-send"),
  link_pull_request: tool(
    ["Link", "Linking", "Linked", "a pull request"],
    "link-pr",
    "pull-request",
  ),
  link_pull_requests: tool(
    ["Link", "Linking", "Linked", "pull requests"],
    "link-pr",
    "pull-request",
  ),
  unlink_pull_request: tool(
    ["Unlink", "Unlinking", "Unlinked", "a pull request"],
    "unlink-pr",
    "pull-request",
  ),
  unlink_pull_requests: tool(
    ["Unlink", "Unlinking", "Unlinked", "pull requests by state"],
    "unlink-pr",
    "pull-request",
  ),
  list_thread_pull_requests: tool(
    ["Check", "Checking", "Checked", "linked pull requests"],
    "list-prs",
    "pull-request",
  ),
  watch_pull_request: tool(
    ["Watch", "Watching", "Watching", "a pull request"],
    "watch-pr",
    "pull-request",
  ),
  unwatch_pull_request: tool(
    ["Stop watching", "Unwatching", "Stopped watching", "a pull request"],
    "unwatch-pr",
    "pull-request",
  ),
  write_pull_request_guides: tool(
    ["Write", "Writing", "Started writing", "review guides"],
    "write-pr-guides",
    "pull-request",
  ),
  read_pull_request_guide: tool(
    ["Read", "Reading", "Read", "a review guide"],
    "read-pr-guide",
    "pull-request",
  ),
  orchestrator_capabilities: tool(
    ["Get", "Getting", "Got", "orchestration capabilities"],
    "capabilities",
  ),
  delegate_task: tool(["Delegate", "Delegating", "Delegated", "a child task"], "delegate"),
  task_status: tool(["Get", "Getting", "Got", "delegated task status"], "task-status"),
  task_cancel: tool(
    ["Cancel", "Canceling", "Requested cancellation of", "a delegated task"],
    "task-cancel",
  ),
  schedule_task: tool(["Schedule", "Scheduling", "Scheduled", "a task"], "schedule-create"),
  list_scheduled_tasks: tool(["List", "Listing", "Listed", "scheduled tasks"], "schedule-list"),
  update_scheduled_task: tool(
    ["Update", "Updating", "Updated", "a scheduled task"],
    "schedule-update",
  ),
  delete_scheduled_task: tool(
    ["Delete", "Deleting", "Requested deletion of", "a scheduled task"],
    "schedule-delete",
  ),
  request_secret: tool(["Ask for", "Asking for", "Asked for", "a secret"], "secret-request"),
  request_user_action: tool(
    ["Ask for", "Asking for", "Asked for", "your help"],
    "user-action-request",
  ),
  create_threads: tool(["Create", "Creating", "Created", "Boops conversations"], "thread-create"),
  t3_thread_start: tool(["Start", "Starting", "Started", "a Boops conversation"], "thread-create"),
  boops_thread_list: tool(["List", "Listing", "Listed", "Boops conversations"], "thread-list"),
  boops_thread_read: tool(["Read", "Reading", "Read", "a Boops conversation"], "thread-read"),
  boops_thread_send: tool(["Send", "Sending", "Sent", "to a Boops conversation"], "thread-send"),
  boops_thread_wait: tool(["Wait", "Waiting", "Waited", "for a Boops conversation"], "thread-wait"),
  boops_workflow_stop: tool(
    ["Stop", "Stopping", "Requested a stop for", "a workflow"],
    "workflow-stop",
  ),
  boops_background_wait: tool(
    ["Update", "Updating", "Updated", "background waits"],
    "background-wait",
  ),
  boops_thread_interrupt: tool(
    ["Interrupt", "Interrupting", "Requested an interrupt of", "a Boops conversation"],
    "thread-interrupt",
  ),
  boops_worktree_handoff: tool(
    ["Hand off", "Handing off", "Handed off", "conversation to a git worktree"],
    "worktree-handoff",
  ),
  boops_worktree_status: tool(
    ["Get", "Getting", "Got", "conversation worktree status"],
    "worktree-status",
  ),
  preview_status: tool(["Get", "Getting", "Got", "preview browser status"], "browser", "browser"),
  preview_open: tool(
    ["Open", "Opening", "Opened", "a page in the preview browser"],
    "browser",
    "browser",
  ),
  preview_navigate: tool(
    ["Navigate", "Navigating", "Navigated", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_dialog: tool(
    ["Respond", "Responding", "Responded", "to a preview browser dialog"],
    "browser",
    "browser",
  ),
  preview_snapshot: tool(
    ["Take a snapshot of", "Taking a snapshot of", "Took a snapshot of", "the preview page"],
    "browser",
    "browser",
    "Snapshot the preview page",
  ),
  preview_act: tool(["Use", "Using", "Used", "the preview browser"], "browser", "browser"),
  preview_click: tool(
    ["Click", "Clicking", "Clicked", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_press: tool(
    ["Press", "Pressing", "Pressed", "a key in the preview browser"],
    "browser",
    "browser",
  ),
  preview_type: tool(["Type", "Typing", "Typed", "in the preview browser"], "browser", "browser"),
  preview_hover: tool(
    ["Hover", "Hovering", "Hovered", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_select: tool(
    ["Choose", "Choosing", "Chose", "an option in the preview browser"],
    "browser",
    "browser",
  ),
  preview_drag: tool(
    ["Drag", "Dragging", "Dragged", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_upload: tool(
    ["Upload", "Uploading", "Uploaded", "files to the preview browser"],
    "browser",
    "browser",
  ),
  preview_scroll: tool(
    ["Scroll", "Scrolling", "Scrolled", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_resize: tool(
    ["Resize", "Resizing", "Resized", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_evaluate: tool(
    ["Evaluate", "Evaluating", "Evaluated", "script in the preview browser"],
    "browser",
    "browser",
  ),
  preview_wait_for: tool(
    ["Wait", "Waiting", "Waited", "for the preview page"],
    "browser",
    "browser",
  ),
  preview_set_appearance: tool(
    ["Set", "Setting", "Set", "preview browser appearance"],
    "browser",
    "browser",
  ),
  preview_recording_start: tool(
    ["Start", "Starting", "Started", "recording the preview browser"],
    "browser",
    "browser",
  ),
  preview_recording_stop: tool(
    ["Stop", "Stopping", "Stopped", "recording the preview browser"],
    "browser",
    "browser",
  ),
  device_list: tool(["List", "Listing", "Listed", "simulators and emulators"], "device", "device"),
  device_open: tool(
    ["Open", "Opening", "Opened", "a device in the Device panel"],
    "device",
    "device",
  ),
  device_screenshot: tool(
    ["Take a screenshot of", "Taking a screenshot of", "Took a screenshot of", "the device"],
    "device",
    "device",
  ),
  device_close: tool(["Close", "Closing", "Closed", "a device"], "device", "device"),
  run_scheduled_task_now: tool(
    ["Run", "Running", "Requested a run of", "a scheduled task"],
    "schedule-run",
  ),
  boops_queue: tool(["Manage", "Managing", "Managed", "queued messages"], "queue-edit"),
  boops_pending_request: tool(
    ["Handle", "Handling", "Handled", "pending questions"],
    "question-respond",
  ),
  t3_queue_list: tool(["List", "Listing", "Listed", "queued messages"], "queue-list"),
  t3_queue_read: tool(["Read", "Reading", "Read", "a queued message"], "queue-read"),
  t3_queue_edit: tool(["Edit", "Editing", "Edited", "a queued message"], "queue-edit"),
  t3_queue_cancel: tool(
    ["Cancel", "Canceling", "Requested cancellation of", "a queued run"],
    "queue-cancel",
  ),
  t3_queue_reorder: tool(["Reorder", "Reordering", "Reordered", "a queued run"], "queue-reorder"),
  t3_queue_promote_to_steer: tool(
    ["Steer with", "Steering with", "Requested steering with", "a queued message"],
    "queue-steer",
  ),
  t3_pending_request_list: tool(
    ["List", "Listing", "Listed", "pending questions"],
    "question-list",
  ),
  t3_pending_request_read: tool(["Read", "Reading", "Read", "pending questions"], "question-read"),
  t3_pending_request_respond: tool(
    ["Answer", "Answering", "Answered", "pending questions"],
    "question-respond",
  ),
  t3_thread_configuration: tool(
    ["Read", "Reading", "Read", "conversation configuration"],
    "thread-configuration",
  ),
  boops_thread_configure: tool(
    ["Use", "Using", "Used", "conversation model settings"],
    "thread-configure",
  ),
  boops_thread_transfer: tool(["Use", "Using", "Used", "conversation transfers"], "thread-fork"),
  t3_thread_fork: tool(
    ["Fork", "Forking", "Requested a fork of", "this conversation"],
    "thread-fork",
  ),
  t3_thread_merge_back: tool(
    ["Merge", "Merging", "Requested a merge of", "conversation context"],
    "thread-merge",
  ),
  boops_thread_search: tool(
    ["Search", "Searching", "Searched", "conversation content"],
    "thread-search",
  ),
  t3_thread_transfers: tool(
    ["Read", "Reading", "Read", "conversation transfers"],
    "thread-transfers",
  ),
  boops_thread_organize: tool(
    ["Organize", "Organizing", "Organized", "a conversation"],
    "thread-organize",
  ),
  start_fresh_session: tool(["Start", "Starting", "Started", "a fresh session"], "thread-organize"),
  boops_thread_update: tool(
    ["Update", "Updating", "Updated", "Boops conversation metadata"],
    "thread-update",
  ),
  boops_worktree_list: tool(["List", "Listing", "Listed", "workspace branches"], "worktree-list"),
  boops_preview_list: tool(["List", "Listing", "Listed", "preview tabs"], "browser", "browser"),
  boops_preview_close: tool(["Close", "Closing", "Closed", "a preview tab"], "browser", "browser"),
  boops_environment_read: tool(
    ["Read", "Reading", "Read", "environment preferences"],
    "environment-read",
  ),
  boops_environment_links: tool(
    ["List", "Listing", "Listed", "linked environments"],
    "environment-links",
  ),
  boops_environment_link: tool(
    ["Ask to link", "Asking to link", "Asked to link", "an environment"],
    "environment-link",
  ),
  boops_environment_unlink: tool(
    ["Forget", "Forgetting", "Forgot", "a linked environment"],
    "environment-unlink",
  ),
  boops_environment_preferences_update: tool(
    ["Update", "Updating", "Updated", "environment preferences"],
    "environment-update",
  ),
  boops_theme_read: tool(["Read", "Reading", "Read", "themes"], "theme-read"),
  boops_theme_set: tool(["Set", "Setting", "Set", "the theme"], "theme-set"),
  boops_thread_launch: tool(
    ["Launch", "Launching", "Launched", "a project conversation"],
    "thread-create",
  ),
  boops_project_list: tool(["List", "Listing", "Listed", "projects"], "project-list"),
  boops_project_read: tool(["Read", "Reading", "Read", "a project"], "project-read"),
  boops_project_create: tool(
    ["Register", "Registering", "Registered", "a project"],
    "project-create",
  ),
  boops_project_update: tool(["Update", "Updating", "Updated", "a project"], "project-update"),
  boops_bot_archive: tool(
    ["Suggest archiving", "Suggesting archiving", "Suggested archiving", "a bot"],
    "project-update",
  ),
  boops_bot_unarchive: tool(["Unarchive", "Unarchiving", "Unarchived", "a bot"], "project-update"),
  boops_bot_delete: tool(["Delete", "Deleting", "Deleted", "a bot"], "project-delete"),
  boops_project_clone: tool(["Clone", "Cloning", "Cloned", "a repository"], "project-clone"),
  boops_attachment_prepare_upload: tool(
    ["Prepare", "Preparing", "Prepared", "an attachment upload"],
    "attachment-prepare",
  ),
  boops_attachment_discard: tool(
    ["Discard", "Discarding", "Discarded", "a pending attachment"],
    "attachment-discard",
  ),
  boops_thread_send_attachments: tool(
    ["Send", "Sending", "Sent", "attachments"],
    "attachment-send",
  ),
  html_preview: tool(["Preview", "Previewing", "Previewed", "an HTML page"], "html-preview"),
  html_render: tool(["Render", "Rendering", "Rendered", "an HTML page"], "html-render"),
  artifact: tool(["Save", "Saving", "Saved", "an artifact"], "artifact"),
  home_feed: tool(["Update", "Updating", "Updated", "the home feed"], "home-feed"),
  widget: tool(["Build", "Building", "Built", "a widget"], "widget"),
  send_to_user: tool(["Send", "Sending", "Sent", "a message"], "send-to-user"),
};

export const T3_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(T3_MCP_TOOLS));

const LEGACY_TOOL_NAMES = Object.keys(T3_MCP_TOOLS)
  .filter((tool) => tool.startsWith("boops_"))
  .map((tool) => `t3_${tool.slice(6)}`);

function normalizeT3McpToolLabel(value: string): string {
  return value.replace(/\s+(?:complete|completed)\s*$/i, "").trim();
}

// Timelines resolve every work row's tool name on each update; names repeat across updates.
// ACP titles can carry whole commands, so long labels are parsed but not kept.
const toolNameCache = new Map<string, string | null>();
const TOOL_NAME_CACHE_LIMIT = 10_000;
const TOOL_NAME_CACHE_MAX_KEY_LENGTH = 256;

function resolveT3McpToolName(value: string): string | null {
  if (value.length > TOOL_NAME_CACHE_MAX_KEY_LENGTH) return parseT3McpToolName(value);
  const cached = toolNameCache.get(value);
  if (cached !== undefined) return cached;
  const name = parseT3McpToolName(value);
  if (toolNameCache.size >= TOOL_NAME_CACHE_LIMIT) toolNameCache.clear();
  toolNameCache.set(value, name);
  return name;
}

// Older threads recorded tools as `t3_*` before they became `boops_*`.
function canonicalToolName(tool: string): string {
  const renamed = tool.startsWith("t3_") ? `boops_${tool.slice(3)}` : tool;
  return Object.hasOwn(T3_MCP_TOOLS, renamed) ? renamed : tool;
}

function parseT3McpToolName(value: string): string | null {
  const name = parseRawT3McpToolName(value);
  return name === null ? null : canonicalToolName(name);
}

// ACP tool prefixes vary; match loosely but require a known display-name entry.
function parseRawT3McpToolName(value: string): string | null {
  const label = normalizeT3McpToolLabel(value);
  const mcpMatch = /^mcp__(?<server>.+?)__(?<tool>.+)$/i.exec(label);
  if (mcpMatch?.groups) {
    const { server, tool } = mcpMatch.groups;
    return server !== undefined &&
      tool !== undefined &&
      T3_MCP_SERVER_ALIASES.has(server.toLowerCase())
      ? tool
      : null;
  }

  const namespaceMatch =
    /^(?<server>boops[-_]direct|boops|t3[-_]code[-_]direct|t3-code|t3_code|t3code)(?:[.:/]|\s*·\s*)(?<tool>.+)$/i.exec(
      label,
    );
  if (namespaceMatch?.groups) {
    return namespaceMatch.groups.tool ?? null;
  }

  if (Object.hasOwn(T3_MCP_TOOLS, label)) return label;
  const prefixed = /^(?:mcp[-_]{1,2})?(?:t3[-_ ]?code|boops)(?:__|[-_.:/ ])(?<tool>.+)$/i.exec(
    label,
  );
  const candidate = prefixed?.groups?.tool ?? label;
  if (Object.hasOwn(T3_MCP_TOOLS, canonicalToolName(candidate))) return candidate;
  // OpenCode 2 thread prefixes can contain underscores; choose the longest known tool-name suffix.
  if (!/^(?:boops|t3-code)-/i.test(label)) return null;
  let longest: string | null = null;
  for (const tool of [...Object.keys(T3_MCP_TOOLS), ...LEGACY_TOOL_NAMES]) {
    if (label.endsWith(`_${tool}`) && tool.length > (longest?.length ?? 0)) longest = tool;
  }
  return longest;
}

export function resolveT3McpToolId(toolName: string | null | undefined): string | null {
  const name = toolName == null ? null : resolveT3McpToolName(toolName);
  return name !== null && Object.hasOwn(T3_MCP_TOOLS, name) ? name : null;
}

/** A bot writing to another bot; `to` is that bot's project id, null for the parent. */
export function resolveBotMessageToolCall(
  toolName: string | null | undefined,
  input: unknown,
): { readonly to: string | null; readonly text: string } | null {
  const id = resolveT3McpToolId(toolName);
  if (id !== "message_child_bot" && id !== "message_bot" && id !== "report_to_parent") return null;
  const fields = typeof input === "object" && input !== null ? (input as SummaryInput) : {};
  const text = typeof fields.message === "string" ? fields.message : "";
  if (id === "report_to_parent") return { to: null, text };
  return typeof fields.projectId === "string" ? { to: fields.projectId, text } : null;
}

type SummaryInput = Readonly<Record<string, unknown>>;

const asSummaryInput = (input: unknown): SummaryInput | undefined =>
  typeof input === "object" && input !== null ? (input as SummaryInput) : undefined;

/** Action tools present each call as the single-purpose tool its action replaced. */
const ACTION_TOOLS: Readonly<Record<string, (action: string) => string | undefined>> = {
  preview_act: (action) => `preview_${action}`,
  boops_queue: (action) => `t3_queue_${action}`,
  boops_pending_request: (action) => `t3_pending_request_${action}`,
  boops_thread_transfer: (action) =>
    ({ fork: "t3_thread_fork", merge_back: "t3_thread_merge_back", status: "t3_thread_transfers" })[
      action
    ],
};

/** Pass the call's input so an action tool resolves to the labels and summary of its action. */
export function resolveT3McpToolDefinition(
  toolName: string | null | undefined,
  input?: unknown,
): T3McpToolDefinition | null {
  const name = toolName == null ? null : resolveT3McpToolName(toolName);
  if (name === null || !Object.hasOwn(T3_MCP_TOOLS, name)) return null;
  const action = asSummaryInput(input)?.action;
  const actionTool = typeof action === "string" ? ACTION_TOOLS[name]?.(action) : undefined;
  return actionTool !== undefined && Object.hasOwn(T3_MCP_TOOLS, actionTool)
    ? T3_MCP_TOOLS[actionTool]!
    : T3_MCP_TOOLS[name]!;
}

/** Tools whose summary depends on which fields a call sets. */
const ACTION_SUMMARIES: Readonly<
  Record<string, (input: SummaryInput) => T3McpToolSummaryAction | undefined>
> = {
  boops_thread_configure: ({ modelSelection }) =>
    modelSelection === undefined ? "thread-configuration" : "thread-configure",
  schedule_task: ({ scheduledTaskId }) =>
    scheduledTaskId === undefined ? "schedule-create" : "schedule-update",
};

export function resolveT3McpSummaryAction(
  toolName: string | null | undefined,
  input: unknown,
): T3McpToolSummaryAction | null {
  const definition = resolveT3McpToolDefinition(toolName, input);
  if (definition === null) return null;
  const summarize = ACTION_SUMMARIES[resolveT3McpToolName(toolName!) ?? ""];
  const fields = asSummaryInput(input);
  return (fields && summarize?.(fields)) ?? definition.summaryAction;
}

export function resolveT3McpToolPresentation(
  toolName: string | null | undefined,
  input?: unknown,
): T3McpToolPresentation | null {
  const definition = resolveT3McpToolDefinition(toolName, input);
  return definition === null ? null : { displayName: definition.displayName, logo: "t3-code" };
}
