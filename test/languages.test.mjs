import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../dist/scan.js'
import { wanted } from '../dist/files.js'
import { spawnSync } from 'node:child_process'
test('Go require blocks and direct statements preserve source lines', () => {
  const result = analyze([
    {
      path: 'go.mod',
      text: 'module example.com/t\nrequire github.com/getsentry/sentry-go v1.2.3\nrequire (\n github.com/example/lib v0.2.0 // indirect\n)',
    },
  ])
  assert.ok(wanted('sub/go.mod'))
  assert.equal(result.findings[0].line, 2)
  assert.equal(result.dependencies[1].scope, 'go.indirect')
})
test('Rust aliases and development scopes', () => {
  const r = analyze([
    {
      path: 'Cargo.toml',
      text: '[dependencies]\nclient = { package="async-openai", version="0.5" }\n[dev-dependencies]\nsentry="0.32"',
    },
  ])
  assert.ok(wanted('Cargo.toml'))
  assert.equal(r.dependencies[0].name, 'async-openai')
  assert.equal(r.findings.length, 2)
})
test('Python dependencies support optional extras and omit URL credentials', () => {
  const r = analyze([
    {
      path: 'pyproject.toml',
      text: '[project]\ndependencies=["openai==1.0", "custom @ https://secret.invalid/x"]\n[project.optional-dependencies]\nlogs=["sentry-sdk"]',
    },
  ])
  assert.equal(r.dependencies[0].version, '1.0')
  assert.equal(r.dependencies[2].scope, 'python.optional')
  assert.doesNotMatch(JSON.stringify(r), /secret/)
})
test('malformed TOML is reported', () =>
  assert.equal(
    analyze([{ path: 'Cargo.toml', text: '[[' }]).warnings.length,
    1,
  ))
test('policy confidence suppresses a documentation hit but keeps evidence', () => {
  const r = spawnSync(
    process.execPath,
    [
      'dist/cli.js',
      'examples/widget',
      '--json',
      '--fail-on',
      'External API',
      '--min-confidence',
      'high',
    ],
    { encoding: 'utf8' },
  )
  assert.equal(r.status, 0, r.stderr)
  const obj = JSON.parse(r.stdout)
  assert.equal(obj.policyMatches, 0)
  assert.ok(obj.findings.some((f) => f.category === 'External API'))
})
