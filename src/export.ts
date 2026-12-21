import { randomUUID } from 'node:crypto'
import type { Dependency } from './dependencies.js'
import { categories, type Evidence } from './scan.js'

export function summary(items: Evidence[]) {
  return categories
    .map((category) => {
      const rows = items.filter((i) => i.category === category)
      const groups = [...new Set(rows.map((i) => i.context))]
      return (
        category +
        ' — ' +
        (rows.length
          ? rows.length + ' references (' + groups.join(', ') + ')'
          : 'UNKNOWN')
      )
    })
    .join('\n')
}

export function graph(deps: Dependency[]) {
  const edges = new Set<string>()
  for (const d of deps) {
    const chain = ['project', ...d.via, d.name]
    for (let i = 1; i < chain.length; i++)
      edges.add(
        JSON.stringify(chain[i - 1]) + ' -> ' + JSON.stringify(chain[i]) + ';',
      )
  }
  return 'digraph dependencies {\nrankdir=LR;\n' + [...edges].join('\n') + '\n}'
}

export function sbom(format: string, deps: Dependency[], complete: boolean) {
  const notice = complete
    ? 'Static inventory. Verify scope and versions.'
    : 'Partial static inventory. Review scanner warnings.'
  if (format === 'cyclonedx')
    return {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      version: 1,
      metadata: {
        component: {
          type: 'application',
          name: 'scanned-project',
          description: notice,
        },
      },
      components: deps.map((d, i) => ({
        type: 'library',
        'bom-ref': 'dep-' + i,
        name: d.name,
        version: d.version === 'UNKNOWN' ? undefined : d.version,
        licenses:
          d.license === 'UNKNOWN'
            ? undefined
            : [{ license: { name: d.license } }],
        properties: [
          { name: 'opensource-check:scope', value: d.scope },
          { name: 'opensource-check:source', value: d.file },
        ],
      })),
    }
  if (format !== 'spdx') throw Error('Use --sbom cyclonedx or spdx')
  return {
    spdxVersion: 'SPDX-2.3',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: 'scanned-project',
    documentNamespace: 'https://spdx.org/spdxdocs/scan-' + randomUUID(),
    comment: notice,
    creationInfo: {
      created: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      creators: ['Tool: opensource-check-0.6.0'],
    },
    packages: deps.map((d, i) => ({
      SPDXID: 'SPDXRef-dep-' + i,
      name: d.name,
      downloadLocation: 'NOASSERTION',
      filesAnalyzed: false,
      versionInfo: d.version === 'UNKNOWN' ? undefined : d.version,
      licenseDeclared: 'NOASSERTION',
      licenseConcluded: 'NOASSERTION',
      copyrightText: 'NOASSERTION',
      comment: d.file + ' (' + d.scope + '), reported license ' + d.license,
    })),
    relationships: deps.map((_, i) => ({
      spdxElementId: 'SPDXRef-DOCUMENT',
      relationshipType: 'DESCRIBES',
      relatedSpdxElement: 'SPDXRef-dep-' + i,
    })),
  }
}
