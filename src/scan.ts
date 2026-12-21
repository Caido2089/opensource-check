import ts from 'typescript'
import { encodePath, type Input } from './files.js'
import { identify, inventory } from './dependencies.js'

export const categories = [
  'License',
  'Self-hosting',
  'Offline',
  'Cloud',
  'External API',
  'Telemetry',
  'Commercial features',
]
export type Evidence = {
  context?: string
  category: string
  signal: string
  confidence: 'high' | 'medium' | 'low'
  file: string
  line: number
  link: string
}
type RecordHit = (
  category: string,
  signal: string,
  line: number,
  confidence: Evidence['confidence'],
  context?: string,
) => void
const key = /^(OPENAI|GEMINI|ANTHROPIC|MISTRAL|COHERE|GROQ)_API_KEY$/
function code(input: Input, add: RecordHit) {
  const tree = ts.createSourceFile(
    input.path,
    input.text,
    ts.ScriptTarget.Latest,
    true,
  )
  // Bind within one source file only. No imports are loaded from disk.
  const bindings = new Map<ts.Node, { category: string; method?: string }>()
  let checker: ts.TypeChecker | undefined
  function symbol(id: ts.Identifier) {
    checker ??= ts
      .createProgram(
        ['input.ts'],
        { noLib: true, noResolve: true, allowJs: true },
        {
          getSourceFile: (p) => (p === 'input.ts' ? tree : undefined),
          getDefaultLibFileName: () => '',
          writeFile: () => {},
          getCurrentDirectory: () => '',
          getDirectories: () => [],
          fileExists: (p) => p === 'input.ts',
          readFile: () => undefined,
          getCanonicalFileName: (p) => p,
          useCaseSensitiveFileNames: () => true,
          getNewLine: () => '\n',
        },
      )
      .getTypeChecker()
    return checker.getSymbolAtLocation(id)?.declarations?.[0]
  }
  for (const s of tree.statements) {
    if (
      !ts.isImportDeclaration(s) ||
      !ts.isStringLiteral(s.moduleSpecifier) ||
      !s.importClause ||
      s.importClause.isTypeOnly
    )
      continue
    const category = identify(s.moduleSpecifier.text)
    if (!category) continue
    const c = s.importClause
    if (c.name) bindings.set(c, { category })
    const names = c.namedBindings
    if (names && ts.isNamespaceImport(names)) bindings.set(names, { category })
    if (names && ts.isNamedImports(names))
      for (const item of names.elements)
        if (!item.isTypeOnly)
          bindings.set(item, {
            category,
            method: (item.propertyName ?? item.name).text,
          })
  }
  function context(n: ts.Node) {
    let conditional = false
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isFunctionLike(p)) return 'deferred'
      if (
        ts.isIfStatement(p) ||
        ts.isConditionalExpression(p) ||
        ts.isCaseClause(p) ||
        (ts.isBinaryExpression(p) &&
          ['&&', '||', '??'].includes(p.operatorToken.getText()))
      )
        conditional = true
    }
    return conditional ? 'conditional' : 'module scope'
  }
  function visit(n: ts.Node) {
    if (ts.isTypeNode(n)) return
    const line = () =>
      tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1
    let mod: ts.Expression | undefined
    if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly)
      mod = n.moduleSpecifier
    if (ts.isCallExpression(n)) {
      if (
        n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(n.expression) && n.expression.text === 'require')
      )
        mod = n.arguments[0]
      const f = n.expression
      const obj = ts.isPropertyAccessExpression(f) ? f.expression : f
      if (ts.isIdentifier(obj) && bindings.size) {
        const decl = symbol(obj)
        const binding = decl && bindings.get(decl)
        const method = ts.isPropertyAccessExpression(f)
          ? f.name.text
          : binding?.method
        if (
          binding &&
          method &&
          [
            'init',
            'track',
            'capture',
            'captureException',
            'identify',
            'create',
          ].includes(method)
        )
          add(
            binding.category,
            'SDK call: ' + method + ' (' + context(n) + ')',
            line(),
            'high',
            context(n),
          )
      }
    }
    if (mod && ts.isStringLiteral(mod)) {
      if (
        ts.isImportDeclaration(n) &&
        n.importClause &&
        !n.importClause.name &&
        n.importClause.namedBindings &&
        ts.isNamedImports(n.importClause.namedBindings) &&
        n.importClause.namedBindings.elements.length &&
        n.importClause.namedBindings.elements.every((e) => e.isTypeOnly)
      )
        return
      const name = mod.text
        .split('/')
        .slice(0, mod.text.startsWith('@') ? 2 : 1)
        .join('/')
      const category = identify(name)
      if (category && /^[\w@./-]{1,120}$/.test(name))
        add(category, 'Import: ' + name, line(), 'high', 'import')
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const name = ts.isPropertyAccessExpression(n)
        ? n.name.text
        : ts.isStringLiteral(n.argumentExpression)
          ? n.argumentExpression.text
          : ''
      if (
        key.test(name) &&
        ['process.env', 'import.meta.env', 'Bun.env'].includes(
          n.expression.getText(tree),
        )
      )
        add(
          'External API',
          'Environment access: ' + name,
          line(),
          'high',
          context(n),
        )
    }
    ts.forEachChild(n, visit)
  }
  visit(tree)
}
const phrases = [
  [
    'Self-hosting',
    'Compose command',
    /\bdocker[ -]compose\s+(up|--profile)\b/i,
  ],
  [
    'Offline',
    'Offline claim',
    /\b(works? offline|offline mode|no internet required)\b/i,
  ],
  [
    'Cloud',
    'Cloud account mentioned',
    /\b(requires? (?:a |an )?(?:cloud|hosted) account|cloud.only|cloud account required)\b/i,
  ],
  [
    'Commercial features',
    'Paid tier mentioned',
    /\b(enterprise.only|paid plan|requires? a subscription|premium features)\b/i,
  ],
] as const

export function analyze(files: Input[], base = '', application = false) {
  const findings: Evidence[] = []
  const { dependencies, warnings, manifests, parsed } = inventory(
    files,
    application,
  )
  const seen = new Set<string>()
  const recorder =
    (file: string): RecordHit =>
    (category, signal, line, confidence, context) => {
      const id = JSON.stringify([file, category, signal])
      if (seen.has(id)) return
      seen.add(id)
      findings.push({
        context:
          context ??
          (/(?:readme|\.md$)/i.test(file) ? 'documentation' : 'declaration'),
        category,
        signal,
        confidence,
        file,
        line,
        link: (base || './') + encodePath(file) + '#L' + line,
      })
    }
  for (const d of dependencies) {
    const category = identify(d.name)
    if (category)
      recorder(d.file)(
        category,
        (d.via.length ? 'Transitive via ' + d.via.join(' → ') : d.scope) +
          ' → ' +
          d.name,
        d.line,
        'medium',
        d.scope.includes('dev') ? 'development dependency' : 'dependency',
      )
  }
  for (const input of files) {
    const { path, text } = input
    const add = recorder(path)
    const name = path.split('/').at(-1)!
    if (name === 'package.json') {
      const license = manifests.get(path)?.license
      if (
        typeof license === 'string' &&
        /^[a-z0-9.()+ -]{1,80}$/i.test(license)
      )
        add(
          'License',
          'Manifest: ' + license,
          parsed.get(path)?.get('license') ?? 1,
          'high',
        )
      continue
    }
    if (name === 'package-lock.json') continue
    if (/\.[cm]?[jt]sx?$/i.test(name)) {
      try {
        code(input, add)
      } catch {
        warnings.push('Could not parse: ' + path)
      }
      continue
    }
    const doc = /^(readme|dockerfile)|\.md$/i.test(name)
    const license = /^(license|licence|copying)(\..*)?$/i.test(name)
    if (/^((docker-)?compose)[\w.-]*\.ya?ml$/i.test(name)) {
      const i = text.split(/\r?\n/).findIndex((s) => /^services\s*:/.test(s))
      if (i >= 0)
        add('Self-hosting', 'Compose service definitions', i + 1, 'medium')
    }
    for (const [i, s] of text.split(/\r?\n/).entries()) {
      if (license) {
        if (
          /^\s*(the )?mit license\s*$/i.test(s) ||
          s.includes('Permission is hereby granted, free of charge')
        )
          add('License', 'MIT-like text', i + 1, 'medium')
        if (/^\s*Apache License\s*$/i.test(s))
          add('License', 'Apache heading', i + 1, 'medium')
        if (/^\s*GNU (Affero |Lesser )?General Public License\s*$/i.test(s))
          add('License', 'GNU license heading', i + 1, 'medium')
        continue
      }
      if (doc) {
        for (const [area, msg, re] of phrases) {
          if (
            re.test(s) &&
            !(
              /\b(no|not|doesn't|without|never|cannot|can't)\b/i.test(s) &&
              !/no internet required/i.test(s)
            )
          )
            add(area, msg, i + 1, 'low')
        }
      }
      if (/^\s*(#|\/\/)/.test(s)) continue
      if (/\b(OPENAI|GEMINI|ANTHROPIC|MISTRAL|COHERE|GROQ)_API_KEY\b/.test(s))
        add(
          'External API',
          'Provider key reference',
          i + 1,
          doc ? 'low' : 'medium',
        )
      if (
        /\.py$/i.test(name) &&
        /^\s*(import|from)\s+(posthog|sentry_sdk)\b/.test(s)
      )
        add('Telemetry', 'Python SDK import', i + 1, 'medium')
    }
  }
  return {
    findings,
    dependencies,
    warnings,
    unknown: categories.filter((c) => !findings.some((f) => f.category === c)),
  }
}
export const scan = (files: Input[], base = '') => analyze(files, base).findings
export function markdown(items: Evidence[], count: number, skipped: number) {
  const rows = [
    '# Open source check',
    '',
    'Scanned ' + count + ' files. Skipped ' + skipped + ' matching files.',
    '',
    'Confidence describes the evidence, not whether a service is mandatory. UNKNOWN means no matching evidence.',
    '',
    '| Area | Signal | Confidence | Evidence |',
    '| --- | --- | --- | --- |',
  ]
  for (const category of categories) {
    const matches = items.filter((m) => m.category === category)
    if (!matches.length) rows.push('| ' + category + ' | UNKNOWN | — | — |')
    for (const m of matches)
      rows.push(
        '| ' +
          category +
          ' | ' +
          m.signal +
          ' | ' +
          m.confidence +
          ' · ' +
          m.context +
          ' | [' +
          encodePath(m.file) +
          ':' +
          m.line +
          '](' +
          m.link +
          ') |',
      )
  }
  return rows.join('\n')
}
export function badge(count: number) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="188" height="22" role="img" aria-label="Source check: ' +
    count +
    ' signals"><rect width="188" height="22" rx="4" fill="#203044"/><path fill="#086960" d="M104 0h84v22h-84z"/><g fill="white" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle"><text x="52" y="15">source check</text><text x="146" y="15">' +
    count +
    ' signals</text></g></svg>'
  )
}
