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

interface Test {
  /** The test file's path. */
  file: string
  name: string
  tags: Set<string>
  cases: string[]
  assertions: Assertion[]
}

/**
 * The view of the Vitest and Jest test files in dir, under config's test
 * paths, for these criteria, in their order (VIEW-1 to FLAG-3). dir holds
 * the project's files. Ends with a newline.
 */
export function testView(dir: string, config: ProofConfig, criteria: Criterion[]): string {
  const root = resolve(dir)
  const files = listFiles(root)
    .filter((path) => TEST_FILE.test(path) && config.tests.paths.some((p) => matches(p, path)))
    .filter((path) => isTestFile(ts.createSourceFile(path, readFileSync(join(root, path), 'utf8'), ts.ScriptTarget.Latest, true)))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  if (files.length === 0) return 'What the tests check:\n\nNo Vitest or Jest tests to show.\n'

  const tests: Test[] = []
  const results = new Results(root)
  for (const [program, paths] of programs(root, files)) {
    const checker = program.getTypeChecker()
    for (const path of paths) {
      const source = program.getSourceFile(join(root, path))
      if (!source) continue
      for (const test of readTests(source, path)) {
        tests.push(test)
        for (const a of test.assertions) results.add(checker, a)
      }
    }
  }
  tests.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))

  const out = ['What the tests check:', '']
  for (const criterion of criteria) {
    out.push(`${criterion.id}: ${criterion.title}`)
    const named = tests.filter((t) => t.tags.has(criterion.id))
    if (named.length === 0) out.push('  ⚠ No test names this criterion.')
    for (const test of named) {
      out.push(test.assertions.length === 0 ? `  ⚠ ${test.name} (no assertion)` : `  ${test.name}`)
      out.push(...test.cases.map((c) => `    case ${c}`))
      out.push(...test.assertions.map((a) => `    ${weak(a) ? `⚠ ${show(a)} (checks almost nothing)` : show(a)}`))
    }
    out.push('')
  }
  const unchecked = results.unchecked()
  if (unchecked.length > 0) out.push('Results no test checks:', ...unchecked.map((u) => `  ⚠ ${u}`), '')
  return out.join('\n') + '\n'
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
function readTests(source: ts.SourceFile, file: string): Test[] {
  const helpers = new Map<string, ts.Node>()
  const findHelpers = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) helpers.set(node.name.text, node.body)
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isConst(node) && node.initializer) {
      const init = node.initializer
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) helpers.set(node.name.text, init.body)
    }
    ts.forEachChild(node, findHelpers)
  }
  findHelpers(source)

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
      tests.push({
        file,
        name: names.map(tidy).filter((n) => n !== '').join(' > '),
        tags: new Set(names.flatMap((n) => [...n.matchAll(TAG)].map((m) => m[1]!))),
        cases: kind.table && ts.isArrayLiteralExpression(kind.table) ? kind.table.elements.map((e) => collapse(e.getText())) : [],
        assertions: fn ? assertionsIn(fn.body, helpers) : [],
      })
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

/** The assertions made in body, in the order written, with those of the same file's helpers it calls where it calls them. */
function assertionsIn(body: ts.Node, helpers: Map<string, ts.Node>): Assertion[] {
  const consts = new Map<string, ts.Expression>()
  const findConsts = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isConst(node) && node.initializer && !consts.has(node.name.text)) {
      consts.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, findConsts)
  }
  findConsts(body)

  const found: Assertion[] = []
  const inside = new Set<string>()
  const walk = (node: ts.Node, mine: Map<string, ts.Expression>): void => {
    const a = assertionOf(node, mine)
    if (a) {
      found.push(a)
      return
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text
      const helper = helpers.get(name)
      if (helper && !inside.has(name)) {
        node.arguments.forEach((arg) => walk(arg, mine))
        inside.add(name)
        walk(helper, new Map())
        inside.delete(name)
        return
      }
    }
    ts.forEachChild(node, (child) => walk(child, mine))
  }
  walk(body, consts)
  return found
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

  /** Each project function with properties no assertion checks, as "name(): a, b", in order of name. */
  unchecked(): string[] {
    return [...this.functions.values()]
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
      fn = { name: symbol.name, properties: [], checked: new Set() }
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
