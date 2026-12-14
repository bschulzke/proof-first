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
  /** The names it can show as what they're set to (VIEW-2, VIEW-7). */
  env: Env
}

/** What a name stands for where it's used: the expression it's set to, in the names of the place that sets it. */
interface Binding {
  node: ts.Expression
  env: Env
}
type Env = Map<string, Binding>

/** A line of the view, with its indent. */
type Line = [number, string]

/** What a test's or helper's body does: its steps (VIEW-8), the assertions it makes itself, and the project functions it calls. */
interface Steps {
  lines: Line[]
  assertions: Assertion[]
  calls: Set<ts.Node>
}

/** A project function a test reaches, as listed under "Helpers the tests use:" (VIEW-5). */
interface Helper {
  file: string
  /** Where it's declared in its file. */
  at: number
  /** Its name, after its object's or class's for a method. */
  name: string
  /** Its name with its parameters, as listed. */
  heading: string
  /** Its text, whitespace collapsed, to tell whether it changed (VIEW-6). */
  text: string
  steps: Steps
  /** Whether it, or a helper it calls, makes an assertion. */
  asserts: boolean
}

interface Test {
  /** The test file's path. */
  file: string
  name: string
  tags: Set<string>
  /** Every assertion, in the test and in the helpers it reaches. */
  assertions: Assertion[]
  /** Every project function it reaches, directly or through others. */
  helpers: Helper[]
  /** What tells this test apart from the one at the last commit: its file, name and text, and the helpers it reaches in the test paths (VIEW-4). */
  print: string
  /** The lines under its name, each with its indent: its cases, then its steps. */
  lines: Line[]
}

interface Project {
  tests: Test[]
  results: Results
  /** Each test file's setup outside its tests, line by line (VIEW-9). */
  setup: Map<string, string[]>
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
      out.push(...(mark === '~ ' ? marked(earlier[0]!.lines, test.lines) : unmarked(test.lines)))
    }
    const gone = new Set(prior.filter((t) => !named.some((n) => same(n, t))).map((t) => t.name))
    out.push(...[...gone].map((name) => `  - ${name} (removed)`))
    out.push('')
  }

  // VIEW-9: setup outside the tests, for each file with a test shown.
  const files = [...new Set([...showing].map((t) => t.file))].sort().filter((f) => (now.setup.get(f) ?? []).length > 0)
  if (files.length > 0) out.push('Set up outside the tests:', ...files.flatMap((f) => [`  ${f}`, ...now.setup.get(f)!.map((l) => `    ${l}`), '']))

  // VIEW-5: each helper the tests shown reach that makes an assertion, once; VIEW-6: marked against the last commit.
  const key = (h: Helper) => `${h.file}\0${h.name}`
  const listed = new Map<string, Helper>()
  for (const t of showing) for (const h of t.helpers) if (h.asserts) listed.set(key(h), h)
  const old = new Map(then.flatMap((t) => t.helpers).map((h) => [key(h), h] as const))
  const marks = before !== undefined && before.dir !== null
  if (listed.size > 0) out.push('Helpers the tests use:')
  for (const h of [...listed.values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.at - b.at))) {
    const was = old.get(key(h))
    const mark = !marks ? '' : !was ? '+ ' : was.text === h.text ? '' : '~ '
    out.push(`  ${mark}${h.heading} in ${h.file}`, ...(mark === '~ ' ? marked(was!.steps.lines, h.steps.lines) : unmarked(h.steps.lines)), '')
  }

  const unchecked = results.unchecked([...showing].flatMap((t) => t.assertions))
  if (unchecked.length > 0) out.push('Results no test checks:', ...unchecked.map((u) => `  ⚠ ${u}`), '')
  return out.join('\n') + '\n'
}

const unmarked = (lines: Line[]) => lines.map(([indent, text]) => `${' '.repeat(indent)}${text}`)

/** The lines now, with the lines dropped since before: each marked "+ " or "- " after its indent where it differs (VIEW-6). */
function marked(before: Line[], now: Line[]): string[] {
  const key = ([indent, text]: Line) => `${indent}\0${text}`
  const byKey = new Map([...before, ...now].map((l) => [key(l), l] as const))
  return diff(before.map(key), now.map(key)).map(([m, k]) => {
    const [indent, text] = byKey.get(k)!
    return `${' '.repeat(indent)}${m === '' ? '' : `${m} `}${text}`
  })
}

/** Every test in the project's test files, by file, what they check of results, and each file's setup; or null with no test file. */
function readProject(dir: string, config: ProofConfig): Project | null {
  const root = resolve(dir)
  const files = listFiles(root)
    .filter((path) => TEST_FILE.test(path) && config.tests.paths.some((p) => matches(p, path)))
    .filter((path) => isTestFile(ts.createSourceFile(path, readFileSync(join(root, path), 'utf8'), ts.ScriptTarget.Latest, true)))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  if (files.length === 0) return null

  const tests: Test[] = []
  const setup = new Map<string, string[]>()
  const results = new Results(root, config)
  for (const [program, paths] of programs(root, files)) {
    const checker = program.getTypeChecker()
    const helpers = new Helpers(checker, root, config)
    for (const path of paths) {
      const source = program.getSourceFile(join(root, path))
      if (!source) continue
      setup.set(path, setupOf(source))
      for (const test of readTests(source, path, helpers)) {
        tests.push(test)
        for (const a of test.assertions) results.add(checker, a)
      }
    }
  }
  tests.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { tests, results, setup }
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

/** The function a describe, it or test call runs. */
function bodyFn(call: ts.CallExpression): ts.ArrowFunction | ts.FunctionExpression | undefined {
  return call.arguments.slice(1).filter((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)).pop() as ts.ArrowFunction | ts.FunctionExpression | undefined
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
      const fn = bodyFn(node)
      if (kind.kind === 'describe') {
        if (fn) visit(fn.body, names)
        return
      }
      const name = names.map(tidy).filter((n) => n !== '').join(' > ')
      const steps = fn ? stepsOf(fn.body, new Map(), helpers) : { lines: [], assertions: [], calls: new Set<ts.Node>() }
      const reached = new Set<ts.Node>()
      for (const c of steps.calls) [c, ...helpers.reached(c)].forEach((h) => reached.add(h))
      const reachedHelpers = [...reached].map((h) => helpers.info(h))
      const cases = kind.table && ts.isArrayLiteralExpression(kind.table) ? kind.table.elements.map((e) => collapse(e.getText())) : []
      tests.push({
        file,
        name,
        tags: new Set(names.flatMap((n) => [...n.matchAll(TAG)].map((m) => m[1]!))),
        assertions: [...steps.assertions, ...reachedHelpers.flatMap((h) => h.steps.assertions)],
        helpers: reachedHelpers,
        print: [file, name, collapse(node.getText()), ...helpers.prints(reached)].join('\0'),
        lines: [...cases.map((c): Line => [4, `case ${c}`]), ...steps.lines],
      })
      return
    }
    ts.forEachChild(node, (child) => visit(child, describes))
  }
  visit(source, [])
  return tests
}

/** VIEW-9: what a test file runs outside its tests, at its top level or directly inside a describe, line by line as written. */
function setupOf(source: ts.SourceFile): string[] {
  const lines: string[] = []
  const visit = (statements: readonly ts.Statement[]): void => {
    for (const s of statements) {
      if (
        ts.isImportDeclaration(s) ||
        ts.isImportEqualsDeclaration(s) ||
        ts.isTypeAliasDeclaration(s) ||
        ts.isInterfaceDeclaration(s) ||
        ts.isFunctionDeclaration(s) ||
        ts.isClassDeclaration(s) ||
        ts.isEmptyStatement(s) ||
        (ts.isVariableStatement(s) && s.declarationList.declarations.every((d) => d.initializer && isFunction(d.initializer)))
      ) {
        continue
      }
      const kind = ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) ? kindOf(s.expression) : null
      if (kind && ts.isExpressionStatement(s) && ts.isCallExpression(s.expression)) {
        const fn = bodyFn(s.expression)
        if (kind.kind === 'describe' && !kind.skipped && fn && ts.isBlock(fn.body)) visit(fn.body.statements)
        continue
      }
      if (holdsTests(s)) continue
      const indent = source.getLineAndCharacterOfPosition(s.getStart()).character
      for (const l of s.getText().split(/\r?\n/)) {
        if (l.trim() !== '') lines.push(l.replace(new RegExp(`^[ \\t]{0,${indent}}`), '').trimEnd())
      }
    }
  }
  visit(source.statements)
  return lines
}

/** Whether a statement makes describe or test calls, like a loop that makes a test for each element. */
function holdsTests(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && kindOf(node)) return true
  return ts.forEachChild(node, holdsTests) ?? false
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

/** VIEW-7: binds the names of a declaration, a plain name or one taken apart, to what it's set to, where that's written. */
function bind(name: ts.BindingName, value: ts.Expression, from: Env, into: Env): void {
  if (ts.isIdentifier(name)) {
    into.set(name.text, { node: value, env: from })
    return
  }
  const found = resolved(value, from)
  if (!found) return
  if (ts.isArrayBindingPattern(name) && ts.isArrayLiteralExpression(found.node)) {
    name.elements.forEach((el, i) => {
      const item = (found.node as ts.ArrayLiteralExpression).elements[i]
      if (ts.isBindingElement(el) && !el.dotDotDotToken && item && !ts.isSpreadElement(item) && !ts.isOmittedExpression(item)) bind(el.name, item, found.env, into)
    })
  } else if (ts.isObjectBindingPattern(name) && ts.isObjectLiteralExpression(found.node)) {
    for (const el of name.elements) {
      const key = el.propertyName ?? el.name
      if (el.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) continue
      const prop = found.node.properties.find((p) => ts.isPropertyAssignment(p) && p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === key.text)
      if (prop && ts.isPropertyAssignment(prop)) bind(el.name, prop.initializer, found.env, into)
    }
  }
}

/** The plain names a declaration declares, taken apart or not. */
function namesIn(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((el) => (ts.isBindingElement(el) ? namesIn(el.name) : []))
}

/** Whether an expression holds a value only known when the tests run: a call, await or new, outside any function in it (VIEW-7). */
function runsSomething(node: ts.Node): boolean {
  if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isAwaitExpression(node) || ts.isTaggedTemplateExpression(node)) return true
  if (isFunction(node)) return false
  return ts.forEachChild(node, runsSomething) ?? false
}

/** VIEW-7: sets in env the names a declaration shows as what they're set to, and says whether it needs no step of its own. */
function declare(d: ts.VariableDeclaration, env: Env): boolean {
  const names = namesIn(d.name)
  names.forEach((n) => env.delete(n))
  if (!isConst(d) || !d.initializer) return false
  if (isFunction(d.initializer)) return true
  if (runsSomething(d.initializer)) return false
  const trial: Env = new Map(env)
  bind(d.name, d.initializer, env, trial)
  const shown = names.every((n) => {
    const b = trial.get(n)
    return b !== undefined && render(b.node, b.env).length <= LONGEST
  })
  if (shown) names.forEach((n) => env.set(n, trial.get(n)!))
  return shown
}

/** The expression a value comes to, following names and parts of lists and objects written out, with the names it's written in. */
function resolved(value: ts.Expression, env: Env, seen = new Set<Binding>()): Binding | null {
  const e = bare(value)
  if (ts.isIdentifier(e)) {
    const b = env.get(e.text)
    if (!b || seen.has(b)) return null
    return resolved(b.node, b.env, new Set([...seen, b]))
  }
  const part = partOf(e, env, seen)
  if (part) return resolved(part.node, part.env, seen) ?? part
  return { node: e, env }
}

/** For `x.name` or `x[0]` where x is an object or list written out: that property or element, or null. */
function partOf(e: ts.Expression, env: Env, seen = new Set<Binding>()): Binding | null {
  if (!ts.isPropertyAccessExpression(e) && !ts.isElementAccessExpression(e)) return null
  if (e.questionDotToken) return null
  const whole = resolved(e.expression, env, seen)
  if (!whole) return null
  const of = whole.node
  if (ts.isPropertyAccessExpression(e) && ts.isObjectLiteralExpression(of)) {
    const props = of.properties.filter((p) => p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === e.name.text)
    const prop = props[props.length - 1]
    if (props.length !== 1 || of.properties.some((p) => ts.isSpreadAssignment(p)) || !prop) return null
    if (ts.isPropertyAssignment(prop)) return { node: prop.initializer, env: whole.env }
    if (ts.isShorthandPropertyAssignment(prop)) return { node: prop.name, env: whole.env }
    return null
  }
  if (ts.isElementAccessExpression(e) && ts.isNumericLiteral(e.argumentExpression) && ts.isArrayLiteralExpression(of)) {
    if (of.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) return null
    const item = of.elements[Number(e.argumentExpression.text)]
    return item ? { node: item, env: whole.env } : null
  }
  return null
}

/** The elements of a list written out, like [1, 2], with the names they're written in, or null. */
function written(value: ts.Expression, env: Env): { items: ts.Expression[]; env: Env } | null {
  const found = resolved(value, env)
  if (!found || !ts.isArrayLiteralExpression(found.node)) return null
  if (found.node.elements.some((e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e))) return null
  return { items: [...found.node.elements], env: found.env }
}

// ---- The steps of a test or helper (VIEW-8) -----------------------------------

/** The steps of a test's or helper's body, in the order written, indented four spaces. */
function stepsOf(body: ts.Node, env: Env, helpers: Helpers): Steps {
  const out: Steps = { lines: [], assertions: [], calls: new Set() }
  addStep(body, env, 4, helpers, out)
  return out
}

/** A loop over a list written out: `for (const x of [1, 2])` or `[1, 2].forEach((x) => …)`, or null. */
function loopOver(s: ts.Node, env: Env): { name: ts.BindingName | undefined; list: { items: ts.Expression[]; env: Env }; body: ts.Node } | null {
  if (ts.isForOfStatement(s) && ts.isVariableDeclarationList(s.initializer) && s.initializer.declarations.length === 1) {
    const list = written(s.expression, env)
    return list && { name: s.initializer.declarations[0]!.name, list, body: s.statement }
  }
  const e = ts.isExpressionStatement(s) ? s.expression : s
  if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression) || e.expression.name.text !== 'forEach') return null
  const fn = e.arguments[0]
  if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return null
  const list = written(e.expression.expression, env)
  return list && { name: fn.parameters[0]?.name, list, body: fn.body }
}

/** Adds a statement's lines, or an expression's when a function's body is one, to out. */
function addStep(s: ts.Node, env: Env, indent: number, helpers: Helpers, out: Steps): void {
  if (ts.isEmptyStatement(s) || ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) return
  if (ts.isBlock(s)) {
    const inner: Env = new Map(env)
    for (const st of s.statements) addStep(st, inner, indent, helpers, out)
    return
  }
  const loop = loopOver(s, env)
  if (loop) {
    for (const item of loop.list.items) {
      const inner: Env = new Map(env)
      if (loop.name) bind(loop.name, item, loop.list.env, inner)
      addStep(loop.body, inner, indent, helpers, out)
    }
    return
  }
  const nested = (part: ts.Node, header: string | null) => {
    if (header !== null) out.lines.push([indent, header])
    addStep(part, new Map(env), indent + 2, helpers, out)
  }
  if (ts.isIfStatement(s)) {
    found(s.expression, env, helpers, out.calls)
    nested(s.thenStatement, headerOf(s, s.thenStatement, env))
    if (s.elseStatement) nested(s.elseStatement, 'else')
    return
  }
  if (ts.isForStatement(s) || ts.isForOfStatement(s) || ts.isForInStatement(s) || ts.isWhileStatement(s)) {
    ts.forEachChild(s, (c) => (c === s.statement ? undefined : found(c, env, helpers, out.calls)))
    nested(s.statement, headerOf(s, s.statement, env))
    return
  }
  if (ts.isTryStatement(s)) {
    nested(s.tryBlock, 'try')
    if (s.catchClause) nested(s.catchClause.block, headerOf(s.catchClause, s.catchClause.block, env))
    if (s.finallyBlock) nested(s.finallyBlock, 'finally')
    return
  }
  if (ts.isVariableStatement(s) && s.declarationList.declarations.map((d) => declare(d, env)).every(Boolean)) return
  // Any other statement: the assertions it makes, in functions written inside it too, or else the statement as written.
  const assertions = found(s, env, helpers, out.calls)
  out.assertions.push(...assertions)
  if (assertions.length > 0) out.lines.push(...assertions.map((a): Line => [indent, line(a)]))
  else out.lines.push([indent, render(s, env).replace(/^;+\s*|\s*;+$/g, '')])
}

/** The part of a statement before the statements it holds, like `if (ready)`, with its names shown as VIEW-7 says. */
function headerOf(s: ts.Node, inner: ts.Node, env: Env): string {
  return collapse(substituted(s, env, new Set(), inner.getStart()))
}

/** The assertions in node, in the order written, in functions written inside it too; adds the project functions it calls to calls. */
function found(node: ts.Node, env: Env, helpers: Helpers, calls: Set<ts.Node>): Assertion[] {
  const assertions: Assertion[] = []
  const visit = (n: ts.Node, env: Env): void => {
    const a = assertionOf(n, env)
    if (a) assertions.push(a)
    if (ts.isCallExpression(n)) {
      const helper = helpers.of(n)
      if (helper) calls.add(helper)
    }
    if (ts.isFunctionLike(n)) {
      // A function's own parameters aren't the names outside it.
      const inner: Env = new Map(env)
      n.parameters.forEach((p) => namesIn(p.name).forEach((name) => inner.delete(name)))
      ts.forEachChild(n, (c) => visit(c, inner))
    } else ts.forEachChild(n, (c) => visit(c, env))
  }
  visit(node, env)
  return assertions
}

/** The project's own functions that tests call, what each does and the helpers each reaches (VIEW-5). */
class Helpers {
  private readonly roots: string[]
  private readonly known = new Map<ts.Node, Set<ts.Node>>()
  private readonly infos = new Map<ts.Node, Helper>()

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

  /** Every helper a helper calls, directly or through others. */
  reached(helper: ts.Node): Set<ts.Node> {
    const known = this.known.get(helper)
    if (known) return known
    const found = new Set<ts.Node>()
    this.known.set(helper, found)
    const look = (node: ts.Node): void => {
      const inner = ts.isCallExpression(node) ? this.of(node) : null
      if (inner && inner !== helper && !found.has(inner)) {
        found.add(inner)
        this.reached(inner).forEach((h) => found.add(h))
      }
      ts.forEachChild(node, look)
    }
    look(bodyOf(helper)!)
    return found
  }

  /** A helper as listed: where it is, its name and parameters, and its steps, with its parameters as their names. */
  info(helper: ts.Node): Helper {
    let info = this.infos.get(helper)
    if (!info) {
      const fn = functionOf(helper)!
      const name = helperName(helper)
      const params = fn.parameters
        .filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this'))
        .map((p) => `${p.dotDotDotToken ? '...' : ''}${p.name.getText()}${p.initializer ? ` = ${p.initializer.getText()}` : ''}`)
      const steps = stepsOf(fn.body!, new Map(), this)
      info = { file: this.path(helper)!, at: helper.getStart(), name, heading: collapse(`${name}(${params.join(', ')})`), text: collapse(helper.getText()), steps, asserts: false }
      this.infos.set(helper, info)
      info.asserts = steps.assertions.length > 0 || [...this.reached(helper)].some((h) => this.info(h).steps.assertions.length > 0)
    }
    return info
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
    return relativePath(this.roots, node)
  }

  private inProject(node: ts.Node): boolean {
    const source = node.getSourceFile()
    return this.path(node) !== null && !source.isDeclarationFile && !resolve(source.fileName).split(sep).includes('node_modules')
  }
}

/** A node's file as a path under one of these roots, with "/", or null outside them. */
function relativePath(roots: string[], node: ts.Node): string | null {
  const file = resolve(node.getSourceFile().fileName)
  for (const r of roots) if (file.startsWith(r + sep)) return file.slice(r.length + 1).split(sep).join('/')
  return null
}

/** A helper's name: a method's after its class's or object's and a dot (VIEW-5). */
function helperName(decl: ts.Node): string {
  const own = (decl as ts.NamedDeclaration).name?.getText() ?? ''
  const holder = decl.parent
  if (ts.isClassLike(holder)) return holder.name ? `${holder.name.text}.${own}` : own
  if (ts.isObjectLiteralExpression(holder)) {
    const set = holder.parent
    if ((ts.isVariableDeclaration(set) || ts.isPropertyAssignment(set)) && set.initializer === holder) return `${helperName(set)}.${own}`
  }
  return own
}

/** The function a declaration declares: a function, a method, or a const or property set to one. */
type Fn = ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression
function functionOf(decl: ts.Node): Fn | null {
  if ((ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) && decl.body) return decl
  if ((ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl)) && decl.initializer) {
    const init = decl.initializer
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init
  }
  return null
}

/** The body of a function, method or const set to one, or null. */
function bodyOf(decl: ts.Node): ts.Node | null {
  return functionOf(decl)?.body ?? null
}

/** The assertion this call ends, like expect(x).not.toBe(y), or null. */
function assertionOf(node: ts.Node, env: Env): Assertion | null {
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
  return { subject, modifiers, matcher, args: node.arguments, env }
}

// ---- Showing an assertion ----------------------------------------------------

/** An assertion's line, flagged when it checks almost nothing (FLAG-2). */
function line(a: Assertion): string {
  return weak(a) ? `⚠ ${show(a)} (checks almost nothing)` : show(a)
}

function show(a: Assertion): string {
  const args = a.args.map((arg) => render(arg, a.env)).join(', ')
  return [render(a.subject, a.env), ...a.modifiers, a.matcher, args].filter((p) => p !== '').join(' ')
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

/** The longest a name's value may be to be shown in its place (VIEW-7). */
const LONGEST = 80

/** The node as written, its whitespace collapsed, with each name shown as what it's set to where that's written and short enough (VIEW-2, VIEW-7). */
function render(node: ts.Node, env: Env): string {
  return collapse(substituted(node, env, new Set()))
}

/** The node's text up to `to`, with names swapped for what they stand for and comments left out. */
function substituted(node: ts.Node, env: Env, seen: Set<Binding>, to = node.getEnd()): string {
  const text = node.getSourceFile().text
  const swaps: { start: number; end: number; text: string }[] = []
  const visit = (n: ts.Node): void => {
    if (n.getStart() >= to) return
    const b = ts.isIdentifier(n) && isValueUse(n) ? env.get(n.text) : isPart(n) ? partOf(n, env, seen) ?? undefined : undefined
    if (b && !seen.has(b) && !isFunction(b.node)) {
      const inner = collapse(substituted(b.node, b.env, new Set([...seen, b])))
      if (inner.length <= LONGEST && n.getEnd() <= to) {
        swaps.push({ start: n.getStart(), end: n.getEnd(), text: needsParens(b.node, n as ts.Expression) ? `(${inner})` : inner })
        return
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  const notes = comments(node)
  const raw = (from: number, until: number) => {
    let kept = ''
    for (const [start, end] of notes) {
      if (end <= from || start >= until) continue
      kept += text.slice(from, start)
      from = end
    }
    return kept + text.slice(from, until)
  }
  let out = ''
  let at = node.getStart()
  for (const s of swaps) {
    out += raw(at, s.start) + s.text
    at = s.end
  }
  return out + raw(at, to)
}

/** Where the comments inside a node are, in order. */
function comments(node: ts.Node): [number, number][] {
  const text = node.getSourceFile().text
  const found: [number, number][] = []
  const visit = (n: ts.Node): void => {
    if (ts.isJSDoc(n)) return
    if (n !== node) for (const c of ts.getLeadingCommentRanges(text, n.pos) ?? []) if (c.pos >= node.getStart()) found.push([c.pos, c.end])
    n.getChildren().forEach(visit)
  }
  visit(node)
  return [...new Map(found.map((c) => [c[0], c] as const)).values()].sort((a, b) => a[0] - b[0])
}

/** `x.name` or `x[0]` used as a value, not called and not assigned to. */
function isPart(n: ts.Node): n is ts.PropertyAccessExpression | ts.ElementAccessExpression {
  if (!ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) return false
  const p = n.parent
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === n) return false
  if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return false
  return true
}

function isFunction(n: ts.Node): boolean {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n)
}

function isValueUse(id: ts.Identifier): boolean {
  const p = id.parent
  if ((ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p)) && p.name === id) return false
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p)) && p.name === id) return false
  return !ts.isShorthandPropertyAssignment(p) && !ts.isTypeReferenceNode(p) && !ts.isQualifiedName(p)
}

/** A value put in a name's place needs parentheses unless it's a simple expression or stands alone where it goes. */
function needsParens(value: ts.Expression, use: ts.Expression): boolean {
  const simple =
    ts.isIdentifier(value) ||
    ts.isCallExpression(value) ||
    ts.isPropertyAccessExpression(value) ||
    ts.isElementAccessExpression(value) ||
    ts.isParenthesizedExpression(value) ||
    ts.isArrayLiteralExpression(value) ||
    ts.isObjectLiteralExpression(value) ||
    ts.isStringLiteralLike(value) ||
    ts.isNumericLiteral(value) ||
    ts.isTemplateExpression(value) ||
    ts.isNewExpression(value) ||
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    value.kind === ts.SyntaxKind.NullKeyword
  if (simple) return false
  const p = use.parent
  const alone =
    ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression !== use) ||
    ts.isArrayLiteralExpression(p) ||
    (ts.isPropertyAssignment(p) && p.initializer === use) ||
    ts.isParenthesizedExpression(p) ||
    ts.isTemplateSpan(p) ||
    ts.isSpreadElement(p) ||
    (ts.isVariableDeclaration(p) && p.initializer === use)
  return !alone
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

  constructor(
    root: string,
    private readonly config: ProofConfig,
  ) {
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
    if (!symbol || !decl || !this.inProject(decl) || this.inTests(decl)) return null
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

  /** Declared in the test paths, like a test's own helper or fixture. */
  private inTests(node: ts.Node): boolean {
    const path = relativePath(this.roots, node)
    return path !== null && this.config.tests.paths.some((p) => matches(p, path))
  }
}

/** The expression without parentheses, await, casts or "!". */
function bare(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression
  return e
}
