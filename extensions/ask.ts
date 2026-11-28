import type {
  ExtensionAPI,
  ExtensionContext,
  ToolCallEvent,
} from "@earendil-works/pi-coding-agent";

/**
 * Approval prompts before tool calls.
 *
 * Pi's core has no built-in "ask before every tool" flag: the harness runs in
 * full execution mode and leaves approval gates to extensions. This extension
 * registers one so `pi --ask` prompts before each call, and blocks instead of
 * prompting when the session has no UI (print/JSON modes), because a silent
 * allow would defeat the flag's purpose.
 */

export const ASK_FLAG = "ask";
export const ASK_ALLOW_FLAG = "ask-allow";

// Tool names that never change state. `--ask-allow read-only` expands to this
// set so the common "only ask before mutations" preference needs no long list.
const READ_ONLY_TOOL_NAMES = ["read", "ls", "grep", "find"];

// Input previews are shown in a dialog, so they are bounded rather than dumped
// whole: a large edit or a long bash command must not push the prompt off screen
// or hide the decision behind a wall of text.
const MAX_PREVIEW_CHARS = 1200;

/** Parse a comma/whitespace-separated tool allow list, expanding `read-only`. */
export function parseAllowList(raw: unknown): Set<string> {
  const allowed = new Set<string>();
  if (typeof raw !== "string") return allowed;

  for (const token of raw.split(/[\s,]+/)) {
    if (!token) continue;
    if (token.toLowerCase() === "read-only") {
      for (const name of READ_ONLY_TOOL_NAMES) allowed.add(name);
      continue;
    }
    allowed.add(token);
  }
  return allowed;
}

/** Return the part of a tool input that best explains what the call will do. */
export function describeToolCall(event: ToolCallEvent): string {
  const input = (event.input ?? {}) as Record<string, unknown>;
  const command = input.command;
  if (typeof command === "string" && command.trim()) return command;

  const path = input.path ?? input.file_path ?? input.filePath;
  if (typeof path === "string" && path.trim()) return path;

  const text = JSON.stringify(input, null, 2);
  return text === "{}" ? "(no arguments)" : text;
}

function truncate(text: string, limit = MAX_PREVIEW_CHARS): string {
  if (text.length <= limit) return text;
  const omitted = text.length - limit;
  return `${text.slice(0, limit)}\n… truncated ${omitted} character(s)`;
}

export default function askExtension(pi: ExtensionAPI): void {
  pi.registerFlag(ASK_FLAG, {
    description:
      "Ask for confirmation before every tool call (blocks when no UI is available)",
    type: "boolean",
    default: false,
  });

  pi.registerFlag(ASK_ALLOW_FLAG, {
    description:
      "Tools to run without asking under --ask, comma-separated (use 'read-only' for read/ls/grep/find)",
    type: "string",
    default: "",
  });

  // Pi runs sibling tool calls concurrently, but a terminal dialog is a single
  // shared surface. Chaining the prompts keeps one confirmation visible at a
  // time so an approval cannot land on the wrong call.
  let promptQueue: Promise<unknown> = Promise.resolve();
  function serializePrompt<T>(run: () => Promise<T>): Promise<T> {
    const next = promptQueue.then(run, run);
    promptQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  const isEnabled = (): boolean => pi.getFlag(ASK_FLAG) === true;

  pi.on("session_start", async (_event, ctx: ExtensionContext) => {
    if (!isEnabled()) return;
    ctx.ui.notify(`--ask is on: approving ${describeAllowList(pi)}`, "info");
  });

  pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext) => {
    if (!isEnabled()) return undefined;
    if (parseAllowList(pi.getFlag(ASK_ALLOW_FLAG)).has(event.toolName))
      return undefined;

    if (!ctx.hasUI) {
      return {
        block: true,
        reason: `--ask requires approval for ${event.toolName}, but this session has no UI to ask in`,
      };
    }

    const approved = await serializePrompt(() =>
      ctx.ui.confirm(
        `Allow ${event.toolName}?`,
        `${truncate(describeToolCall(event))}\n\n--ask asks before every tool call; deny to block this one.`,
        ctx.signal ? { signal: ctx.signal } : undefined,
      ),
    );

    if (!approved) {
      return {
        block: true,
        reason: `Blocked by the user before running ${event.toolName}`,
      };
    }
    return undefined;
  });
}

function describeAllowList(pi: ExtensionAPI): string {
  const allowed = [...parseAllowList(pi.getFlag(ASK_ALLOW_FLAG))];
  return allowed.length
    ? `every other tool call (skipping ${allowed.join(", ")})`
    : "every tool call";
}
