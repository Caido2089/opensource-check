#!/usr/bin/env node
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
      'min-confidence': { type: 'string', default: 'low' },
    },
  })
  if (v.help)
    return console.log(
      'opensource-check [DIRECTORY | github.com/OWNER/REPO] [--json | --badge | --html | --terminal] [--fail-on "Telemetry,External API"] [--strict] [--min-confidence low|medium|high]\nCategories: ' +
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
  const target = positionals[0] ?? '.'
  const match = target.match(
    /^(?:https:\/\/)?github\.com\/([\w-]+\/[\w.-]+)\/?$/i,
  )
  const { files, skipped, base } = match
    ? await remote(match[1].replace(/\.git$/, ''))
    : local(target)
  if (!files.length) throw Error('No supported files to scan')
  const report = analyze(files, base)
  const { findings, unknown, dependencies, warnings } = report
  const scanned = files.length
  const levels = ['low', 'medium', 'high']
  const threshold = levels.indexOf(v['min-confidence'])
  if (threshold < 0) throw Error('Expected low, medium or high confidence')
  const violations = findings.filter(
    (f) =>
      levels.indexOf(f.confidence) >= threshold &&
      policy.includes(f.category.toLowerCase()),
  )
  const complete = !skipped && !warnings.length
  const loc = (file: string, line: number) => plain(file) + ':' + line
  const chain = (d: (typeof dependencies)[number]) =>
    [...d.via, d.name].join(' → ')
  if (v.json)
    console.log(
      JSON.stringify(
        {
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
      title: f.signal,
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
        title: chain(d),
        detail: d.scope + ' • Version ' + d.version + ' • License ' + d.license,
        location: loc(d.file, d.line),
        link: (base || './') + encodePath(d.file) + '#L' + d.line,
        tone: 'neutral',
      })
    console.log(
      page(
        'Source report',
        'opensource-check / ' + (match ? match[1] : 'local scan'),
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
    for (const c of categories) {
      const rows = findings.filter((f) => f.category === c)
      console.log('\n' + paint(c, 36), rows.length || 'UNKNOWN')
      for (const f of rows)
        console.log(
          ' ',
          paint(f.confidence.padEnd(6), violations.includes(f) ? 31 : 33),
          f.signal,
          ' · ',
          loc(f.file, f.line),
        )
    }
    for (const w of warnings) console.log(paint('Review: ', 33) + plain(w))
  } else {
    console.log(markdown(findings, scanned, skipped))
    console.log('\nPolicy matches: ' + violations.length)
    for (const w of warnings) console.log('\nReview: ' + encodePath(w))
    if (dependencies.length) {
      console.log(
        '\n## Dependency inventory\n\n| Dependency chain | Root scope | Version | License | Evidence |\n| --- | --- | --- | --- | --- |',
      )
      for (const d of dependencies)
        console.log(
          '| ' +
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
  if (v.strict && !complete) process.exitCode = 2
  else if (violations.length) process.exitCode = 1
}
main().catch((e) => {
  console.error(plain(e.message))
  process.exitCode = 2
})
