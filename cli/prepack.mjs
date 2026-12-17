// Runs before npm pack and npm publish (PKG-1 to PKG-3): refuses a checkout
// with uncommitted changes, builds dist/ fresh, and records the commit packed.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = dirname(fileURLToPath(import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd: cli, encoding: 'utf8' })

function fail(message) {
  console.error(`proof-first: ${message}`)
  process.exit(1)
}

let changes
try {
  changes = git('status', '--porcelain', '--untracked-files=all')
} catch {
  fail("can't pack outside a git checkout of proof-first: there'd be no commit to pin for CI")
}
if (changes.trim() !== '') {
  const files = changes.trimEnd().split('\n').map((line) => `  ${line.slice(3)}`)
  fail(`commit these changes before packing, so the pinned commit holds the code the package ships:\n${files.join('\n')}`)
}

const commit = git('rev-parse', 'HEAD').trim()
rmSync(join(cli, 'dist'), { recursive: true, force: true })
execFileSync('npm', ['run', '--silent', 'build'], { cwd: cli, stdio: 'inherit' })
mkdirSync(join(cli, 'dist'), { recursive: true })
writeFileSync(join(cli, 'dist', 'packed-commit'), `${commit}\n`)
