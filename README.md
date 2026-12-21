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

Use Node.js 22.14+ or 24 and npm. Run these commands at the root of the checkout. The package is not published to the npm registry.

```sh
npm ci --ignore-scripts
npm test
npm run demo
```

Tests compile the TypeScript sources. For a build alone, use `npm run build`. Open [demo.html](demo.html) locally to explore a sample report. The HTML has built-in search and filters and makes no requests when loaded.

## Try a dependency review

Run `npm run demo:review` to compare a [saved example](examples/approved.json) with the [current lockfile](examples/dependency-tree/package-lock.json#L10). The synthetic package `demo-ui` moves from 0.9.0 to 1.0.0, its license label changes from Apache-2.0 to MIT, and a telemetry library enters the graph through it. The CLI shows both values and the package path. For npm dependencies, the report points to the lock entry when available. The declaration location remains in JSON.

```sh
node dist/cli.js examples/dependency-tree --baseline examples/approved.json --fail-on-license-change --fail-on Telemetry --html > review.html
```

This example deliberately exits 1 after writing the report. Open the file locally. **Changes** shows new evidence and new or changed dependency paths. **Policy matches** narrows the list to entries that triggered your rules. Combine either view with category and keyword filters.

## Review a change without re-flagging known dependencies

Save a JSON report from a trusted checkout. After changing files, run the second command from the same directory. Keep the approved baseline under review and use matching scan scopes.

```sh
node dist/cli.js . --application --json > approved.json
node dist/cli.js . --application --baseline approved.json --fail-on Telemetry --min-confidence medium --fail-on-new-dependency --terminal
```

| Change | Result |
| --- | --- |
| The same import moved down five lines | Existing evidence |
| A telemetry SDK appears in another file | New evidence, evaluated by the category rule |
| A new package or a new dependency path appears | Exit 1 with `--fail-on-new-dependency` |
| The version or license changed on a known path | Reported as CHANGED, independent of the new-path rule |
| An item disappears from a partial report | Counted as no longer seen. Removal is unconfirmed |

`--baseline` compares the file, category, signal and confidence of each finding. A dependency path includes the manifest, scope, parent chain and package name. A renamed file can therefore trigger review. The JSON `delta` contains new findings and dependencies, changed dependencies and missing counts. Incomplete scans are marked partial. Add `--strict` to fail on partial coverage on either side. Use JSON from this CLI, up to 32 MiB. The CLI rejects mismatched repositories when both reports use GitHub URLs. When comparing local directories, verify that both scans describe the same project.

`--application` omits common test, sample, benchmark and fixture paths, npm dev roots and Cargo development dependencies. It keeps documentation and optional packages. It approximates the application scope and does not model deployment. A dependency still reachable from a runtime root remains in scope.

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

### License and dependency rules

`--fail-on-license-change` requires `--baseline`. It flags a different or missing license label on an already known dependency path. A newly documented label, a version-only update, or a new dependency alone does not trigger this rule. Use `--fail-on-new-dependency` for newly observed paths. A missing label may reflect incomplete data. Compare the underlying files before drawing conclusions.

JSON preserves `delta.changed` and adds `delta.transitions` with the current dependency, previous metadata, changed fields and a license review flag. `policyMatches` totals matched signals, new dependency paths and license reviews. See `policyBreakdown` for separate counts. One package can trigger more than one rule.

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

Root manifests and documentation take priority. File size limits are 256 KiB and 4 MiB for supported JavaScript locks. Symlinks, common build folders and local .env files are excluded, except .env.example. See [selection rules](src/files.ts). Skipped counts apply to matching candidates beyond limits or unavailable blobs.

## Review a project in minutes

```sh
node dist/cli.js examples/widget --summary
node dist/cli.js examples/dependency-tree --graph > dependencies.dot
node dist/cli.js . --sbom cyclonedx > inventory.cdx.json
node dist/cli.js . --sbom spdx > inventory.spdx.json
```

Look at the context in JSON, HTML or Markdown. An import can exist without a call. Supported ES imports bind to their local names, including aliases. Calls inside functions are labeled deferred. Module scope and conditional labels are syntactic hints. No control flow, call graph or actual startup is inferred. Dynamic wrappers, globals and CommonJS calls may be missed. Regenerate baselines after upgrading rules.

Graphviz DOT groups names across versions and shows recorded paths. Flat entries attach to the project for display. The CycloneDX 1.5 and SPDX 2.3 exports are static inventories. Check stderr for gaps. License strings are reported labels. SPDX uses NOASSERTION for unverified license expressions.

Composer and Maven read simple direct declarations. Yarn Classic, pnpm modern package keys and Bun text locks provide separate flat inventories. These can overlap with npm declarations. They flag incomplete coverage and are omitted in application mode. Extra manifest references point to file start.

### Optional Node observation

From the checkout run `node scripts/observe.mjs trusted-local-image /app/index.js` with Docker. Use only a trusted local Linux image containing Node 22 or later. This executes the entry with a Node probe, no host mounts, disabled external networking, a read-only container root and a 15 second limit. The script prints hostnames from fetch and TCP attempts, including aborted requests. No connection success is implied. Child processes, native clients and other transports can be missed. App output can imitate events. Review hostnames before sharing. Exit 2 indicates an incomplete run. Static scans never invoke Docker.

[Static checks on 34 pinned source samples](VALIDATION.md) · [Composite action](action.yml)

After checkout, use the action on a trusted runner. Pin a reviewed commit in production. Strict mode fails on incomplete scans.

```yaml
- uses: Caido2089/opensource-check@main
  with:
    target: .
```

## Install from a local archive

Download the CLI artifact from a successful GitHub Actions run and extract the ZIP, or run `npm pack` after installing the development dependencies. In another project run `npm install --save-dev ./path/to/opensource-check-0.6.0.tgz` and use `npx --no-install opensource-check --help`. The archive contains the compiled CLI. No global installation is needed.

## Contributing

Run `npm test` before submitting a change. Include a small regression fixture, the expected CLI status and any report changes. The workflow in [.github/workflows/test.yml](.github/workflows/test.yml) runs on Windows, macOS and Linux with read-only repository permissions. Keep credentials, private paths and real customer data out of examples and issue reports.

Version 0.6.0.

## License

Copyright (c) 2026 Caido2089

The project's own code is available under the [PolyForm Noncommercial License 1.0.0](LICENSE).
You may use, modify and distribute it for noncommercial purposes under those terms.
Commercial use outside the license requires separate permission from the rights holder.
Third-party components retain their own licenses.

Copies previously distributed under the [MIT License](https://github.com/Caido2089/opensource-check/blob/5874ff03d5b82d24725926327a0c65f574d1fbfc/LICENSE) retain those terms.
