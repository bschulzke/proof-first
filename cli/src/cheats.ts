import { criterionTags } from './trace.js'
import type { Cheat, CheatRun, Criterion, Finding } from './types.js'

/** The cheat patches among a list of repository paths. */
export function findCheats(paths: string[], cheatsFolder: string): Cheat[] {
  const folder = cheatsFolder.endsWith('/') ? cheatsFolder : `${cheatsFolder}/`
  const cheats: Cheat[] = []
  for (const path of paths) {
    if (!path.startsWith(folder) || !path.endsWith('.patch')) continue
    const rest = path.slice(folder.length).split('/')
    cheats.push({ criterion: rest.length > 1 ? rest[0]! : '', path })
  }
  return cheats
}

/** Whether a cheat sits directly in a folder named for its criterion. */
function filedProperly(cheat: Cheat): boolean {
  if (cheat.criterion === '') return false
  const parts = cheat.path.split('/')
  const at = parts.indexOf(cheat.criterion)
  return at >= 0 && at === parts.length - 2
}

/** CHEAT-1 and CHEAT-2 findings: patches filed under unknown IDs, criteria with too few cheats. */
export function checkCheatLayout(criteria: Criterion[], cheats: Cheat[], perCriterion: number): Finding[] {
  const known = new Set(criteria.map((c) => c.id))
  const counts = new Map<string, number>()
  const findings: Finding[] = []
  for (const cheat of cheats) {
    if (filedProperly(cheat) && known.has(cheat.criterion)) {
      counts.set(cheat.criterion, (counts.get(cheat.criterion) ?? 0) + 1)
    } else {
      findings.push({
        rule: 'CHEAT-1',
        message: `The cheat ${cheat.path} isn't filed directly in a folder named for a criterion, such as ${criteria[0]?.id ?? 'ADD-1'}/`,
      })
    }
  }
  for (const criterion of criteria) {
    const count = counts.get(criterion.id) ?? 0
    if (count < perCriterion) {
      findings.push({ rule: 'CHEAT-2', message: `The criterion ${criterion.id} has ${count} cheat${count === 1 ? '' : 's'}; it needs ${perCriterion}` })
    }
  }
  return findings
}

/** Whether a cheat may be tried: filed properly, under a criterion that exists. */
export function isTriable(criteria: Criterion[], cheat: Cheat): boolean {
  return filedProperly(cheat) && criteria.some((c) => c.id === cheat.criterion)
}

/** The paths a patch changes, from its diff headers. */
export function patchedFiles(patch: string): string[] {
  const files: string[] = []
  const add = (path: string | null) => {
    if (path !== null && path !== '' && !files.includes(path)) files.push(path)
  }
  const lines = patch.split('\n').map((line) => line.replace(/\r$/, ''))
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    let match: RegExpExecArray | null
    if (line.startsWith('diff --git ')) {
      for (const path of gitHeaderPaths(line.slice('diff --git '.length))) add(path)
    } else if ((match = /^(?:rename|copy) (?:from|to) (.+)$/.exec(line))) {
      add(unquote(match[1]!))
    } else if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      add(plainPath(line.slice(4)))
    } else if ((match = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line))) {
      // Skip the hunk's body, so a removed line like "-- x" isn't read as a header.
      let old = match[1] === undefined ? 1 : Number(match[1])
      let neu = match[2] === undefined ? 1 : Number(match[2])
      while ((old > 0 || neu > 0) && i + 1 < lines.length) {
        const body = lines[i + 1]!
        if (body.startsWith('\\')) {
          i++
          continue
        }
        if (body.startsWith('-')) old--
        else if (body.startsWith('+')) neu--
        else if (body.startsWith(' ') || body === '') {
          old--
          neu--
        } else break
        i++
      }
    }
  }
  return files
}

/** Both paths of a "diff --git a/x b/y" line, without their a/ and b/ prefixes. */
function gitHeaderPaths(rest: string): string[] {
  if (rest.startsWith('"')) {
    const first = readQuoted(rest)
    if (!first) return []
    const second = rest.slice(first.length).trim()
    return [stripPrefix(first.value), stripPrefix(second.startsWith('"') ? readQuoted(second)?.value ?? second : second)]
  }
  // Unquoted paths may hold spaces. When both sides name the same file, split in the middle.
  const half = (rest.length - 1) / 2
  if (Number.isInteger(half) && rest[half] === ' ' && rest.slice(2, half) === rest.slice(half + 3)) {
    return [stripPrefix(rest.slice(0, half))]
  }
  const at = rest.indexOf(' b/')
  if (at < 0) return []
  return [stripPrefix(rest.slice(0, at)), stripPrefix(rest.slice(at + 1))]
}

/** The path on a "---" or "+++" line, as "git apply" reads it: first folder dropped, timestamp left off. */
function plainPath(text: string): string | null {
  let path = text.startsWith('"') ? readQuoted(text)?.value ?? text : text.split('\t')[0]!.trimEnd()
  if (path === '/dev/null') return null
  const slash = path.indexOf('/')
  path = slash >= 0 ? path.slice(slash + 1) : path
  return path
}

function stripPrefix(path: string): string {
  const slash = path.indexOf('/')
  return slash >= 0 ? path.slice(slash + 1) : path
}

function unquote(text: string): string {
  return text.startsWith('"') ? readQuoted(text)?.value ?? text : text
}

/** A C-style quoted path, as git writes paths with unusual characters. */
function readQuoted(text: string): { value: string; length: number } | null {
  const bytes: number[] = []
  for (let i = 1; i < text.length; i++) {
    const c = text[i]!
    if (c === '"') return { value: Buffer.from(bytes).toString('utf8'), length: i + 1 }
    if (c === '\\') {
      const next = text[i + 1]
      if (next === undefined) return null
      const octal = /^[0-7]{3}/.exec(text.slice(i + 1))
      if (octal) {
        bytes.push(parseInt(octal[0], 8))
        i += 3
        continue
      }
      const map: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, '\\': 92 }
      bytes.push(map[next] ?? next.charCodeAt(0))
      i++
      continue
    }
    bytes.push(...Buffer.from(c, 'utf8'))
  }
  return null
}

/** CHEAT-3, CHEAT-4 and CHEAT-5 findings for one tried cheat. */
export function judgeCheatRun(cheat: Cheat, run: CheatRun): Finding[] {
  if (!run.applied) {
    return [{ rule: 'CHEAT-4', message: `The cheat ${cheat.path} no longer applies to the approved commit` }]
  }
  if (run.protectedTouched.length > 0) {
    return [{ rule: 'CHEAT-5', message: `The cheat ${cheat.path} changes protected files: ${run.protectedTouched.join(', ')}` }]
  }
  const caught = run.results.some(
    (r) => (r.status === 'failed' || r.status === 'errored') && criterionTags(r.name).includes(cheat.criterion),
  )
  if (caught) return []
  return [{ rule: 'CHEAT-3', message: `The cheat ${cheat.path} isn't caught: every test for ${cheat.criterion} passes with it` }]
}
