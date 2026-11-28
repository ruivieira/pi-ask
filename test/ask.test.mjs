import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Loads the TypeScript extension through the installed Pi runtime, so the tests
// exercise the same loader Pi uses. The extension itself only imports Pi types,
// which are erased at load time.
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const piRoot = findPiPackage();
const requirePi = createRequire(join(piRoot, "package.json"));
const { createJiti } = requirePi("jiti");
const jiti = createJiti(import.meta.url, { fsCache: false, tryNative: false });

const {
  default: askExtension,
  parseAllowList,
  describeToolCall,
} = await jiti.import(join(root, "extensions/ask.ts"));

/**
 * Locate @earendil-works/pi-coding-agent so jiti can be borrowed from it.
 *
 * Set PI_TEST_PACKAGE_ROOT to point at a specific installation; otherwise the
 * repository's own node_modules, the global npm root, and the default Pi install
 * layout are tried, newest version first.
 */
function findPiPackage() {
  const candidates = [];
  if (process.env.PI_TEST_PACKAGE_ROOT)
    candidates.push(process.env.PI_TEST_PACKAGE_ROOT);

  // A local install, which is what CI and a `npm install` dev setup use.
  candidates.push(join(root, "node_modules/@earendil-works/pi-coding-agent"));

  try {
    candidates.push(
      join(
        execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(),
        "@earendil-works/pi-coding-agent",
      ),
    );
  } catch {
    // npm is optional; fall through to the local install scan.
  }

  const releases = join(homedir(), ".pi/agent/install/releases");
  if (existsSync(releases)) {
    const versions = readdirSync(releases).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    for (const version of versions.reverse()) {
      candidates.push(
        join(releases, version, "node_modules/@earendil-works/pi-coding-agent"),
      );
    }
  }

  for (const candidate of candidates) {
    if (candidate && existsSync(join(candidate, "package.json")))
      return candidate;
  }
  throw new Error(
    "Could not locate @earendil-works/pi-coding-agent; set PI_TEST_PACKAGE_ROOT",
  );
}

/** Build a fake ExtensionAPI that records flags/handlers and serves flag values. */
function loadExtension(flags = {}) {
  const registeredFlags = new Map();
  const handlers = new Map();

  askExtension({
    registerFlag(name, options) {
      registeredFlags.set(name, options);
    },
    getFlag(name) {
      return name in flags ? flags[name] : registeredFlags.get(name)?.default;
    },
    on(event, handler) {
      handlers.set(event, handler);
    },
  });

  return { registeredFlags, handlers };
}

/** Build a fake ExtensionContext whose confirm() records prompts and resolves. */
function fakeContext({ hasUI = true, approve = true, signal } = {}) {
  const prompts = [];
  const notifications = [];
  return {
    ctx: {
      mode: hasUI ? "tui" : "print",
      hasUI,
      signal,
      ui: {
        async confirm(title, message, options) {
          prompts.push({ title, message, options });
          return approve;
        },
        notify(message, type) {
          notifications.push({ message, type });
        },
      },
    },
    prompts,
    notifications,
  };
}

function toolCall(toolName, input = {}) {
  return { type: "tool_call", toolCallId: "call-1", toolName, input };
}

test("registers the ask and ask-allow flags", () => {
  const { registeredFlags } = loadExtension();

  assert.deepEqual([...registeredFlags.keys()].sort(), ["ask", "ask-allow"]);
  assert.equal(registeredFlags.get("ask").type, "boolean");
  assert.equal(registeredFlags.get("ask").default, false);
  assert.equal(registeredFlags.get("ask-allow").type, "string");
  assert.equal(registeredFlags.get("ask-allow").default, "");
});

test("does nothing while --ask is off", async () => {
  const { handlers } = loadExtension();
  const { ctx, prompts } = fakeContext();

  const result = await handlers.get("tool_call")(
    toolCall("bash", { command: "rm -rf /tmp/x" }),
    ctx,
  );

  assert.equal(result, undefined);
  assert.equal(prompts.length, 0);
});

test("prompts with the tool name and input, and allows an approved call", async () => {
  const { handlers } = loadExtension({ ask: true });
  const { ctx, prompts } = fakeContext({ approve: true });

  const result = await handlers.get("tool_call")(
    toolCall("bash", { command: "git status" }),
    ctx,
  );

  assert.equal(result, undefined);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].title, /bash/);
  assert.match(prompts[0].message, /git status/);
});

test("blocks a denied call with a reason", async () => {
  const { handlers } = loadExtension({ ask: true });
  const { ctx, prompts } = fakeContext({ approve: false });

  const result = await handlers.get("tool_call")(
    toolCall("write", { path: "/tmp/out", content: "x" }),
    ctx,
  );

  assert.equal(prompts.length, 1);
  assert.equal(result.block, true);
  assert.match(result.reason, /write/);
});

test("skips tools named on the allow list", async () => {
  const { handlers } = loadExtension({ ask: true, "ask-allow": "read, ls" });
  const { ctx, prompts } = fakeContext();

  for (const toolName of ["read", "ls"]) {
    assert.equal(
      await handlers.get("tool_call")(
        toolCall(toolName, { path: "/tmp/a" }),
        ctx,
      ),
      undefined,
    );
  }
  assert.equal(prompts.length, 0);

  const blocked = await handlers.get("tool_call")(
    toolCall("edit", { path: "/tmp/a" }),
    fakeContext({ approve: false }).ctx,
  );
  assert.equal(blocked.block, true);
});

test("expands read-only in the allow list", () => {
  const allowed = parseAllowList("read-only,bash");
  assert.deepEqual([...allowed].sort(), ["bash", "find", "grep", "ls", "read"]);
  assert.deepEqual([...parseAllowList(undefined)], []);
});

test("blocks instead of running when the session has no UI", async () => {
  const { handlers } = loadExtension({ ask: true });
  const { ctx, prompts } = fakeContext({ hasUI: false });

  const result = await handlers.get("tool_call")(
    toolCall("bash", { command: "make clean" }),
    ctx,
  );

  assert.equal(prompts.length, 0);
  assert.equal(result.block, true);
  assert.match(result.reason, /no UI/);
});

test("serializes prompts so only one dialog is open at a time", async () => {
  const { handlers } = loadExtension({ ask: true });
  const open = [];
  let active = 0;
  let maxActive = 0;
  const ctx = {
    mode: "tui",
    hasUI: true,
    signal: undefined,
    ui: {
      async confirm(title) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        open.push(title);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return true;
      },
      notify() {},
    },
  };

  await Promise.all([
    handlers.get("tool_call")(toolCall("bash", { command: "one" }), ctx),
    handlers.get("tool_call")(toolCall("bash", { command: "two" }), ctx),
  ]);

  assert.equal(open.length, 2);
  assert.equal(maxActive, 1);
});

test("prefers the command for bash and the path for file tools", () => {
  assert.equal(
    describeToolCall(toolCall("bash", { command: "echo hi" })),
    "echo hi",
  );
  assert.equal(
    describeToolCall(toolCall("read", { path: "/etc/hosts" })),
    "/etc/hosts",
  );
  assert.equal(describeToolCall(toolCall("custom", {})), "(no arguments)");
});

test("truncates very long input previews", async () => {
  const { handlers } = loadExtension({ ask: true });
  const { ctx, prompts } = fakeContext();
  const command = "x".repeat(5000);

  await handlers.get("tool_call")(toolCall("bash", { command }), ctx);

  assert.ok(prompts[0].message.length < command.length);
  assert.match(prompts[0].message, /truncated \d+ character\(s\)/);
});

test("notifies at session start only when --ask is on", async () => {
  const off = loadExtension();
  const offContext = fakeContext();
  await off.handlers.get("session_start")({}, offContext.ctx);
  assert.equal(offContext.notifications.length, 0);

  const on = loadExtension({ ask: true, "ask-allow": "read-only" });
  const onContext = fakeContext();
  await on.handlers.get("session_start")({}, onContext.ctx);
  assert.equal(onContext.notifications.length, 1);
  assert.match(onContext.notifications[0].message, /read/);
});
