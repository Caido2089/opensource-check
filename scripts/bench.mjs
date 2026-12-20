import { performance } from 'node:perf_hooks'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import { analyze } from '../dist/scan.js'
import { local } from '../dist/files.js'

const synthetic = !process.argv[2]
const root = synthetic
  ? mkdtempSync(join(tmpdir(), 'bench-'))
  : resolve(process.argv[2])
try {
  if (synthetic) {
    for (let i = 0; i < 500; i++)
      writeFileSync(
        join(root, 'module-' + i + '.ts'),
        'import sdk from "posthog-js"\nexport const key = process.env.OPENAI_API_KEY\n',
      )
  }
  function measure() {
    const { files, skipped } = local(root)
    const { findings, dependencies } = analyze(files)
    if (synthetic) assert.equal(findings.length, 1000)
    return {
      files: files.length,
      skipped,
      signals: findings.length,
      dependencies: dependencies.length,
    }
  }
  const stats = measure()
  const samples = Array.from({ length: 5 }, () => {
    const start = performance.now()
    const next = measure()
    const ms = performance.now() - start
    assert.deepEqual(next, stats)
    return Math.round(ms)
  }).sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      node: process.version,
      platform: process.platform,
      synthetic,
      ...stats,
      medianMs: samples[2],
      samples,
    }),
  )
} finally {
  if (synthetic) rmSync(root, { recursive: true, force: true })
}
