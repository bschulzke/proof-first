// What the tests check: the view of the finished test files that the loop
// prints when it stops for approval. Read from the files alone, with
// TypeScript's parser and type checker; no model and no test runs.
// Criteria: proof/criteria/view.md.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import ts from 'typescript'
import { matches } from './config.js'
import type { Criterion, ProofConfig } from './types.js'

const TEST_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/
const TAG = /\[([A-Z][A-Z0-9]*-[0-9]+)\]/g
const MODIFIERS = ['not', 'resolves', 'rejects']

interface Assertion {
  subject: ts.Expression
  modifiers: string[]
  matcher: string
  args: readonly ts.Expression[]
  /** The test's own consts, shown as what they're set to (VIEW-2). Empty in helpers. */
  consts: Map<string, ts.Expression>
}

/** A line under a test: an assertion it makes, or a call to a helper with the assertions reached through it (VIEW-5). */
type Item = { assertion: Assertion } | { call: string; assertions: Assertion[] }

interface Test {
  /** The test file's path. */
  file: string
  name: string
  tags: Set<string>
  cases: string[]
  items: Item[]
  /** Every assertion, in the test and in the helpers it reaches. */
  assertions: Assertion[]
  /** What tells this test apart from the one at the last commit: its file, name and text, and the helpers it reaches in the test paths (VIEW-4). */
  print: string
  /** The lines under its name, each with its indent: cases, assertions and helper calls. */
  lines: [number, string][]
}

/** The project as at the last commit: its files in dir, or null with no commit, and its criteria (VIEW-4). */
export interface Before {
  dir: string | null
  criteria: Criterion[]
}

/**
 * The view of the Vitest and Jest test files in dir, under config's test
 * paths, for these criteria, in their order (VIEW-1 to FLAG-3). dir holds
 * the project's files. With before, only criteria that changed since then
 * are shown (VIEW-4). Ends with a newline.
 */
export function testView(dir: string, config: ProofConfig, criteria: Criterion[], before?: Before): string {
  const now = readProject(dir, config)
  if (now === null) return 'What the tests check:\n\nNo Vitest or Jest tests to show.\n'
  const { tests, results } = now

  const then = before && before.dir !== null ? readProject(before.dir, config)?.tests ?? [] : []
  let shown = criteria
  if (before) {
    const prints = (list: Test[], id: string) => list.filter((t) => t.tags.has(id)).map((t) => t.print).sort().join('\n\n')
    shown = criteria.filter((c) => {
      const was = before.criteria.find((o) => o.id === c.id)
      return !was || was.title !== c.title || was.description !== c.description || prints(tests, c.id) !== prints(then, c.id)
    })
    if (shown.length === 0) return 'What the tests check:\n\nNo criteria or tests changed since the last commit.\n'
  }

  const out = ['What the tests check:', '']
  const showing = new Set<Test>()
  for (const criterion of shown) {
    const was = before?.criteria.find((o) => o.id === criterion.id)
    out.push(`${criterion.id}: ${criterion.title}${before ? (was ? ' (changed)' : ' (new)') : ''}`)
    // VIEW-6: what changed in a criterion that was there before.
    if (was && (was.title !== criterion.title || was.description !== criterion.description)) {
      out.push('  Criterion text:', ...diff(textOf(was), textOf(criterion)).filter(([mark]) => mark !== '').map(([mark, text]) => `    ${mark} ${text}`))
    }
    const named = tests.filter((t) => t.tags.has(criterion.id))
    const prior = was ? then.filter((t) => t.tags.has(criterion.id)) : []
    const same = (a: Test, b: Test) => a.file === b.file && a.name === b.name
    if (named.length === 0) out.push('  ⚠ No test names this criterion.')
    for (const test of named) {
      showing.add(test)
      const earlier = prior.filter((t) => same(t, test))
      const mark = !was ? '' : earlier.length === 0 ? '+ ' : earlier.some((t) => t.print === test.print) ? '' : '~ '
      out.push(test.assertions.length === 0 ? `  ${mark}⚠ ${test.name} (no assertion)` : `  ${mark}${test.name}`)
      if (mark === '~ ') {
        const key = ([indent, text]: [number, string]) => `${indent}\0${text}`
        const old = earlier[0]!.lines
        const byKey = new Map([...old, ...test.lines].map((l) => [key(l), l] as const))
        for (const [m, k] of diff(old.map(key), test.lines.map(key))) {
          const [indent, text] = byKey.get(k)!
          out.push(`${' '.repeat(indent)}${m === '' ? '' : `${m} `}${text}`)
        }
      } else out.push(...test.lines.map(([indent, text]) => `${' '.repeat(indent)}${text}`))
    }
    const gone = new Set(prior.filter((t) => !named.some((n) => same(n, t))).map((t) => t.name))
    out.push(...[...gone].map((name) => `  - ${name} (removed)`))
    out.push('')
  }
  const unchecked = results.unchecked([...showing].flatMap((t) => t.assertions))
  if (unchecked.length > 0) out.push('Results no test checks:', ...unchecked.map((u) => `  ⚠ ${u}`), '')
  return out.join('\n') + '\n'
}

/** Every test in the project's test files, by file, and what they check of results; or null with no test file. */
function readProject(dir: string, config: ProofConfig): { tests: Test[]; results: Results } | null {
  const root = resolve(dir)
  const files = listFiles(root)
    .filter((path) => TEST_FILE.test(path) && config.tests.paths.some((p) => matches(p, path)))
    .filter((path) => isTestFile(ts.createSourceFile(path, readFileSync(join(root, path), 'utf8'), ts.ScriptTarget.Latest, true)))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  if (files.length === 0) return null

  const tests: Test[] = []
  const results = new Results(root)
  for (const [program, paths] of programs(root, files)) {
    const checker = program.getTypeChecker()
    const helpers = new Helpers(checker, root, config)
    for (const path of paths) {
      const source = program.getSourceFile(join(root, path))
      if (!source) continue
      for (const test of readTests(source, path, helpers)) {
        tests.push(test)
        for (const a of test.assertions) results.add(checker, a)
      }
    }
  }
  tests.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { tests, results }
}

/** Every file under root, as a path with "/", outside .git and node_modules. */
function listFiles(root: string, under = ''): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(root, under), { withFileTypes: true })) {
    const path = under === '' ? entry.name : `${under}/${entry.name}`
    if (entry.isDirectory() && entry.name !== '.git' && entry.name !== 'node_modules') found.push(...listFiles(root, path))
    else if (entry.isFile()) found.push(path)
  }
  return found
}

/** A criterion's title and text, a line each, blank lines left out (VIEW-6). */
function textOf(c: Criterion): string[] {
  return [c.title, ...c.description.split('\n')].map((l) => l.trimEnd()).filter((l) => l.trim() !== '')
}

/** The lines of a and b in order, each marked "-" when only a has it, "+" when only b does, or "" when both do. Where lines were both dropped and added, the dropped come first. */
function diff(a: string[], b: string[]): ['-' | '+' | '', string][] {
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
  }
  const out: ['-' | '+' | '', string][] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(['', a[i++]!])
      j++
    } else if (j === b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) out.push(['-', a[i++]!])
    else out.push(['+', b[j++]!])
  }
  return out
}

// ---- Reading the tests -------------------------------------------------------

/** What a call to describe, it or test is, or null for any other call. */
function kindOf(call: ts.CallExpression): { kind: 'describe' | 'test'; skipped: boolean; table: ts.Expression | null } | null {
  let callee = call.expression
  let table: ts.Expression | null = null
  // it.each(table)(name, fn)
  if (ts.isCallExpression(callee) && ts.isPropertyAccessExpression(callee.expression) && callee.expression.name.text === 'each') {
    table = callee.arguments[0] ?? null
    callee = callee.expression.expression
  }
  const names: string[] = []
  while (ts.isPropertyAccessExpression(callee)) {
    names.unshift(callee.name.text)
    callee = callee.expression
  }
  if (!ts.isIdentifier(callee)) return null
  const root = callee.text
  const skipped = names.includes('skip') || names.includes('todo') || root.startsWith('x')
  if (root === 'describe' || root === 'xdescribe') return { kind: 'describe', skipped, table }
  if (root === 'it' || root === 'test' || root === 'xit' || root === 'xtest') return { kind: 'test', skipped, table }
  return null
}

/** Calls it or test as Vitest and Jest do, and doesn't declare its own. */
function isTestFile(source: ts.SourceFile): boolean {
  const named = (name: string) => name === 'it' || name === 'test'
  const own = source.statements.some(
    (s) =>
      (ts.isFunctionDeclaration(s) && s.name !== undefined && named(s.name.text)) ||
      (ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && named(d.name.text))),
  )
  if (own) return false
  let calls = false
  const visit = (node: ts.Node): void => {
    if (calls) return
    if (ts.isCallExpression(node) && kindOf(node)?.kind === 'test') calls = true
    else ts.forEachChild(node, visit)
  }
  visit(source)
  return calls
}

/** The tests in a file, from top to bottom, leaving out skipped and to-do ones. */
function readTests(source: ts.SourceFile, file: string, helpers: Helpers): Test[] {
  const tests: Test[] = []
  const visit = (node: ts.Node, describes: string[]): void => {
    const kind = ts.isCallExpression(node) ? kindOf(node) : null
    if (kind && ts.isCallExpression(node)) {
      if (kind.skipped) return
      const names = [...describes, nameOf(node.arguments[0])]
      const fn = node.arguments.slice(1).filter((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)).pop() as ts.ArrowFunction | ts.FunctionExpression | undefined
      if (kind.kind === 'describe') {
        if (fn) visit(fn.body, names)
        return
      }
      const name = names.map(tidy).filter((n) => n !== '').join(' > ')
      const read = fn ? itemsIn(fn.body, helpers) : { items: [], reached: new Set<ts.Node>() }
      tests.push({
        file,
        name,
        tags: new Set(names.flatMap((n) => [...n.matchAll(TAG)].map((m) => m[1]!))),
        cases: kind.table && ts.isArrayLiteralExpression(kind.table) ? kind.table.elements.map((e) => collapse(e.getText())) : [],
        items: read.items,
        assertions: read.items.flatMap((i) => ('assertion' in i ? [i.assertion] : i.assertions)),
        print: [file, name, collapse(node.getText()), ...helpers.prints(read.reached)].join('\0'),
        lines: [],
      })
      const test = tests[tests.length - 1]!
      test.lines.push(...test.cases.map((c): [number, string] => [4, `case ${c}`]))
      for (const item of test.items) {
        if ('assertion' in item) test.lines.push([4, line(item.assertion)])
        else test.lines.push([4, item.call], ...item.assertions.map((a): [number, string] => [6, line(a)]))
      }
      return
    }
    ts.forEachChild(node, (child) => visit(child, describes))
  }
  visit(source, [])
  return tests
}

function nameOf(node: ts.Expression | undefined): string {
  if (!node) return ''
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return collapse(node.getText())
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()
const tidy = (name: string) => collapse(name.replace(TAG, ' '))

function isConst(decl: ts.VariableDeclaration): boolean {
  return ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0
}

/** The test's own consts, by name: the first declaration of each (VIEW-2). */
function constsIn(body: ts.Node): Map<string, ts.Expression> {
  const consts = new Map<string, ts.Expression>()
  const find = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isConst(node) && node.initializer && !consts.has(node.name.text)) {
      consts.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, find)
  }
  find(body)
  return consts
}

/** The lines under a test, in the order written, and the helpers it reaches. */
function itemsIn(body: ts.Node, helpers: Helpers): { items: Item[]; reached: Set<ts.Node> } {
  const consts = constsIn(body)
  const items: Item[] = []
  const reached = new Set<ts.Node>()
  const walk = (node: ts.Node): void => {
    const a = assertionOf(node, consts)
    if (a) {
      items.push({ assertion: a })
      return
    }
    const helper = ts.isCallExpression(node) ? helpers.of(node) : null
    if (helper && ts.isCallExpression(node)) {
      node.arguments.forEach(walk)
      const inner = helpers.read(helper)
      reached.add(helper)
      inner.reached.forEach((h) => reached.add(h))
      if (inner.assertions.length > 0) items.push({ call: render(node, consts), assertions: inner.assertions })
      return
    }
    ts.forEachChild(node, walk)
  }
  walk(body)
  return { items, reached }
}

/** The project's own functions that tests call, and what each reaches (VIEW-5). */
class Helpers {
  private readonly roots: string[]
  private readonly done = new Map<ts.Node, { assertions: Assertion[]; reached: Set<ts.Node> }>()

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly root: string,
    private readonly config: ProofConfig,
  ) {
    this.roots = [root, realpathSync(root)]
  }

  /** The declaration of the project function a call calls, or null. */
  of(call: ts.CallExpression): ts.Node | null {
    const callee = bare(call.expression)
    let symbol = this.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(callee) ? callee.name : callee)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = this.checker.getAliasedSymbol(symbol)
    for (const decl of symbol?.declarations ?? []) {
      if (bodyOf(decl) && this.inProject(decl)) return decl
    }
    return null
  }

  /** Every assertion reached through a helper, in the order written, and every helper it reaches. A helper reached from inside itself adds nothing. */
  read(helper: ts.Node): { assertions: Assertion[]; reached: Set<ts.Node> } {
    const known = this.done.get(helper)
    if (known) return known
    const result = { assertions: [] as Assertion[], reached: new Set<ts.Node>() }
    this.done.set(helper, result)
    const none = new Map<string, ts.Expression>()
    const walk = (node: ts.Node): void => {
      const a = assertionOf(node, none)
      if (a) {
        result.assertions.push(a)
        return
      }
      const inner = ts.isCallExpression(node) ? this.of(node) : null
      if (inner) {
        node.forEachChild(walk)
        if (inner !== helper && !result.reached.has(inner)) {
          const read = this.read(inner)
          result.reached.add(inner)
          read.reached.forEach((h) => result.reached.add(h))
          result.assertions.push(...read.assertions)
        }
        return
      }
      ts.forEachChild(node, walk)
    }
    walk(bodyOf(helper)!)
    return result
  }

  /** The text of each helper in the test paths, in a fixed order. */
  prints(reached: Set<ts.Node>): string[] {
    return [...reached]
      .map((h) => ({ file: this.path(h), text: collapse(h.getText()), at: h.getStart() }))
      .filter((h) => h.file !== null && this.config.tests.paths.some((p) => matches(p, h.file!)))
      .sort((a, b) => (a.file! < b.file! ? -1 : a.file! > b.file! ? 1 : a.at - b.at))
      .map((h) => `${h.file}\0${h.text}`)
  }

  private path(node: ts.Node): string | null {
    const file = resolve(node.getSourceFile().fileName)
    for (const r of this.roots) if (file.startsWith(r + sep)) return file.slice(r.length + 1).split(sep).join('/')
    return null
  }

  private inProject(node: ts.Node): boolean {
    const source = node.getSourceFile()
    return this.path(node) !== null && !source.isDeclarationFile && !resolve(source.fileName).split(sep).includes('node_modules')
  }
}

/** The body of a function, method or const set to one, or null. */
function bodyOf(decl: ts.Node): ts.Node | null {
  if ((ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) && decl.body) return decl.body
  if ((ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl)) && decl.initializer) {
    const init = decl.initializer
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init.body
  }
  return null
}

/** The assertion this call ends, like expect(x).not.toBe(y), or null. */
function assertionOf(node: ts.Node, consts: Map<string, ts.Expression>): Assertion | null {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null
  const matcher = node.expression.name.text
  if (MODIFIERS.includes(matcher)) return null
  const modifiers: string[] = []
  let on = node.expression.expression
  while (ts.isPropertyAccessExpression(on) && MODIFIERS.includes(on.name.text)) {
    modifiers.unshift(on.name.text)
    on = on.expression
  }
  if (!ts.isCallExpression(on)) return null
  const e = on.expression
  const isExpect =
    (ts.isIdentifier(e) && e.text === 'expect') || (ts.isPropertyAccessExpression(e) && e.name.text === 'soft' && ts.isIdentifier(e.expression) && e.expression.text === 'expect')
  const subject = on.arguments[0]
  if (!isExpect || !subject) return null
  return { subject, modifiers, matcher, args: node.arguments, consts }
}

// ---- Showing an assertion ----------------------------------------------------

/** An assertion's line, flagged when it checks almost nothing (FLAG-2). */
function line(a: Assertion): string {
  return weak(a) ? `⚠ ${show(a)} (checks almost nothing)` : show(a)
}

function show(a: Assertion): string {
  const args = a.args.map((arg) => render(arg, a.consts)).join(', ')
  return [render(a.subject, a.consts), ...a.modifiers, a.matcher, args].filter((p) => p !== '').join(' ')
}

/** FLAG-2: matchers that pass for almost any result. */
function weak(a: Assertion): boolean {
  const not = a.modifiers.includes('not')
  const m = a.matcher
  return (
    ['toBeDefined', 'toBeTruthy', 'toBeFalsy', 'toMatchSnapshot', 'toMatchFileSnapshot'].includes(m) ||
    (not && ['toBeUndefined', 'toBeNull'].includes(m)) ||
    (['toThrow', 'toThrowError'].includes(m) && (not || a.args.length === 0)) ||
    (m === 'toMatchInlineSnapshot' && a.args.length === 0)
  )
}

/** The node as written, its whitespace collapsed, with the test's consts shown as what they're set to. */
function render(node: ts.Node, consts: Map<string, ts.Expression>): string {
  return collapse(substituted(node, consts, new Set()))
}

function substituted(node: ts.Node, consts: Map<string, ts.Expression>, seen: Set<string>): string {
  const text = node.getSourceFile().text
  const swaps: { start: number; end: number; text: string }[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && consts.has(n.text) && !seen.has(n.text) && isValueUse(n)) {
      const init = consts.get(n.text)!
      const inner = substituted(init, consts, new Set([...seen, n.text]))
      swaps.push({ start: n.getStart(), end: n.getEnd(), text: needsParens(init, n) ? `(${inner})` : inner })
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  let out = ''
  let at = node.getStart()
  for (const s of swaps) {
    out += text.slice(at, s.start) + s.text
    at = s.end
  }
  return out + text.slice(at, node.getEnd())
}

function isValueUse(id: ts.Identifier): boolean {
  const p = id.parent
  if ((ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p)) && p.name === id) return false
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p)) && p.name === id) return false
  return !ts.isShorthandPropertyAssignment(p) && !ts.isTypeReferenceNode(p) && !ts.isQualifiedName(p)
}

/** A const's value used as the object of a property access or call needs parentheses unless it's a simple expression. */
function needsParens(init: ts.Expression, use: ts.Identifier): boolean {
  const p = use.parent
  const object =
    (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) || ts.isCallExpression(p)) && p.expression === use
  if (!object) return false
  return !(
    ts.isIdentifier(init) ||
    ts.isCallExpression(init) ||
    ts.isPropertyAccessExpression(init) ||
    ts.isElementAccessExpression(init) ||
    ts.isParenthesizedExpression(init) ||
    ts.isArrayLiteralExpression(init) ||
    ts.isStringLiteralLike(init) ||
    ts.isTemplateExpression(init) ||
    ts.isNewExpression(init)
  )
}

// ---- Results no test checks (FLAG-3) -----------------------------------------

/** TypeScript's own lib files, parsed once and shared by every program. */
const libFiles = new Map<string, ts.SourceFile>()

/** The test files grouped by the program that reads them: one per nearest tsconfig.json, or the default settings. */
function programs(root: string, files: string[]): [ts.Program, string[]][] {
  const groups = new Map<string, string[]>()
  for (const path of files) {
    const config = nearestConfig(root, dirname(join(root, path))) ?? ''
    groups.set(config, [...(groups.get(config) ?? []), path])
  }
  return [...groups].map(([config, paths]) => {
    const options = config === '' ? defaultOptions() : optionsFrom(config)
    const host = ts.createCompilerHost(options, true)
    const libDir = resolve(dirname(ts.getDefaultLibFilePath(options)))
    const own = host.getSourceFile.bind(host)
    host.getSourceFile = (fileName, version, ...rest) => {
      if (!resolve(fileName).startsWith(libDir + sep)) return own(fileName, version, ...rest)
      const key = `${resolve(fileName)}\0${JSON.stringify(version)}`
      let file = libFiles.get(key)
      if (!file) {
        file = own(fileName, version, ...rest)
        if (file) libFiles.set(key, file)
      }
      return file
    }
    return [ts.createProgram({ rootNames: paths.map((p) => join(root, p)), options, host }), paths]
  })
}

/** The tsconfig.json nearest above a folder, inside the project. */
function nearestConfig(root: string, from: string): string | null {
  for (let at = from; at === root || at.startsWith(root + sep); at = dirname(at)) {
    if (existsSync(join(at, 'tsconfig.json'))) return join(at, 'tsconfig.json')
    if (at === root) break
  }
  return null
}

function optionsFrom(file: string): ts.CompilerOptions {
  const read = ts.readConfigFile(file, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, dirname(file), undefined, file)
  return { ...parsed.options, noEmit: true }
}

/** With no tsconfig.json: JavaScript is read too, and "./add.js" finds add.ts. */
function defaultOptions(): ts.CompilerOptions {
  return {
    allowJs: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  }
}

/** A project function some assertion checks the result of. */
interface Checked {
  name: string
  /** The assertions that check a result of it. */
  by: Set<Assertion>
  /** Its result's properties declared in the project, that aren't methods or functions, in order. */
  properties: string[]
  checked: Set<string>
}

class Results {
  private readonly roots: string[]
  private readonly functions = new Map<ts.Node, Checked>()

  constructor(root: string) {
    this.roots = [root, realpathSync(root)]
  }

  /** Notes which properties of a project function's result this assertion checks. */
  add(checker: ts.TypeChecker, a: Assertion): void {
    const target = this.target(checker, a.subject)
    if (!target) return
    const { fn, property } = target
    fn.by.add(a)
    if (property !== null) {
      fn.checked.add(property)
      return
    }
    const first = a.args[0]
    if (!a.modifiers.includes('not') && ['toEqual', 'toStrictEqual', 'toBe'].includes(a.matcher)) {
      fn.properties.forEach((p) => fn.checked.add(p))
    } else if (a.matcher === 'toMatchObject' && first && ts.isObjectLiteralExpression(first)) {
      for (const p of first.properties) if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) fn.checked.add(p.name.text)
    } else if (a.matcher === 'toHaveProperty' && first) {
      if (ts.isStringLiteralLike(first)) fn.checked.add(first.text.split('.')[0]!)
      else if (ts.isArrayLiteralExpression(first) && first.elements[0] && ts.isStringLiteralLike(first.elements[0])) fn.checked.add(first.elements[0].text)
    }
  }

  /** Each project function with properties no assertion checks, that one of these assertions checks a result of, as "name(): a, b", in order of name. */
  unchecked(shown: Assertion[]): string[] {
    const showing = new Set(shown)
    return [...this.functions.values()]
      .filter((f) => [...f.by].some((a) => showing.has(a)))
      .map((f) => ({ name: f.name, left: f.properties.filter((p) => !f.checked.has(p)) }))
      .filter((f) => f.left.length > 0)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((f) => `${f.name}(): ${f.left.join(', ')}`)
  }

  /** The project function whose result the subject checks, and the property of it checked, or null for the whole result. */
  private target(checker: ts.TypeChecker, subject: ts.Expression): { fn: Checked; property: string | null } | null {
    let e = bare(subject)
    let property: string | null = null
    for (;;) {
      if (ts.isPropertyAccessExpression(e)) property = e.name.text
      else if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) property = e.argumentExpression.text
      else break
      e = bare(e.expression)
    }
    if (ts.isCallExpression(e)) {
      const fn = this.function(checker, e)
      return fn ? { fn, property } : null
    }
    if (!ts.isIdentifier(e)) return null
    const decl = checker.getSymbolAtLocation(e)?.declarations?.[0]
    if (decl && ts.isVariableDeclaration(decl) && isConst(decl) && decl.initializer) {
      const call = bare(decl.initializer)
      const fn = ts.isCallExpression(call) ? this.function(checker, call) : null
      return fn ? { fn, property } : null
    }
    if (decl && ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent) && ts.isVariableDeclaration(decl.parent.parent)) {
      const holder = decl.parent.parent
      const key = decl.propertyName ?? decl.name
      const call = holder.initializer ? bare(holder.initializer) : null
      const fn = isConst(holder) && call && ts.isCallExpression(call) ? this.function(checker, call) : null
      return fn && (ts.isIdentifier(key) || ts.isStringLiteral(key)) ? { fn, property: key.text } : null
    }
    return null
  }

  /** The function a call calls, when it's declared in the project's own files, with its result's properties. */
  private function(checker: ts.TypeChecker, call: ts.CallExpression): Checked | null {
    const callee = bare(call.expression)
    let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(callee) ? callee.name : callee)
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    const decl = symbol?.declarations?.[0]
    if (!symbol || !decl || !this.inProject(decl)) return null
    let fn = this.functions.get(decl)
    if (!fn) {
      fn = { name: symbol.name, by: new Set(), properties: [], checked: new Set() }
      this.functions.set(decl, fn)
    }
    const result = checker.getTypeAtLocation(call)
    const type = checker.getAwaitedType(result) ?? result
    for (const p of checker.getPropertiesOfType(type)) {
      const decls = p.declarations ?? []
      if (decls.length === 0 || !decls.every((d) => this.inProject(d))) continue
      if (decls.some((d) => ts.isMethodSignature(d) || ts.isMethodDeclaration(d))) continue
      if (checker.getTypeOfSymbolAtLocation(p, call).getCallSignatures().length > 0) continue
      if (!fn.properties.includes(p.name)) fn.properties.push(p.name)
    }
    return fn
  }

  private inProject(node: ts.Node): boolean {
    const file = resolve(node.getSourceFile().fileName)
    return this.roots.some((r) => file.startsWith(r + sep)) && !file.split(sep).includes('node_modules')
  }
}

/** The expression without parentheses, await, casts or "!". */
function bare(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression
  return e
}
