#!/usr/bin/env node
import { graph, sbom, summary } from './export.js'
import { review, advice, fieldText } from './review.js'
import type { Dependency } from './dependencies.js'
import { compare, readBaseline } from './baseline.js'
import { parseArgs } from 'node:util'
import { local, remote, encodePath } from './files.js'
import { badge, markdown, analyze, categories } from './scan.js'
import { page, plain, paint, type Row } from './view.js'

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sbom: { type: 'string' },
      graph: { type: 'boolean' },
      summary: { type: 'boolean' },
      json: { type: 'boolean' },
      badge: { type: 'boolean' },
      html: { type: 'boolean' },
      terminal: { type: 'boolean' },
      help: { type: 'boolean' },
      'fail-on': { type: 'string' },
      strict: { type: 'boolean' },
      baseline: { type: 'string' },
      application: { type: 'boolean' },
      'fail-on-new-dependency': { type: 'boolean' },
      'fail-on-license-change': { type: 'boolean' },
      'min-confidence': { type: 'string', default: 'low' },
    },
  })
  if (v.help)
    return console.log(
      'opensource-check [DIRECTORY | github.com/OWNER/REPO] [--json | --badge | --html | --terminal | --graph | --summary | --sbom cyclonedx|spdx] [--fail-on "Telemetry,External API"] [--strict] [--application] [--baseline report.json] [--fail-on-new-dependency] [--fail-on-license-change] [--min-confidence low|medium|high]\nCategories: ' +
        categories.join(', '),
    )
  if (
    positionals.length > 1 ||
    [
      v.json,
      v.badge,
      v.html,
      v.terminal,
      v.graph,
      v.summary,
      v.sbom !== undefined,
    ].filter(Boolean).length > 1
  )
    throw Error('Use one target and one output format. See --help.')
  const policy =
    v['fail-on']?.split(',').map((s) => s.trim().toLowerCase()) ?? []
  if (policy.some((p) => !categories.some((c) => c.toLowerCase() === p)))
    throw Error('Unknown policy category. See --help.')
  if (v['fail-on-new-dependency'] && !v.baseline)
    throw Error('--fail-on-new-dependency requires --baseline')
  if (v['fail-on-license-change'] && !v.baseline)
    throw Error('--fail-on-license-change requires --baseline')
  if (v.baseline !== undefined && !v.baseline)
    throw Error('Expected a baseline path')
  const before = v.baseline ? readBaseline(v.baseline) : undefined
  const scope = v.application ? 'application' : 'all'
  const target = positionals[0] ?? '.'
  const match = target.match(
    /^(?:https:\/\/)?github\.com\/([\w-]+\/[\w.-]+)\/?$/i,
  )
  const { files, skipped, base } = match
    ? await remote(match[1].replace(/\.git$/, ''), v.application)
    : local(target, v.application)
  if (!files.length) throw Error('No supported files to scan')
  const report = analyze(files, base, v.application)
  const { findings, unknown, dependencies, warnings } = report
  const scanned = files.length
  const complete = !skipped && !warnings.length
  const delta = v.baseline
    ? compare(before, { findings, dependencies, complete, scope, base })
    : undefined
  const fresh = new Set(delta?.added ?? [])
  const {
    signals: violations,
    changes,
    introduced: addedDeps,
    blocked,
    total,
    breakdown,
  } = review(findings, delta, {
    categories: policy,
    confidence: v['min-confidence'],
    newDependency: !!v['fail-on-new-dependency'],
    licenseChange: !!v['fail-on-license-change'],
  })
  const reference = (d: Dependency) => d.metadata ?? d
  const dependencyText = (d: Dependency) =>
    'Version ' +
    fieldText(changes.get(d), d, 'version') +
    ' • License ' +
    fieldText(changes.get(d), d, 'license')
  const headline = delta
    ? 'Baseline' +
      (delta.partial ? ' (partial coverage)' : '') +
      ' • New signals ' +
      delta.added.length +
      ' • New paths ' +
      delta.introduced.length +
      ' • Metadata changes ' +
      delta.changed.length +
      ' • No longer seen ' +
      delta.missing +
      ' signals, ' +
      delta.absent +
      ' paths'
    : ''
  const loc = (file: string, line: number) => plain(file) + ':' + line
  const chain = (d: (typeof dependencies)[number]) =>
    [...d.via, d.name].join(' → ')
  if (v.sbom !== undefined || v.graph) {
    for (const w of warnings) console.error(plain(w))
    if (skipped) console.error(skipped + ' files skipped')
    console.log(
      v.graph
        ? graph(dependencies)
        : JSON.stringify(sbom(v.sbom!, dependencies, complete), null, 2),
    )
  } else if (v.summary) {
    console.log(
      summary(findings) +
        '\n' +
        (complete ? '' : 'Partial coverage. ') +
        total +
        ' policy matches. Runtime requirements unverified.',
    )
    for (const w of warnings) console.log(plain(w))
  } else if (v.json)
    console.log(
      JSON.stringify(
        {
          scope,
          delta,
          scanned,
          skipped,
          base,
          complete,
          policyMatches: total,
          policyBreakdown: breakdown,
          minConfidence: v['min-confidence'],
          ...report,
        },
        null,
        2,
      ),
    )
  else if (v.badge) console.log(badge(findings.length))
  else if (v.html) {
    const rows: Row[] = findings.map((f) => ({
      tag: f.category,
      changed: fresh.has(f),
      blocked: violations.has(f),
      title: (fresh.has(f) ? 'NEW · ' : '') + f.signal,
      detail: f.context + ' · Evidence confidence: ' + f.confidence,
      location: loc(f.file, f.line),
      link: f.link,
      tone: violations.has(f) ? 'warn' : 'neutral',
    }))
    for (const w of warnings)
      rows.unshift({
        tag: 'Review',
        title: plain(w),
        detail: 'Dependency coverage may be incomplete.',
        location: '',
        tone: 'warn',
      })
    for (const c of unknown)
      rows.push({
        tag: c,
        title: 'UNKNOWN',
        detail: 'No matching evidence in scanned files.',
        location: '',
        tone: 'neutral',
      })
    for (const d of dependencies)
      rows.push({
        tag: 'Dependencies',
        changed: addedDeps.has(d) || changes.has(d),
        blocked: blocked.has(d),
        title:
          (addedDeps.has(d) ? 'NEW · ' : changes.has(d) ? 'CHANGED · ' : '') +
          chain(d),
        detail: [d.scope, dependencyText(d), advice(changes.get(d))]
          .filter(Boolean)
          .join(' • '),
        location: loc(reference(d).file, reference(d).line),
        link:
          (base || './') +
          encodePath(reference(d).file) +
          '#L' +
          reference(d).line,
        tone: blocked.has(d)
          ? 'warn'
          : changes.has(d) || addedDeps.has(d)
            ? 'good'
            : 'neutral',
      })
    console.log(
      page(
        delta ? 'Dependency review' : 'Source report',
        'opensource-check / ' + (match ? match[1] : 'local scan'),
        (headline ? headline + '. ' : '') +
          skipped +
          ' matching files skipped. ' +
          total +
          (total === 1 ? ' policy match.' : ' policy matches.') +
          ' Review references before drawing conclusions about runtime behavior.',
        [
          ['Files', scanned],
          ['Signals', findings.length],
          ['Unknown areas', unknown.length],
          ['Dependencies', dependencies.length],
        ],
        rows.sort(
          (a, b) =>
            Number(!!b.blocked) - Number(!!a.blocked) ||
            Number(!!b.changed) - Number(!!a.changed),
        ),
      ),
    )
  } else if (v.terminal) {
    console.log(
      paint('SOURCE REPORT', 36),
      scanned,
      'files •',
      skipped,
      'skipped •',
      dependencies.length,
      'dependencies •',
      total,
      total === 1 ? 'policy match' : 'policy matches',
    )
    if (delta) {
      console.log(headline)
      for (const d of [...delta.introduced, ...delta.changed])
        console.log(
          addedDeps.has(d) ? 'NEW' : 'CHANGED',
          chain(d),
          dependencyText(d),
          loc(reference(d).file, reference(d).line),
          advice(changes.get(d)),
          blocked.has(d) ? ' [POLICY]' : '',
        )
    }
    for (const c of categories) {
      const rows = findings.filter((f) => f.category === c)
      console.log('\n' + paint(c, 36), rows.length || 'UNKNOWN')
      for (const f of rows)
        console.log(
          ' ',
          paint(f.confidence.padEnd(6), violations.has(f) ? 31 : 33),
          (fresh.has(f) ? 'NEW · ' : '') + f.signal,
          ' · ',
          loc(f.file, f.line),
        )
    }
    for (const w of warnings) console.log(paint('Review: ', 33) + plain(w))
  } else {
    console.log(
      markdown(
        findings.map((f) =>
          fresh.has(f) ? { ...f, signal: 'NEW · ' + f.signal } : f,
        ),
        scanned,
        skipped,
      ),
    )
    if (delta) console.log('\n' + headline)
    console.log('\nPolicy matches: ' + total)
    for (const w of warnings) console.log('\nReview: ' + encodePath(w))
    if (dependencies.length) {
      console.log(
        '\n## Dependency inventory\n\n| Dependency chain | Root scope | Version | License | Evidence |\n| --- | --- | --- | --- | --- |',
      )
      for (const d of dependencies)
        console.log(
          '| ' +
            (addedDeps.has(d) ? 'NEW · ' : changes.has(d) ? 'CHANGED · ' : '') +
            (blocked.has(d) ? '**POLICY** · ' : '') +
            chain(d) +
            ' | ' +
            d.scope +
            ' | ' +
            fieldText(changes.get(d), d, 'version') +
            ' | ' +
            fieldText(changes.get(d), d, 'license') +
            ' | [source](' +
            (base || './') +
            encodePath(reference(d).file) +
            '#L' +
            reference(d).line +
            ') |',
        )
    }
  }
  if (v.strict && (!complete || delta?.partial)) process.exitCode = 2
  else if (total) process.exitCode = 1
}
main().catch((e) => {
  console.error(plain(e.message))
  process.exitCode = 2
})
