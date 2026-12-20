#!/usr/bin/env node
import { compare, readBaseline } from './baseline.js'
import { parseArgs } from 'node:util'
import { local, remote, encodePath } from './files.js'
import { badge, markdown, analyze, categories } from './scan.js'
import { page, plain, paint, type Row } from './view.js'

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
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
      'min-confidence': { type: 'string', default: 'low' },
    },
  })
  if (v.help)
    return console.log(
      'opensource-check [DIRECTORY | github.com/OWNER/REPO] [--json | --badge | --html | --terminal] [--fail-on "Telemetry,External API"] [--strict] [--application] [--baseline report.json] [--fail-on-new-dependency] [--min-confidence low|medium|high]\nCategories: ' +
        categories.join(', '),
    )
  if (
    positionals.length > 1 ||
    [v.json, v.badge, v.html, v.terminal].filter(Boolean).length > 1
  )
    throw Error('Use one target and one output format. See --help.')
  const policy =
    v['fail-on']?.split(',').map((s) => s.trim().toLowerCase()) ?? []
  if (policy.some((p) => !categories.some((c) => c.toLowerCase() === p)))
    throw Error('Unknown policy category. See --help.')
  if (v['fail-on-new-dependency'] && !v.baseline)
    throw Error('--fail-on-new-dependency requires --baseline')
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
  const levels = ['low', 'medium', 'high']
  const threshold = levels.indexOf(v['min-confidence'])
  if (threshold < 0) throw Error('Expected low, medium or high confidence')
  const complete = !skipped && !warnings.length
  const delta = v.baseline
    ? compare(before, { findings, dependencies, complete, scope })
    : undefined
  const fresh = new Set(delta?.added ?? [])
  const addedDeps = new Set(delta?.introduced ?? [])
  const changes = new Set(delta?.changed ?? [])
  const headline = delta
    ? 'Baseline' +
      (delta.partial ? ' (partial coverage)' : '') +
      ' • ' +
      delta.added.length +
      (delta.added.length === 1 ? ' new signal • ' : ' new signals • ') +
      delta.missing +
      ' no longer seen • ' +
      delta.introduced.length +
      (delta.introduced.length === 1
        ? ' new dependency path • '
        : ' new dependency paths • ') +
      delta.changed.length +
      (delta.changed.length === 1
        ? ' version/license change • '
        : ' version/license changes • ') +
      delta.absent +
      (delta.absent === 1 ? ' path no longer seen' : ' paths no longer seen')
    : ''
  const violations = (delta?.added ?? findings).filter(
    (f) =>
      levels.indexOf(f.confidence) >= threshold &&
      policy.includes(f.category.toLowerCase()),
  )
  const loc = (file: string, line: number) => plain(file) + ':' + line
  const chain = (d: (typeof dependencies)[number]) =>
    [...d.via, d.name].join(' → ')
  if (v.json)
    console.log(
      JSON.stringify(
        {
          scope,
          delta,
          scanned,
          skipped,
          base,
          complete,
          policyMatches: violations.length,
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
      title: (fresh.has(f) ? 'NEW · ' : '') + f.signal,
      detail: 'Evidence confidence: ' + f.confidence,
      location: loc(f.file, f.line),
      link: f.link,
      tone: violations.includes(f) ? 'warn' : 'neutral',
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
        title:
          (addedDeps.has(d) ? 'NEW · ' : changes.has(d) ? 'CHANGED · ' : '') +
          chain(d),
        detail: d.scope + ' • Version ' + d.version + ' • License ' + d.license,
        location: loc(d.file, d.line),
        link: (base || './') + encodePath(d.file) + '#L' + d.line,
        tone: 'neutral',
      })
    console.log(
      page(
        'Source report',
        'opensource-check / ' + (match ? match[1] : 'local scan'),
        (headline ? headline + '. ' : '') +
          skipped +
          ' matching files skipped. ' +
          violations.length +
          ' policy matches. Confidence refers to a reference, not a requirement. Check how the feature is used.',
        [
          ['Files', scanned],
          ['Signals', findings.length],
          ['Unknown areas', unknown.length],
          ['Dependencies', dependencies.length],
        ],
        rows,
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
      violations.length,
      'policy matches',
    )
    if (delta) {
      console.log(headline)
      for (const d of [...delta.introduced, ...delta.changed])
        console.log(
          addedDeps.has(d) ? 'NEW' : 'CHANGED',
          chain(d),
          d.version,
          loc(d.file, d.line),
        )
    }
    for (const c of categories) {
      const rows = findings.filter((f) => f.category === c)
      console.log('\n' + paint(c, 36), rows.length || 'UNKNOWN')
      for (const f of rows)
        console.log(
          ' ',
          paint(f.confidence.padEnd(6), violations.includes(f) ? 31 : 33),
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
    console.log('\nPolicy matches: ' + violations.length)
    for (const w of warnings) console.log('\nReview: ' + encodePath(w))
    if (dependencies.length) {
      console.log(
        '\n## Dependency inventory\n\n| Dependency chain | Root scope | Version | License | Evidence |\n| --- | --- | --- | --- | --- |',
      )
      for (const d of dependencies)
        console.log(
          '| ' +
            (addedDeps.has(d) ? 'NEW · ' : changes.has(d) ? 'CHANGED · ' : '') +
            chain(d) +
            ' | ' +
            d.scope +
            ' | ' +
            d.version +
            ' | ' +
            d.license +
            ' | [source](' +
            (base || './') +
            encodePath(d.file) +
            '#L' +
            d.line +
            ') |',
        )
    }
  }
  if (v.strict && (!complete || delta?.partial)) process.exitCode = 2
  else if (
    violations.length ||
    (v['fail-on-new-dependency'] && delta?.introduced.length)
  )
    process.exitCode = 1
}
main().catch((e) => {
  console.error(plain(e.message))
  process.exitCode = 2
})
