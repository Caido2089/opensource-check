import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../dist/scan.js'
import { graph, sbom } from '../dist/export.js'
test('import aliases, shadowing, guards and type-only imports', () => {
  const text = `import {init as start} from '@sentry/node'
 import {type Client} from 'openai'
 start()
 if(ok) start()
 function later(){ start() }
 function fake(start){ start() }
 const analytics={track(){}}
 analytics.track()`
  const { findings } = analyze([{ path: 'app.ts', text }])
  assert.deepEqual(
    findings.map((f) => f.context),
    ['import', 'module scope', 'conditional', 'deferred'],
  )
})
test('additional manifests and export formats', () => {
  const data = {
    'yarn.lock': '"foo@^1":\n  version "1.2.0"\n',
    'bun.lock': '{"packages":{"b":["b@1.2.3"],}}',
    'pnpm-lock.yaml': 'packages:\n  a@2.3.4: {}',
    'composer.json': '{"require":{"foo/bar":"1.0.0"}}',
    'pom.xml':
      '<project><dependencies><dependency><groupId>g</groupId><artifactId>p</artifactId></dependency></dependencies></project>',
  }
  const files = Object.entries(data).map(([path, text]) => ({ path, text }))
  const { dependencies: d, warnings } = analyze(files)
  assert.deepEqual(
    d.map((x) => x.name),
    ['foo', 'b', 'a', 'foo/bar', 'g:p'],
  )
  assert.equal(analyze(files, '', true).dependencies.length, 2)
  assert.equal(warnings.length, 3)
  assert.match(graph(d), /"project" -> "g:p"/)
  assert.equal(sbom('cyclonedx', d, false).components.length, 5)
  assert.equal(sbom('spdx', d, false).relationships.length, 5)
})
