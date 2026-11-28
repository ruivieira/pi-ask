# pi-ask

[![CI](https://github.com/ruivieira/pi-ask/actions/workflows/ci.yml/badge.svg)](https://github.com/ruivieira/pi-ask/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ruivieira/pi-ask/actions/workflows/codeql.yml/badge.svg)](https://github.com/ruivieira/pi-ask/security/code-scanning)
[![Version](https://img.shields.io/github/v/tag/ruivieira/pi-ask?label=version)](https://github.com/ruivieira/pi-ask/tags)
[![License](https://img.shields.io/github/license/ruivieira/pi-ask)](https://github.com/ruivieira/pi-ask/blob/main/LICENSE)

An opt-in approval gate in front of every [Pi](https://pi.dev) tool call.

Pi's core has no built-in "ask before running tools" switch: the harness
executes tools and leaves approval to extensions. This extension registers that
switch itself, as the `--ask` flag, and adds `--ask-allow` for the tools that
should keep running without a prompt.

## Install

As a Pi package, straight from this repository:

```sh
pi install git:github.com/ruivieira/pi-ask        # latest main
pi install git:github.com/ruivieira/pi-ask@v1.0.0 # pinned tag
```

Try it without touching your settings:

```sh
pi -e git:github.com/ruivieira/pi-ask --ask
```

From a local checkout, either load the directory for one session or link the
extension file into Pi's auto-discovered extension directory:

```sh
pi -e ./pi-ask --ask
ln -s "$PWD/pi-ask/extensions/ask.ts" ~/.pi/agent/extensions/ask.ts
```

Confirm the flag is registered:

```sh
pi --help | grep -- --ask
```

Remove it again with `pi remove git:github.com/ruivieira/pi-ask`.

## Flags

| Flag                 | Type    | Default | Meaning                                                                                                                                 |
| -------------------- | ------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `--ask`              | boolean | off     | Prompt before each tool call.                                                                                                           |
| `--ask-allow <list>` | string  | empty   | Comma- or whitespace-separated tool names that run without asking. The keyword `read-only` expands to `read`, `ls`, `grep`, and `find`. |

```sh
pi --ask                                # ask before every tool call
pi --ask --ask-allow read-only          # ask before anything that changes state
pi --ask --ask-allow 'read,bash'        # ask before the remaining tools only
```

A denied prompt blocks that call with `Blocked by the user before running
<tool>`; the call is not retried, and the model sees the block as the tool
result.

## Behavior in each mode

| Mode                | Behavior                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| Interactive (TUI)   | One confirmation dialog per call, showing the tool name and its input.                            |
| RPC                 | Same prompt, delivered over the RPC extension UI protocol.                                        |
| Print (`-p`) / JSON | No UI exists, so every non-allowed call is **blocked** with a reason instead of silently running. |

Blocking rather than allowing in non-interactive modes is deliberate: a silent
allow would defeat the flag's purpose, so `--ask` fails closed when nothing can
answer the prompt.

## Concurrency and cancellation

Sibling tool calls in one assistant message execute concurrently, but a dialog
is a single shared surface. Prompts are chained, so only one is open at a time
and an approval cannot be applied to the wrong call.

The dialog carries `ctx.signal`, so aborting the turn dismisses a pending prompt,
which counts as a denial.

`codemode` scripts that call other tools still pass through this gate, because
nested calls emit `tool_call` events too. Approving `codemode` therefore approves
only the script's own call; each tool it reaches asks separately unless allowed.

## Prompt preview

The dialog previews the call's input, preferring the command for `bash` and the
path for file tools, and truncates long inputs so the question stays legible
instead of pushing the decision off screen.

## Releases

The version badge tracks the newest `v*` tag. Tagging is what publishes a
pinnable version, so a release is a tag on `main`:

```sh
git tag -a v1.0.0 -m "pi-ask 1.0.0"
git push origin v1.0.0
```

Keep `package.json`'s `version` and the [CHANGELOG](CHANGELOG.md) heading in step
with the tag; Pi reads both after a package update.

## Development

Requires Node.js 22.19 or newer with npm.

```sh
npm install          # dev dependencies, plus the Pi peer the tests borrow jiti from
npm run check        # lint, format check, typecheck, and tests in one pass
```

The individual steps:

| Command                | What it does                                                 |
| ---------------------- | ------------------------------------------------------------ |
| `npm test`             | `node --test`, no Pi session needed                          |
| `npm run lint`         | ESLint, flat config with typescript-eslint's recommended set |
| `npm run format:check` | Prettier check; `npm run format` rewrites files              |
| `npm run typecheck`    | `tsc --noEmit`                                               |

The tests load `extensions/ask.ts` through Pi's own jiti loader with a fake
`ExtensionAPI` and `ExtensionContext`. They cover flag registration, the allow
list, approval and denial, the no-UI block, preview truncation, and prompt
serialization. The Pi package is looked up in the repository's `node_modules`
first, then a global npm root or a Pi install. Point `PI_TEST_PACKAGE_ROOT` at
`@earendil-works/pi-coding-agent` to override that lookup.

### Automation

- `.github/workflows/ci.yml` runs lint, format check, typecheck, and tests on
  Node 22 and 24 for every push to `main` and every pull request.
- `.github/workflows/codeql.yml` runs CodeQL `security-and-quality` analysis on
  every push to `main`, every pull request, and weekly.
- `.github/dependabot.yml` keeps npm dependencies and GitHub Actions current,
  grouping the lint/format toolchain and grouping minor/patch bumps so majors
  stay reviewable on their own.

## Package layout

```text
pi-ask/
├── .github/
│   ├── workflows/ci.yml      # lint, format, typecheck, tests
│   ├── workflows/codeql.yml  # CodeQL analysis
│   └── dependabot.yml        # npm and Actions updates
├── extensions/ask.ts         # the extension, declared in package.json under `pi`
├── test/ask.test.mjs         # node:test suite
├── eslint.config.js          # flat ESLint config
├── .prettierrc.json          # formatting rules
├── package.json              # Pi package manifest
└── tsconfig.json             # typecheck only, no build step
```

## License

Apache-2.0. See [LICENSE](LICENSE).
