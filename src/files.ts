import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const maxBytes = 256 * 1024
const maxFile = (path: string) =>
  /(package-lock.json|yarn.lock|pnpm-lock.yaml|bun.lock)$/.test(path)
    ? 4 * 1024 * 1024
    : maxBytes
const ignored =
  /^(?:\.git|node_modules|dist|build|coverage|vendor|\.next|\.venv|target|__pycache__)$/i
export function wanted(path: string, application = false) {
  if (
    application &&
    (/(^|\/)(?:examples?|demos?|tests?|__tests__|fixtures?|__fixtures__|samples?|benchmarks?)(\/|$)/i.test(
      path,
    ) ||
      /\.(?:test|spec)\.[cm]?[jt]sx?$|(^|\/)test_.*\.py$|_test\.(py|go)$/i.test(
        path,
      ))
  )
    return false
  const parts = path.split('/')
  const name = parts.pop()!
  if (
    parts.some((p) => ignored.test(p)) ||
    (name.startsWith('.env') && name !== '.env.example')
  )
    return false
  return /^(readme|license|licence|copying)(\..*)?$|^(package(?:-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|pom\.xml|composer\.json|pyproject\.toml|cargo\.toml|go\.mod|requirements\.txt|dockerfile|\.env\.example|(?:docker-)?compose[\w.-]*\.ya?ml)$|(?<!\.min)\.(?:[cm]?[jt]sx?|py|go|rs|md)$/i.test(
    name,
  )
}
const priority = (p: string) =>
  /^(readme|license|licence|copying|package(?:-lock)?\.json|docker|compose|\.env\.example|yarn|pnpm|bun\.lock|pom\.xml|composer|pyproject|cargo\.toml|go\.mod|requirements)/i.test(
    p,
  )
    ? 0
    : 1
function select(paths: string[], limit: number) {
  return paths
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
    .slice(0, limit)
}
export type Input = { path: string; text: string }
export function local(root: string, application = false) {
  const paths: string[] = []
  function walk(dir: string) {
    for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? dir + '/' + item.name : item.name
      if (item.isDirectory() && !ignored.test(item.name)) walk(path)
      if (item.isFile() && wanted(path, application)) paths.push(path)
    }
  }
  walk('')
  const files: Input[] = []
  for (const path of select(paths, 500)) {
    const full = join(root, path)
    if (statSync(full).size <= maxFile(path))
      files.push({ path, text: readFileSync(full, 'utf8') })
  }
  return { files, skipped: paths.length - files.length, base: '' }
}
export const encodePath = (p: string) =>
  p
    .split('/')
    .map((s) =>
      encodeURIComponent(s).replace(/[()]/g, (c) =>
        c === '(' ? '%28' : '%29',
      ),
    )
    .join('/')
async function get(url: string, limit = maxBytes) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  })
  if (!res.ok) throw Error('GitHub HTTP ' + res.status + ' for ' + url)
  if (!res.body) throw Error('Empty response')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > (url.startsWith('https://api.') ? 16 * 1024 * 1024 : limit))
      throw Error('Response too large')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}
export async function remote(repo: string, application = false) {
  if (
    !/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(repo) ||
    repo.endsWith('/.') ||
    repo.endsWith('/..')
  )
    throw Error('Invalid repository name')
  const api = 'https://api.github.com/repos/' + repo
  const { sha } = JSON.parse(await get(api + '/commits/HEAD'))
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid commit')
  const tree = JSON.parse(await get(api + '/git/trees/' + sha + '?recursive=1'))
  if (tree.truncated)
    throw Error('Incomplete file list. Scan a local checkout instead.')
  const paths: string[] = tree.tree
    .filter(
      (f: { path: string; mode: string }) =>
        f.mode.startsWith('100') &&
        !f.path.split('/').some((s) => s === '.' || s === '..') &&
        wanted(f.path, application),
    )
    .map((f: { path: string }) => f.path)
  const queue = select(paths, 40)
  const files: Input[] = []
  async function worker() {
    while (queue.length) {
      const path = queue.shift()!
      try {
        const text = await get(
          'https://raw.githubusercontent.com/' +
            repo +
            '/' +
            sha +
            '/' +
            encodePath(path),
          maxFile(path),
        )
        files.push({ path, text })
      } catch {
        console.error('Skipped ' + JSON.stringify(path))
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  if (paths.length && !files.length)
    throw Error('Could not fetch any candidate files')
  files.sort((a, b) => a.path.localeCompare(b.path))
  return {
    files,
    skipped: paths.length - files.length,
    base: 'https://github.com/' + repo + '/blob/' + sha + '/',
  }
}
