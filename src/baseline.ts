import { readFileSync, statSync } from 'node:fs'
import type { Dependency } from './dependencies.js'
import type { Evidence } from './scan.js'

type Data = {
  findings: Evidence[]
  dependencies: Dependency[]
  complete: boolean
  scope?: string
  base?: string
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
    !Array.isArray(x.dependencies) ||
    (x.base !== undefined && typeof x.base !== 'string')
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
      ![d.version, d.license].every((s) => /^[\w.()+ -]{1,100}$/.test(s)) ||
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
  if (
    before.base &&
    current.base &&
    before.base.split('/blob/')[0].toLowerCase() !==
      current.base.split('/blob/')[0].toLowerCase()
  )
    throw Error('GitHub repositories differ from the baseline')
  const oldKeys = new Set(before.findings.map(evidenceKey))
  const currentKeys = new Set(current.findings.map(evidenceKey))
  const added = current.findings.filter((f) => !oldKeys.has(evidenceKey(f)))
  const missing = before.findings.filter(
    (f) => !currentKeys.has(evidenceKey(f)),
  ).length
  // Pair equal metadata first. Map lookups avoid rescanning long lists of duplicates.
  const pools = new Map<string, Map<string, Dependency[]>>()
  for (const d of before.dependencies) {
    const id = packageKey(d),
      fingerprint = details(d)
    if (!pools.has(id)) pools.set(id, new Map())
    const versions = pools.get(id)!
    if (!versions.has(fingerprint)) versions.set(fingerprint, [])
    versions.get(fingerprint)!.push(d)
  }
  const unmatched = current.dependencies.filter(
    (d) => !pools.get(packageKey(d))?.get(details(d))?.pop(),
  )
  const left = new Map(
    [...pools].map(([key, byDetails]) => [key, [...byDetails.values()].flat()]),
  )
  const introduced: Dependency[] = [],
    changed: Dependency[] = []
  const transitions: Transition[] = []
  for (const dep of unmatched) {
    const previous = left.get(packageKey(dep))?.pop()
    if (!previous) {
      introduced.push(dep)
      continue
    }
    changed.push(dep)
    const fields = (['version', 'license'] as const).filter(
      (k) => previous[k] !== dep[k],
    )
    const licenseReview =
      fields.includes('license') && previous.license !== 'UNKNOWN'
    transitions.push({
      dependency: dep,
      previous: { version: previous.version, license: previous.license },
      fields,
      licenseReview,
    })
  }
  const absent = [...left.values()].reduce((sum, list) => sum + list.length, 0)
  return {
    added,
    missing,
    introduced,
    changed,
    transitions,
    absent,
    partial: !before.complete || !current.complete,
  }
}
export type Transition = {
  dependency: Dependency
  previous: Pick<Dependency, 'version' | 'license'>
  fields: ('version' | 'license')[]
  licenseReview: boolean
}
