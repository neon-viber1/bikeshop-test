/** Placeholders such as {count} used by a text. */
export const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

/** Problems between two catalogues: keys present in only one, and keys whose {placeholders} differ. */
export function compareCatalogues(a: Record<string, string>, b: Record<string, string>, nameA = 'en', nameB = 'nl'): string[] {
  const problems: string[] = []
  for (const k of Object.keys(a)) if (!(k in b)) problems.push(`"${k}" exists in ${nameA} but not in ${nameB}`)
  for (const k of Object.keys(b)) if (!(k in a)) problems.push(`"${k}" exists in ${nameB} but not in ${nameA}`)
  for (const k of Object.keys(a)) {
    if (k in b && placeholders(a[k]).join() !== placeholders(b[k]).join()) problems.push(`"${k}" has different placeholders in ${nameA} and ${nameB}`)
  }
  return problems
}
