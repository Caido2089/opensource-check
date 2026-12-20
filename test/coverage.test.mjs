import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../dist/scan.js'
import { local, remote } from '../dist/files.js'
test('example includes a path from a direct dependency to a telemetry SDK', () => {
  const data = analyze(local('examples/dependency-tree').files)
  assert.equal(data.dependencies.length, 2)
  assert.equal(data.findings[0].signal, 'Transitive via demo-ui → posthog-js')
  assert.equal(data.warnings.length, 0)
})
test('unresolved optional peers do not invalidate a lock', () => {
  const json = (path, data) => ({ path, text: JSON.stringify(data) })
  const source = [
    json('package.json', { dependencies: { widget: '1' } }),
    json('package-lock.json', {
      packages: {
        '': {},
        'node_modules/widget': {
          peerDependencies: { lib: '*' },
          peerDependenciesMeta: { lib: { optional: true } },
        },
      },
    }),
  ]
  assert.deepEqual(analyze(source).warnings, [])
  source[1].text = source[1].text.replace('true', 'false')
  assert.equal(analyze(source).warnings.length, 1)
})
test('a failed GitHub blob is counted, and symlinks are never downloaded', async (t) => {
  const sha = 'a'.repeat(40)
  const tree = [
    { path: 'README.md', mode: '100644' },
    { path: 'main.js', mode: '100644' },
    { path: 'link.ts', mode: '120000' },
  ]
  t.mock.method(console, 'error', () => {})
  const network = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('commits/HEAD')) return Response.json({ sha })
    if (url.includes('trees/')) return Response.json({ tree })
    if (url.endsWith('README.md')) return new Response('Read me')
    return new Response('Missing', { status: 404 })
  })
  const result = await remote('owner/repo')
  assert.equal(network.mock.callCount(), 4)
  assert.equal(result.files.length, 1)
  assert.equal(result.skipped, 1)
})
