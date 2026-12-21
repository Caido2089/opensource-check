import { parse as yaml } from 'yaml'
import { parse as jsonc, type ParseError } from 'jsonc-parser'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { createRequire } from 'node:module'
import type { Dependency } from './dependencies.js'
import type { Input } from './files.js'
const yarn = createRequire(import.meta.url)('@yarnpkg/lockfile')
export function extra(
  files: Input[],
  out: Dependency[],
  warnings: string[],
  app: boolean,
) {
  for (const { path: file, text } of files) {
    const base = file.split('/').at(-1)!
    if (
      ![
        'composer.json',
        'pom.xml',
        'pnpm-lock.yaml',
        'yarn.lock',
        'bun.lock',
      ].includes(base)
    )
      continue
    const seen = new Set<string>()
    function record(name: string, value: unknown, scope: string) {
      if (
        typeof name !== 'string' ||
        !/^[\w@.-]+(?:[/:][\w.-]+)*$/.test(name) ||
        name.length > 214
      )
        return
      const version =
        typeof value === 'string' && /^[\w.+-]{1,100}$/.test(value)
          ? value
          : 'UNKNOWN'
      const key = JSON.stringify([scope, name, version])
      if (seen.has(key)) return
      seen.add(key)
      out.push({
        name,
        version,
        scope,
        via: [],
        license: 'UNKNOWN',
        file,
        line: 1,
      })
    }
    function locator(raw: string, scope: string) {
      const m = raw
        .replace(/^\//, '')
        .match(/^((?:@[^/]+\/)?[\w.-]+)@(?:npm:)?([\w.+-]+)/)
      if (m) record(m[1], m[2], scope)
    }
    try {
      if (base === 'composer.json') {
        const data = JSON.parse(text)
        for (const field of app ? ['require'] : ['require', 'require-dev'])
          for (const [name, v] of Object.entries(data[field] ?? {}))
            if (name.includes('/')) record(name, v, 'composer.' + field)
      } else if (base === 'pom.xml') {
        if (
          /<!DOCTYPE|<!ENTITY/i.test(text) ||
          XMLValidator.validate(text) !== true
        )
          throw Error()
        const data = new XMLParser({
          processEntities: false,
          parseTagValue: false,
          removeNSPrefix: true,
        }).parse(text)
        const deps = data.project.dependencies?.dependency ?? []
        for (const d of [deps].flat())
          if (d.groupId && d.artifactId && (!app || d.scope !== 'test'))
            record(d.groupId + ':' + d.artifactId, d.version, 'maven')
      } else {
        warnings.push(
          'Flat lock inventory, paths and production scope unresolved: ' + file,
        )
        if (app) continue
        if (base === 'pnpm-lock.yaml') {
          const data = yaml(text, { maxAliasCount: 0 })
          for (const k of Object.keys(data.packages)) locator(k, 'pnpm')
        } else if (base === 'bun.lock') {
          const errors: ParseError[] = []
          const data = jsonc(text, errors, { allowTrailingComma: true })
          if (errors.length) throw Error()
          for (const a of Object.values(data.packages))
            if (Array.isArray(a) && typeof a[0] === 'string')
              locator(a[0], 'bun')
        } else {
          const data = yarn.parse(text)
          if (data.type !== 'success') throw Error()
          for (const [key, v] of Object.entries<any>(data.object))
            record(key.slice(0, key.indexOf('@', 1)), v.version, 'yarn')
        }
      }
    } catch {
      warnings.push('Unreadable manifest: ' + file)
    }
  }
}
