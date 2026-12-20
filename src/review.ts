import type { Dependency } from './dependencies.js'
import type { Transition, compare } from './baseline.js'
import type { Evidence } from './scan.js'

export function fieldText(
  change: Transition | undefined,
  d: Dependency,
  key: 'version' | 'license',
) {
  return change?.fields.includes(key)
    ? change.previous[key] + ' → ' + d[key]
    : d[key]
}
export function advice(change: Transition | undefined) {
  if (!change) return ''
  if (change.licenseReview)
    return change.dependency.license === 'UNKNOWN'
      ? 'The previous license label is missing. Check the package metadata.'
      : 'The license label changed. Review the package terms before merging.'
  if (change.fields.includes('license'))
    return 'A previously unknown license label is now available.'
  if (
    change.dependency.version === 'UNKNOWN' ||
    change.previous.version === 'UNKNOWN'
  )
    return 'Version evidence changed. Check the lockfile before inferring an upgrade.'
  return 'Review the release notes and run the affected tests.'
}

export function review(
  findings: Evidence[],
  delta: ReturnType<typeof compare> | undefined,
  config: {
    categories: string[]
    confidence: string
    newDependency: boolean
    licenseChange: boolean
  },
) {
  const levels = ['low', 'medium', 'high']
  const threshold = levels.indexOf(config.confidence)
  if (threshold < 0) throw Error('Expected low, medium or high confidence')
  const signals = new Set(
    (delta?.added ?? findings).filter(
      (f) =>
        levels.indexOf(f.confidence) >= threshold &&
        config.categories.includes(f.category.toLowerCase()),
    ),
  )
  const changes = new Map(delta?.transitions.map((t) => [t.dependency, t]))
  const introduced = new Set(delta?.introduced)
  const licenseMatches = config.licenseChange
    ? [...changes.values()]
        .filter((t) => t.licenseReview)
        .map((t) => t.dependency)
    : []
  const newMatches = config.newDependency ? [...introduced] : []
  const blocked = new Set([...licenseMatches, ...newMatches])
  const total = signals.size + blocked.size
  const breakdown = {
    signals: signals.size,
    newDependencies: newMatches.length,
    licenseChanges: licenseMatches.length,
  }
  return { signals, changes, introduced, blocked, total, breakdown }
}
