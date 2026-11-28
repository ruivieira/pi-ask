# Changelog

Version headings follow the format Pi matches against `package.json`, so an
installed package shows what changed after an update.

## [1.0.0]

- Initial release as a standalone Pi package: `--ask` prompts before every tool
  call, and `--ask-allow` skips a comma-separated list of tools, with `read-only`
  expanding to `read`, `ls`, `grep`, and `find`.
- Sessions without a UI block non-allowed calls instead of running them.
- Prompts are serialized so concurrent tool calls cannot apply an approval to the
  wrong call, and they carry `ctx.signal` so aborting the turn counts as a denial.
- Prompt previews prefer the command for `bash` and the path for file tools, and
  truncate long input.
- Repository automation: CI runs lint, format check, typecheck, and tests on Node
  22 and 24; CodeQL analyzes `security-and-quality` on pushes, pull requests, and
  weekly; Dependabot keeps npm and GitHub Actions current.
