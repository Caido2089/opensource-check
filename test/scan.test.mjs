import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { scan, markdown, badge } from '../dist/scan.js'
import { local, wanted, remote } from '../dist/files.js'

test('matches have line numbers, unknowns stay unknown', () => {
  const { files } = local('examples/widget')
  const rows = scan(files)
  assert.equal(rows.length, 5)
  assert.equal(rows.find((r) => r.category === 'External API').line, 4)
  assert.match(markdown(rows, files.length, 0), /Cloud \| UNKNOWN/)
  assert.match(badge(rows.length), /5 signals/)
})
test('no secrets or unsafe markdown from the matched line', () => {
  const rows = scan([
    { path: 'demo [x](a).py', text: 'OPENAI_API_KEY="secret-value"' },
  ])
  const md = markdown(rows, 1, 0)
  assert.doesNotMatch(md, /secret-value|\[x\]/)
  assert.match(md, /%5Bx%5D%28a%29.py#L1/)
})
test('ignore dependencies, minified code and local credentials', () => {
  for (const p of [
    'vendor/a.ts',
    'node_modules/pkg/app.js',
    '.env',
    '.env.local',
    'dist/index.js',
    'foo.min.js',
  ])
    assert.equal(wanted(p), false)
  assert.equal(wanted('.env.example'), true)
})
test('remote links point to the scanned revision', async (t) => {
  const sha = 'a'.repeat(40)
  const replies = [
    JSON.stringify({ sha }),
    JSON.stringify({ tree: [{ path: 'LICENSE', mode: '100644' }] }),
    'MIT License',
  ]
  t.mock.method(globalThis, 'fetch', async () => new Response(replies.shift()))
  const { files, base } = await remote('example/repo')
  assert.equal(
    scan(files, base)[0].link,
    'https://github.com/example/repo/blob/' + sha + '/LICENSE#L1',
  )
})
test('JSON output is machine readable', () => {
  const json = JSON.parse(
    execFileSync(process.execPath, [
      'dist/cli.js',
      'examples/widget',
      '--json',
    ]),
  )
  assert.deepEqual(json.unknown, ['Offline', 'Cloud'])
  assert.equal(json.scanned, 3)
})
