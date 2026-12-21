import { extra } from './extra.js'
import { otherManifests } from './ecosystems.js'
import ts from 'typescript'
import type { Input } from './files.js'

type Manifest = Record<string, unknown>
const object = (x: unknown): Manifest =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Manifest) : {}
const knownName = (name: string) =>
  /^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) && name.length <= 214
const fields = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'devDependencies',
] as const
export type Dependency = {
  name: string
  scope: string
  via: string[]
  version: string
  license: string
  file: string
  line: number
  metadata?: { file: string; line: number }
}
export function identify(name: string) {
  if (
    /^(?:@sentry\/|@segment\/analytics|posthog(?:-js|-node)?$|sentry-sdk$|sentry$|github\.com\/getsentry\/sentry-go$|github\.com\/posthog\/posthog-go(?:\/v\d+)?$|mixpanel(?:-browser)?$)/i.test(
      name,
    )
  )
    return 'Telemetry'
  if (
    /^(?:openai|async-openai|github\.com\/openai\/openai-go(?:\/v\d+)?|@anthropic-ai\/sdk|anthropic|@google\/genai|cohere-ai|groq-sdk)$/i.test(
      name,
    )
  )
    return 'External API'
}
function label(value: unknown) {
  return typeof value === 'string' && /^[\w.()+ -]{1,100}$/.test(value)
    ? value
    : 'UNKNOWN'
}
function entries(data: Manifest, dev: boolean) {
  const found = new Map<string, string>()
  for (const field of fields) {
    if (!dev && field === 'devDependencies') continue
    for (const name of Object.keys(object(data[field])))
      if (knownName(name) && !found.has(name)) found.set(name, field)
  }
  return found
}
// Node looks first beside the requester and then in its ancestors.
export function resolveKey(packages: Manifest, parent: string, name: string) {
  let dir = parent
  while (true) {
    const key = (dir ? dir + '/' : '') + 'node_modules/' + name
    if (Object.hasOwn(packages, key)) return key
    if (!dir) return undefined
    const index = dir.lastIndexOf('/node_modules/')
    dir = index < 0 ? '' : dir.slice(0, index)
  }
}
function lines(input: Input) {
  const tree = ts.parseJsonText(input.path, input.text)
  const map = new Map<string, number>()
  function visit(n: ts.Node, path: string) {
    if (ts.isPropertyAssignment(n) && ts.isStringLiteral(n.name)) {
      path += n.name.text
      map.set(
        path,
        tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1,
      )
      path += ':'
    }
    ts.forEachChild(n, (c) => visit(c, path))
  }
  visit(tree, '')
  return map
}
export function inventory(files: Input[], application = false) {
  const dependencies: Dependency[] = [],
    warnings: string[] = []
  const manifests = new Map<string, Manifest>()
  const parsed = new Map<string, Map<string, number>>()
  for (const file of files) {
    if (!/(^|\/)package(-lock)?\.json$/.test(file.path)) continue
    try {
      const data = JSON.parse(file.text.replace(/^\uFEFF/, ''))
      if (!data || typeof data !== 'object' || Array.isArray(data))
        throw Error()
      const index = lines(file)
      manifests.set(file.path, data)
      parsed.set(file.path, index)
    } catch {
      warnings.push('Unreadable manifest: ' + file.path)
    }
  }
  for (const [path, manifest] of manifests) {
    if (!path.endsWith('package.json')) continue
    const lock = path.replace(/package.json$/, 'package-lock.json')
    const packages = object(manifests.get(lock)?.packages)
    if (manifests.has(lock) && !Object.hasOwn(packages, ''))
      warnings.push('Expected npm lock v2/v3 packages: ' + lock)
    const queue = [...entries(manifest, !application)].map(([name, scope]) => ({
      name,
      scope,
      parent: '',
      via: [] as string[],
    }))
    if (queue.length && !manifests.has(lock))
      warnings.push('Only direct dependencies available: ' + path)
    const seen = new Set<string>()
    let missing = 0
    for (let i = 0; i < queue.length; i++) {
      const { name, scope, parent, via } = queue[i]
      const key = resolveKey(packages, parent, name)
      const owner = parent ? object(packages[parent]) : manifest
      const optional =
        Object.hasOwn(object(owner.optionalDependencies), name) ||
        object(object(owner.peerDependenciesMeta)[name]).optional === true
      if (!key && !optional && manifests.has(lock)) missing++
      if (!key && parent) continue
      if (key && seen.has(key)) continue
      if (key) seen.add(key)
      const pkg = key ? object(packages[key]) : {}
      const metadataLine = key
        ? parsed.get(lock)?.get('packages:' + key)
        : undefined
      const transitive = via.length > 0
      const file = transitive ? lock : path
      const line =
        parsed
          .get(file)
          ?.get(transitive ? 'packages:' + key : scope + ':' + name) ?? 1
      dependencies.push({
        name,
        scope,
        via,
        version: label(
          pkg.version ??
            (!parent &&
            typeof object(manifest[scope])[name] === 'string' &&
            /^\d+\.\d+\.\d+$/.test(String(object(manifest[scope])[name]))
              ? object(manifest[scope])[name]
              : undefined),
        ),
        license: label(pkg.license),
        metadata: metadataLine ? { file: lock, line: metadataLine } : undefined,
        file,
        line,
      })
      if (!key) continue
      if (pkg.link) {
        warnings.push('Workspace link not expanded: ' + name)
        continue
      }
      if (via.length >= 64) {
        warnings.push('Depth limit at ' + name)
        continue
      }
      for (const [child] of entries(pkg, false)) {
        queue.push({ name: child, scope, parent: key, via: [...via, name] })
      }
    }
    if (missing)
      warnings.push(missing + ' unresolved required references: ' + lock)
  }
  for (const { path, text } of files) {
    if (!/(^|\/)requirements\.txt$/i.test(path)) continue
    for (const [i, s] of text.split(/\r?\n/).entries()) {
      const match = s
        .trim()
        .match(
          /^([a-z0-9_.-]+)(?:\[[^\]]+\])?(?:==([\w.]+))?(?=[\s<>=!~;#]|$)/i,
        )
      if (match && !match[1].startsWith('-'))
        dependencies.push({
          name: match[1],
          scope: 'requirements',
          via: [],
          version: label(match[2]),
          license: 'UNKNOWN',
          file: path,
          line: i + 1,
        })
    }
  }
  extra(files, dependencies, warnings, application)
  otherManifests(files, dependencies, warnings)
  return {
    dependencies: application
      ? dependencies.filter((d) => d.scope !== 'cargo.dev-dependencies')
      : dependencies,
    warnings,
    manifests,
    parsed,
  }
}
