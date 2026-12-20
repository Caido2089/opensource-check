import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { compare } from '../dist/baseline.js'
import { review } from '../dist/review.js'
import { analyze } from '../dist/scan.js'
import { local } from '../dist/files.js'
import { page } from '../dist/view.js'
import vm from 'node:vm'

const current = {
  ...analyze(local('examples/dependency-tree').files),
  complete: true,
}
const old = (version = '1.0.0', license = 'MIT') => {
  const copy = structuredClone(current)
  Object.assign(copy.dependencies[0], { version, license })
  return copy
}
const check = (before, after) =>
  review([], compare(before, after), {
    categories: [],
    confidence: 'low',
    newDependency: false,
    licenseChange: true,
  })
test('metadata points to npm lock evidence while preserving the original declaration', () => {
  const d = current.dependencies[0]
  assert.equal(d.file, 'package.json')
  assert.deepEqual(d.metadata, { file: 'package-lock.json', line: 10 })
})
test('version changes alone do not trigger license rules', () => {
  assert.equal(check(old('0.9.0'), current).total, 0)
})
test('changed and missing labels trigger review, newly known labels do not', () => {
  const missing = old('1.0.0', 'UNKNOWN')
  assert.equal(check(old('1.0.0', 'ISC'), current).total, 1)
  assert.equal(check(current, missing).total, 1)
  assert.equal(check(missing, current).total, 0)
})
test('do not mix two different remote repositories', () => {
  const base = 'https://github.com/acme/one/blob/abc/'
  assert.throws(
    () =>
      compare(
        { ...current, base },
        { ...current, base: base.replace('/one/', '/two/') },
      ),
    /repositories/,
  )
  assert.equal(
    compare(
      { ...current, base },
      { ...current, base: base.replace('abc', 'def') },
    ).changed.length,
    0,
  )
})
test('reject invalid labels in external reports', () => {
  assert.throws(() => compare(old('0.8', '<script>'), current), /baseline/)
})
const cli = (...extra) =>
  spawnSync(
    process.execPath,
    [
      'dist/cli.js',
      'examples/dependency-tree',
      '--baseline',
      'examples/approved.json',
      ...extra,
    ],
    { encoding: 'utf8' },
  )
test('JSON explains all three independent policy outcomes', () => {
  const p = cli(
    '--json',
    '--fail-on',
    'Telemetry',
    '--fail-on-new-dependency',
    '--fail-on-license-change',
  )
  assert.equal(p.status, 1, p.stderr)
  const r = JSON.parse(p.stdout)
  assert.equal(r.policyMatches, 3)
  assert.deepEqual(r.policyBreakdown, {
    signals: 1,
    newDependencies: 1,
    licenseChanges: 1,
  })
  assert.deepEqual(r.delta.transitions[0].fields, ['version', 'license'])
  assert.deepEqual(r.delta.transitions[0].previous, {
    license: 'Apache-2.0',
    version: '0.9.0',
  })
})
for (const format of ['--terminal', '--html', 'markdown']) {
  test(format + ' preserves old and new metadata with evidence', () => {
    const p = cli(
      '--fail-on-license-change',
      ...(format === 'markdown' ? [] : [format]),
    )
    assert.equal(p.status, 1, p.stderr)
    assert.match(p.stdout, /0\.9\.0 → 1\.0\.0/)
    assert.match(p.stdout, /Apache-2\.0 → MIT/)
    assert.match(p.stdout, /package-lock\.json(:|#L)10/)
  })
}
test('search, status and category filters compose and reset', () => {
  const rows = [
    {
      dataset: { group: 'Dependencies', changes: '1', policy: '0' },
      textContent: 'demo-ui',
    },
    {
      dataset: { group: 'Telemetry', changes: '1', policy: '1' },
      textContent: 'posthog-js',
    },
    {
      dataset: { group: 'Cloud', changes: '0', policy: '0' },
      textContent: 'unknown',
    },
  ]
  const tabs = ['all', 'changes', 'policy'].map((mode) => ({
    dataset: { mode },
    setAttribute() {},
  }))
  const ui = {
    select: { value: '' },
    input: { value: '' },
    output: {},
    '#reset': {},
    '#empty': {},
  }
  const document = {
    querySelector: (n) => ui[n],
    querySelectorAll: (s) => (s === 'article' ? rows : tabs),
  }
  const html = page('review', 'demo', '', [], [])
  vm.runInNewContext(
    html.match(/<script>([\s\S]*?)<\/script>/)[1],
    { document },
    { timeout: 2000 },
  )
  tabs[1].onclick()
  assert.equal(ui.output.textContent, '2 / 3')
  tabs[2].onclick()
  assert.equal(ui.output.textContent, '1 / 3')
  ui.input.value = 'demo'
  ui.input.oninput()
  assert.equal(ui['#empty'].hidden, false)
  ui['#reset'].onclick()
  assert.equal(ui.output.textContent, '3 / 3')
  assert.equal(ui['#empty'].hidden, true)
})
