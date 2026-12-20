# opensource-check

[![Tests](https://github.com/Caido2089/opensource-check/actions/workflows/test.yml/badge.svg)](https://github.com/Caido2089/opensource-check/actions/workflows/test.yml) · [Benchmarks](BENCHMARKS.md) · [Report a problem](https://github.com/Caido2089/opensource-check/issues/new/choose)

![Path to a telemetry dependency](docs/preview.svg)

**What would it take to run this project yourself?** Inspect a checkout or public GitHub repository for license declarations, hosting instructions, provider keys, telemetry libraries and commercial features. Every match points to a file and line. The scanner never executes target code.

| Example finding | Confidence | Evidence |
| --- | --- | --- |
| Telemetry SDK import | High | [app.js:2](examples/widget/app.js#L2) |
| Paid tier mentioned | Low | [README.md:5](examples/widget/README.md#L5) |
| demo-ui → posthog-js | Medium | [npm lock](examples/dependency-tree/package-lock.json) |

## Run locally

Use Node.js 24 and npm in the root of this checkout. Use a checkout or install the local .tgz archive. Registry publication is disabled by default.

```sh
npm ci --ignore-scripts
npm test
npm run demo
```

Tests compile the TypeScript sources. For a build alone, use `npm run build`. Open [demo.html](demo.html) locally to explore a sample report. The HTML has built-in search and filters and makes no requests when loaded.

## Scan a target

```sh
node dist/cli.js examples/widget --terminal
node dist/cli.js examples/dependency-tree --json
node dist/cli.js github.com/sindresorhus/slugify --html > report.html
node dist/cli.js . --badge > source-check.svg
node dist/cli.js . --json --strict --fail-on "Telemetry,External API" > policy.json
```

The [widget](examples/widget) and [dependency graph](examples/dependency-tree) are synthetic fixtures. Scan them without installing their packages. License names in these fixtures describe examples only.

| Mode | Output |
| --- | --- |
| Default | Markdown evidence table and dependency inventory |
| `--terminal` | Grouped summary with color on a TTY. Set NO_COLOR to disable |
| `--json` | Findings, unknown areas, dependency chains, coverage warnings and policy count |
| `--html` | Offline searchable report with links for remote sources |
| `--badge` | Standalone SVG showing the number of signals |

Use one output mode. The default target is the current directory. Markdown links for local sources resolve from the target root. Save the report there or link to a remote scan. Use `[![Source check](source-check.svg)](REPORT.md)` to display a badge.

## CI policies

`--fail-on` accepts a comma-separated list of License, Self-hosting, Offline, Cloud, External API, Telemetry and Commercial features. Any matching evidence triggers exit 1 by default. Add `--min-confidence high` to gate only high-confidence evidence or `--min-confidence medium` to include medium matches. All findings remain visible. Use this to request review. Exit 2 indicates an error, or skipped candidates and dependency warnings under `--strict`. Exit 2 takes precedence. Otherwise the command exits 0.

## Confidence and coverage

- **High** records a specific JS/TS import, supported SDK call, environment access or manifest declaration. A library may still be optional or disabled.
- **Medium** records a package reference, Compose service block, Python SDK import, license heading or similar structural clue.
- **Low** records a documentation phrase. Negation handling is heuristic and English only.
- **UNKNOWN** means no rule matched in the selected files. It cannot certify absence of tracking, offline capability, license compatibility or open-source status.

The TypeScript parser distinguishes executable references from comments and ordinary strings. The [scanner](src/scan.ts) does not follow aliases, evaluate code or inspect network traffic. It records the first instance of each distinct signal per file. Reports omit raw lines. Check paths, package names and metadata before sharing.

### Dependencies

The [inventory](src/dependencies.ts) reads npm runtime, optional, peer and development declarations. Alongside a package-lock v2/v3 it walks reachable packages, resolves nested installations before hoisted ones and records the first path to each installation. The reported scope belongs to that path's direct dependency. Version and license fields come from lock metadata. Unresolved required references and unexpanded workspace links produce warnings. Traversal stops at 64 parent hops.

Without a matching lock the npm inventory is direct only. Python requirements support simple direct entries and exact version pins. The scanner also reads direct entries from pyproject.toml (PEP 621 and Poetry), Cargo.toml (standard, build and dev tables) and go.mod require directives. Indirect Go entries are labeled. These parsers do not resolve non-npm graphs, workspaces, conditionals, replacement rules or version ranges. TOML evidence lines are approximate when the same name occurs more than once. No registry lookups are made. Coverage refers to the supported file set, even when JSON reports `complete: true`.

### Data access

Local scans read up to 500 matching files without network access. Remote scans read up to 40 candidates using public requests to api.github.com and raw.githubusercontent.com. They resolve HEAD once and link to that commit. A truncated GitHub tree stops the scan. Use a local checkout for large or private repositories.

Root manifests and documentation take priority. File size limits are 256 KiB and 4 MiB for npm locks. Symlinks, common build folders and local .env files are excluded, except .env.example. See [selection rules](src/files.ts). Skipped counts apply to matching candidates beyond limits or unavailable blobs.

## Install from a local archive

Run `npm pack` after installing the development dependencies. In another project run `npm install --save-dev ./path/to/opensource-check-0.3.0.tgz` and use `npx --no-install opensource-check --help`. The archive contains the compiled CLI. No global installation is needed.

## Contributing

Run `npm test` before submitting a change. Include a small regression fixture, the expected CLI status and any report changes. The workflow in [.github/workflows/test.yml](.github/workflows/test.yml) runs on Windows and Linux with read-only repository permissions. Keep credentials, private paths and real customer data out of examples and issue reports.

Version 0.3.0. Released under the [MIT License](LICENSE).
