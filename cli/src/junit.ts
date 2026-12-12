import type { TestResult, TestStatus } from './types.js'

/** Thrown for text that isn't JUnit XML. */
export class JUnitError extends Error {
  override name = 'JUnitError'
}

interface Element {
  name: string
  attributes: Map<string, string>
  children: Element[]
}

/** Every test case in a JUnit XML report. Throws JUnitError. */
export function parseJUnit(xml: string): TestResult[] {
  const root = parseXml(xml)
  if (root.name !== 'testsuites' && root.name !== 'testsuite') {
    throw new JUnitError(`The results aren't JUnit XML: the top element is <${root.name}>, not <testsuites> or <testsuite>`)
  }
  const results: TestResult[] = []
  const walk = (element: Element) => {
    for (const child of element.children) {
      if (child.name === 'testcase') results.push(readCase(child))
      else if (child.name === 'testsuite' || child.name === 'testsuites') walk(child)
    }
  }
  if (root.name === 'testsuite') walk({ name: '', attributes: new Map(), children: [root] })
  else walk(root)
  return results
}

function readCase(element: Element): TestResult {
  const name = element.attributes.get('name') ?? ''
  const find = (tag: string) => element.children.find((c) => c.name === tag)
  // A skipped test proves nothing, so skipped wins over anything else reported for it.
  const skipped = find('skipped')
  if (skipped) return { name, status: 'skipped' }
  const error = find('error')
  if (error) return withDetails(name, 'errored', error)
  const failure = find('failure')
  if (failure) return withDetails(name, 'failed', failure)
  return { name, status: 'passed' }
}

function withDetails(name: string, status: TestStatus, element: Element): TestResult {
  const result: TestResult = { name, status }
  const type = element.attributes.get('type')
  const message = element.attributes.get('message')
  if (type !== undefined) result.type = type
  if (message !== undefined) result.message = message
  return result
}

const NAME = /[A-Za-z_:][A-Za-z0-9_.:-]*/y

/** A small, strict XML reader: enough for JUnit reports, and it refuses anything cut off or malformed. */
function parseXml(xml: string): Element {
  let i = 0
  const stack: Element[] = []
  let root: Element | null = null
  const fail = (why: string): never => {
    throw new JUnitError(`The results aren't readable XML: ${why}`)
  }

  const readName = (): string => {
    NAME.lastIndex = i
    const match = NAME.exec(xml)
    if (!match) fail(`expected a name at character ${i}`)
    i = NAME.lastIndex
    return match![0]
  }
  const skipSpace = () => {
    while (i < xml.length && /\s/.test(xml[i]!)) i++
  }

  if (xml.charCodeAt(0) === 0xfeff) i = 1
  while (i < xml.length) {
    if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2)
      if (end < 0) fail('a processing instruction is never closed')
      i = end + 2
    } else if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4)
      if (end < 0) fail('a comment is never closed')
      i = end + 3
    } else if (xml.startsWith('<![CDATA[', i)) {
      if (stack.length === 0) fail('text outside the top element')
      const end = xml.indexOf(']]>', i + 9)
      if (end < 0) fail('a CDATA section is never closed')
      i = end + 3
    } else if (xml.startsWith('<!', i)) {
      fail('document type declarations are not accepted')
    } else if (xml.startsWith('</', i)) {
      i += 2
      const name = readName()
      skipSpace()
      if (xml[i] !== '>') fail(`</${name} is never closed`)
      i++
      const open = stack.pop()
      if (!open || open.name !== name) fail(`</${name}> doesn't match the open element`)
    } else if (xml[i] === '<') {
      i++
      const element: Element = { name: readName(), attributes: new Map(), children: [] }
      let selfClosing = false
      for (;;) {
        const before = i
        skipSpace()
        if (i >= xml.length) fail(`<${element.name}> is cut off`)
        if (xml.startsWith('/>', i)) {
          selfClosing = true
          i += 2
          break
        }
        if (xml[i] === '>') {
          i++
          break
        }
        if (i === before) fail(`expected a space before an attribute of <${element.name}>`)
        const attribute = readName()
        skipSpace()
        if (xml[i] !== '=') fail(`the attribute ${attribute} has no value`)
        i++
        skipSpace()
        const quote = xml[i]
        if (quote !== '"' && quote !== "'") fail(`the attribute ${attribute} isn't quoted`)
        const end = xml.indexOf(quote!, i + 1)
        if (end < 0) fail(`the attribute ${attribute} is cut off`)
        const raw = xml.slice(i + 1, end)
        if (raw.includes('<')) fail(`the attribute ${attribute} holds a "<"`)
        if (element.attributes.has(attribute)) fail(`the attribute ${attribute} is given twice`)
        element.attributes.set(attribute, decode(raw, fail))
        i = end + 1
      }
      const parent = stack[stack.length - 1]
      if (parent) parent.children.push(element)
      else if (root) fail('there is more than one top element')
      else root = element
      if (!selfClosing) stack.push(element)
    } else {
      const next = xml.indexOf('<', i)
      const text = xml.slice(i, next < 0 ? xml.length : next)
      if (stack.length === 0 && text.trim() !== '') fail('text outside the top element')
      i = next < 0 ? xml.length : next
    }
  }
  if (stack.length > 0) fail(`<${stack[stack.length - 1]!.name}> is never closed`)
  if (!root) fail('there is no element')
  return root!
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text: string, fail: (why: string) => never): string {
  return text.replace(/&([^;&\s]*);?/g, (whole, body: string) => {
    if (!whole.endsWith(';')) fail(`"${whole}" isn't a complete escape`)
    const named = ENTITIES[body]
    if (named !== undefined) return named
    const code = /^#x([0-9a-fA-F]+)$/.exec(body)?.[1] ?? /^#([0-9]+)$/.exec(body)?.[1]
    if (code !== undefined) {
      const value = parseInt(code, body.startsWith('#x') ? 16 : 10)
      if (value > 0x10ffff) fail(`"${whole}" isn't a character`)
      return String.fromCodePoint(value)
    }
    return fail(`"${whole}" isn't a known escape`)
  })
}
