import test from 'node:test'
import assert from 'node:assert/strict'
import { compare } from '../dist/baseline.js'
import { analyze } from '../dist/scan.js'
import { wanted } from '../dist/files.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pkg = (deps = {}, dev = {}) => ({
  path: 'package.json',
  text: JSON.stringify({ dependencies: deps, devDependencies: dev }),
})
const report = (files) => ({ ...analyze(files), complete: true })
test('unrelated line changes do not retrigger a finding', () => {
  const scan = (prefix) =>
    report([{ path: 'index.js', text: prefix + 'import "posthog-js"' }])
  assert.equal(compare(scan(''), scan('\n\n')).added.length, 0)
})
test('scope mismatch and invalid reports fail closed', () => {
  const r = report([])
  assert.throws(() => compare({}, r))
  assert.throws(() => compare({ ...r, scope: 'application' }, r))
})
test('new dependency, version and removal have different states', () => {
  const delta = compare(
    report([pkg({ a: '1.0.0', c: '3.0.0' })]),
    report([pkg({ a: '1.2.0', b: '1.0.0' })]),
  )
  assert.deepEqual(
    delta.changed.map((d) => d.name),
    ['a'],
  )
  assert.deepEqual(
    delta.introduced.map((d) => d.name),
    ['b'],
  )
  assert.equal(delta.absent, 1)
})
test('scope drops fixtures and dev-only dependency trees', () => {
  for (const path of [
    'test/a.ts',
    'examples/fixture.ts',
    'src/a.spec.js',
    'test_core.py',
    'service_test.go',
  ])
    assert.equal(wanted(path, true), false)
  assert.ok(wanted('src/server.ts', true))
  const data = [pkg({ main: '1.0.0' }, { posthog: '1.0.0' })]
  assert.equal(analyze(data, '', true).dependencies.length, 1)
  assert.equal(analyze(data, '', true).findings.length, 0)
  assert.equal(analyze(data).findings.length, 1)
})
test('a different evidence confidence requests another review', () => {
  const before = report([{ path: 'index.ts', text: 'import "posthog-js"' }])
  const after = structuredClone(before)
  after.findings[0].confidence = 'medium'
  assert.equal(compare(before, after).added.length, 1)
})
test('duplicate versions match as a multiset', () => {
  const a = report([pkg({ a: '1.0.0' })])
  a.dependencies.push({ ...a.dependencies[0], version: '2.0.0' })
  const b = structuredClone(a)
  b.dependencies.reverse()
  assert.equal(compare(a, b).changed.length, 0)
})
test('CLI policy accepts an existing signal, catches a new one and reports partial coverage', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'source-delta-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'base.json')
  const run = (...flags) =>
    spawnSync(process.execPath, ['dist/cli.js', dir, '--json', ...flags], {
      encoding: 'utf8',
    })
  writeFileSync(join(dir, 'app.ts'), 'import "posthog-js"')
  const base = run()
  assert.equal(base.status, 0, base.stderr)
  writeFileSync(file, base.stdout)
  const args = ['--baseline', file, '--fail-on', 'Telemetry']
  assert.equal(run(...args).status, 0)
  writeFileSync(
    join(dir, 'package.json'),
    pkg({ '@sentry/node': '1.0.0' }).text,
  )
  const result = run(...args)
  assert.equal(result.status, 1, result.stderr)
  assert.equal(JSON.parse(result.stdout).delta.partial, true)
  assert.equal(run('--baseline', file, '--fail-on-new-dependency').status, 1)
  assert.equal(run(...args, '--strict').status, 2)
})
