import { readFileSync, statSync } from 'node:fs'
import type { Dependency } from './dependencies.js'
import type { Evidence } from './scan.js'

type Data = {
  findings: Evidence[]
  dependencies: Dependency[]
  complete: boolean
  scope?: string
}
function validate(value: unknown): asserts value is Data {
  const invalid = () => {
    throw Error('Expected an opensource-check JSON report as baseline')
  }
  if (!value || typeof value !== 'object') throw Error('Invalid baseline')
  const x = value as Data
  if (
    typeof x.complete !== 'boolean' ||
    !Array.isArray(x.findings) ||
    !Array.isArray(x.dependencies)
  )
    invalid()
  for (const f of x.findings) {
    if (
      !f ||
      ![f.category, f.file, f.signal, f.confidence].every(
        (v) => typeof v === 'string',
      ) ||
      !['high', 'medium', 'low'].includes(f.confidence)
    )
      invalid()
  }
  for (const d of x.dependencies) {
    if (
      !d ||
      ![d.name, d.file, d.version, d.license, d.scope].every(
        (v) => typeof v === 'string',
      ) ||
      !Array.isArray(d.via) ||
      !d.via.every((v) => typeof v === 'string')
    )
      invalid()
  }
}
export function readBaseline(path: string): unknown {
  const meta = statSync(path)
  if (!meta.isFile() || meta.size > 32 * 1024 * 1024)
    throw Error('Expected a baseline file up to 32 MiB')
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw Error('Could not parse baseline JSON')
  }
}
const evidenceKey = (f: Evidence) =>
  JSON.stringify([f.file, f.category, f.signal, f.confidence])
const packageKey = (d: Dependency) =>
  JSON.stringify([d.file, d.scope, d.name, d.via])
const details = (d: Dependency) => JSON.stringify([d.version, d.license])
export function compare(before: unknown, current: Data) {
  validate(before)
  if ((before.scope ?? 'all') !== (current.scope ?? 'all'))
    throw Error('Scan scope differs from the baseline')
  const oldKeys = new Set(before.findings.map(evidenceKey))
  const currentKeys = new Set(current.findings.map(evidenceKey))
  const added = current.findings.filter((f) => !oldKeys.has(evidenceKey(f)))
  const missing = before.findings.filter(
    (f) => !currentKeys.has(evidenceKey(f)),
  ).length
  // Match exact versions first to avoid false upgrades when duplicate paths reorder.
  const buckets = new Map<string, Dependency[]>()
  for (const dep of before.dependencies) {
    const key = packageKey(dep)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(dep)
  }
  const unmatched: Dependency[] = []
  for (const dep of current.dependencies) {
    const entries = buckets.get(packageKey(dep))
    const idx = entries?.findIndex((old) => details(old) === details(dep)) ?? -1
    if (idx < 0) unmatched.push(dep)
    else entries!.splice(idx, 1)
  }
  const introduced: Dependency[] = [],
    changed: Dependency[] = []
  for (const dep of unmatched) {
    const previous = buckets.get(packageKey(dep))?.pop()
    if (previous) changed.push(dep)
    else introduced.push(dep)
  }
  const absent = [...buckets.values()].reduce(
    (sum, list) => sum + list.length,
    0,
  )
  return {
    added,
    missing,
    introduced,
    changed,
    absent,
    partial: !before.complete || !current.complete,
  }
}
