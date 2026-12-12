import type { Criterion, SourceFile } from './types.js'

/** Thrown for criteria files that can't be read. The message names the file. */
export class CriteriaError extends Error {
  override name = 'CriteriaError'
  /** The criterion this breaks: CRIT-2 for a bad heading, CRIT-3 for a repeated ID. */
  readonly rule: 'CRIT-2' | 'CRIT-3'

  constructor(message: string, rule: 'CRIT-2' | 'CRIT-3' = 'CRIT-2') {
    super(message)
    this.rule = rule
  }
}

const HEADING = /^## ([A-Z][A-Z0-9]*-[0-9]+): (.*)$/

/** Every criterion in the given criteria files. Throws CriteriaError. */
export function parseCriteria(files: SourceFile[]): Criterion[] {
  const criteria: Criterion[] = []
  const seen = new Map<string, string>()

  for (const file of files) {
    const text = typeof file.content === 'string' ? file.content : new TextDecoder().decode(file.content)
    let current: { id: string; title: string; lines: string[] } | null = null
    let fence: string | null = null

    const finish = () => {
      if (!current) return
      criteria.push({ id: current.id, title: current.title, description: current.lines.join('\n').trim(), file: file.path })
    }

    for (const line of text.split(/\r?\n/)) {
      // A "##" line inside a fenced code block is code, not a heading.
      const fenceMark = /^ {0,3}(```|~~~)/.exec(line)?.[1]
      if (fenceMark && (fence === null || fence === fenceMark)) {
        fence = fence === null ? fenceMark : null
      } else if (fence === null && /^##(?!#)/.test(line)) {
        const heading = line.trimEnd()
        const match = HEADING.exec(heading)
        if (!match || match[2]!.trim() === '') {
          throw new CriteriaError(
            `${file.path}: "${heading}" isn't a criterion heading. Write "## ID: Title", with an ID like ADD-1.`,
          )
        }
        const id = match[1]!
        const earlier = seen.get(id)
        if (earlier !== undefined) {
          throw new CriteriaError(`The criterion ${id} appears in both ${earlier} and ${file.path}`, 'CRIT-3')
        }
        seen.set(id, file.path)
        finish()
        current = { id, title: match[2]!, lines: [] }
        continue
      }
      current?.lines.push(line)
    }
    finish()
  }
  return criteria
}
