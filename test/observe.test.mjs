import { test } from 'node:test'
import assert from 'node:assert/strict'
import { observe, probe } from '../scripts/observe.mjs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
test('probe emits hostname without URL credentials or application logs', () => {
  assert.throws(() => observe('--invalid', '/run.js'))
  const run = spawnSync(
    process.execPath,
    ['-e', probe, resolve('test/fixture.mjs')],
    { encoding: 'utf8' },
  )
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.trim(), 'OSC_HOST example.invalid')
})
