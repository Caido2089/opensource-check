import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { analyze, scan } from '../dist/scan.js'
import { inventory } from '../dist/dependencies.js'
import { wanted, remote } from '../dist/files.js'
const js = (text) => scan([{ path: 'index.ts', text }])
const manifest = (path, data) => ({ path, text: JSON.stringify(data, null, 2) })
test('ignore comments, unrelated strings and type-only imports', () => {
  assert.deepEqual(
    js(
      '// posthog.init()\nconst s="OPENAI_API_KEY"; import type {X} from "openai"',
    ),
    [],
  )
})
test('actual access and dynamic imports are high-confidence references', () => {
  const hits = js(
    'const id=process.env["OPENAI_API_KEY"]; import("posthog-js")',
  )
  assert.equal(hits.length, 2)
  assert.ok(hits.every((x) => x.confidence === 'high'))
})
test('negative documentation is not a requirement', () => {
  assert.deepEqual(
    scan([
      {
        path: 'README.md',
        text: 'No cloud account required.\nDoes not work offline.\nNo paid plan.',
      },
    ]),
    [],
  )
})
test('manifest lines and nested package names', () => {
  const findings = scan([
    manifest('sub/package.json', {
      license: 'MIT',
      devDependencies: { '@sentry/node': '^3' },
    }),
  ])
  assert.equal(findings.find((f) => f.category === 'License').line, 2)
  assert.equal(findings.find((f) => f.category === 'Telemetry').line, 4)
})
test('nested lock resolution wins, cyclic dependencies terminate and unrelated packages are ignored', () => {
  const result = analyze([
    manifest('package.json', { dependencies: { widget: '1' } }),
    manifest('package-lock.json', {
      lockfileVersion: 3,
      packages: {
        '': {},
        'node_modules/widget': { dependencies: { openai: '2' } },
        'node_modules/widget/node_modules/openai': {
          version: '2.0.0',
          license: 'MIT',
          dependencies: { widget: '1' },
        },
        'node_modules/openai': { version: '1.0.0' },
        'node_modules/posthog-js': {},
      },
    }),
  ])
  assert.equal(result.dependencies.length, 2)
  assert.deepEqual(result.dependencies[1].via, ['widget'])
  assert.equal(result.dependencies[1].version, '2.0.0')
  assert.equal(result.dependencies[1].license, 'MIT')
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].file, 'package-lock.json')
})
test('malformed lock metadata is visible', () => {
  assert.equal(
    inventory([{ path: 'package-lock.json', text: '{' }]).warnings.length,
    1,
  )
  assert.ok(wanted('package-lock.json'))
})
test('python requirements preserve exact pinned versions', () => {
  const result = analyze([
    { path: 'requirements.txt', text: '# comment\nsentry-sdk==2.1.1' },
  ])
  assert.equal(result.dependencies[0].version, '2.1.1')
  assert.equal(result.findings[0].line, 2)
})
test('GitHub rejects unsafe identifiers and incomplete trees', async (t) => {
  await assert.rejects(remote('a/..'), /Invalid repository/)
  const replies = [{ sha: 'f'.repeat(40) }, { truncated: true }]
  t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()))
  await assert.rejects(remote('a/repo'), /Incomplete/)
})
test('policy exit code and JSON stay consistent', () => {
  const r = spawnSync(
    process.execPath,
    ['dist/cli.js', 'examples/widget', '--json', '--fail-on', 'telemetry'],
    { encoding: 'utf8' },
  )
  assert.equal(r.status, 1)
  assert.equal(JSON.parse(r.stdout).policyMatches, 1)
})
test('CLI refuses conflicting formats', () => {
  const r = spawnSync(process.execPath, ['dist/cli.js', '--html', '--badge'])
  assert.equal(r.status, 2)
})
test('HTML report escapes untrusted paths', async () => {
  const { page } = await import('../dist/view.js')
  const markup = page(
    'Title',
    'test',
    '',
    [],
    [
      {
        tag: 'a',
        tone: 'neutral',
        location: '<svg onload=alert(1)>',
        link: 'javascript:alert(1)',
        title: 'a',
        detail: 'b',
      },
    ],
  )
  assert.doesNotMatch(markup, /javascript:|<svg onload/)
})
