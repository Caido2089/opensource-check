import { parse } from 'smol-toml'
import type { Dependency } from './dependencies.js'
import type { Input } from './files.js'

type Data = Record<string, unknown>
const table = (v: unknown): Data =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Data) : {}
export function otherManifests(
  files: Input[],
  out: Dependency[],
  warnings: string[],
) {
  for (const { path: file, text } of files) {
    if (!/(^|\/)(go\.mod|Cargo\.toml|pyproject\.toml)$/.test(file)) continue
    const lines = text.split(/\r?\n/)
    function push(
      name: string,
      scope: string,
      release: unknown,
      token = name,
      line?: number,
    ) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,255}$/.test(name)) return
      const version =
        typeof release === 'string' && /^[v\d][\w.+-]{0,70}$/.test(release)
          ? release
          : 'UNKNOWN'
      const idx = lines.findIndex(
        (s) => !s.trim().startsWith('#') && s.includes(token),
      )
      out.push({
        name,
        scope,
        version,
        license: 'UNKNOWN',
        via: [],
        file,
        line: line ?? Math.max(1, idx + 1),
      })
    }
    if (file.endsWith('go.mod')) {
      let block = false
      for (const [i, s] of lines.entries()) {
        const row = s.split('//')[0].trim()
        if (/^require\s*\($/.test(row)) {
          block = true
          continue
        }
        if (row === ')') {
          block = false
          continue
        }
        const m = (block ? row : row.replace(/^require\s+/, '')).match(
          /^([\w./-]+)\s+(v[\w.+-]+)$/,
        )
        if (
          m &&
          (block || row.startsWith('require ') || row.startsWith('require\t'))
        )
          push(
            m[1],
            /\/\/\s*indirect\b/.test(s) ? 'go.indirect' : 'go.require',
            m[2],
            m[1],
            i + 1,
          )
      }
      continue
    }
    try {
      const data = table(parse(text))
      if (file.endsWith('Cargo.toml')) {
        for (const field of [
          'dependencies',
          'build-dependencies',
          'dev-dependencies',
        ]) {
          for (const [alias, spec] of Object.entries(table(data[field]))) {
            const cfg = table(spec)
            const name = typeof cfg.package === 'string' ? cfg.package : alias
            push(
              name,
              'cargo.' + field,
              typeof spec === 'string' ? spec : cfg.version,
              alias,
            )
          }
        }
      } else {
        const project = table(data.project)
        function pep(list: unknown, scope: string) {
          if (!Array.isArray(list)) return
          for (const spec of list) {
            if (typeof spec !== 'string') continue
            const m = spec.match(
              /^\s*([a-z0-9][a-z0-9_.-]*)(?:\[[^\]]+\])?\s*(?:==\s*([\w.+-]+))?/i,
            )
            if (m) push(m[1], scope, m[2], spec)
          }
        }
        pep(project.dependencies, 'python.dependencies')
        for (const list of Object.values(
          table(project['optional-dependencies']),
        ))
          pep(list, 'python.optional')
        for (const [name, value] of Object.entries(
          table(table(table(data.tool).poetry).dependencies),
        )) {
          if (name !== 'python')
            push(
              name,
              'poetry.dependencies',
              typeof value === 'string' ? value : table(value).version,
            )
        }
      }
    } catch {
      warnings.push('Unreadable manifest: ' + file)
    }
  }
}
