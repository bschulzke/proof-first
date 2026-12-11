#!/usr/bin/env node
// Sets a project up from this template: copies template/ into it, pins the
// shared checks to one commit of this repo, and merges the rules for agents
// into an existing CLAUDE.md. It never overwrites a file the project already
// has; it lists them instead, so you can merge them by hand.
//
//   node scripts/init.mjs <project-dir> --repo <owner/name> --ref <40-char sha> [--version <label>] [--default-branch <name>]
//
// Run it from a checkout of this repo at the commit you pin, so the files you
// copy match the checks they call.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const TEMPLATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'template')
const START = '<!-- proof-template:start -->'
const END = '<!-- proof-template:end -->'
const MERGED = new Set(['CLAUDE.md'])

/** Every file under a folder, as '/'-separated paths relative to it. */
export function listFiles(dir, prefix = '') {
  return fs
    .readdirSync(path.join(dir, prefix), { withFileTypes: true })
    .flatMap((e) => {
      const rel = prefix ? `${prefix}/${e.name}` : e.name
      return e.isDirectory() ? listFiles(dir, rel) : [rel]
    })
    .sort()
}

/** Fills in the placeholders that pin the shared checks. */
export function fill(text, { repo, ref, version, defaultBranch }) {
  let out = text.replaceAll('__TEMPLATE_REPO__', repo).replaceAll('__TEMPLATE_REF__', ref).replaceAll('__TEMPLATE_VERSION__', version)
  if (defaultBranch) out = out.replace(/"defaultBranch": "[^"]*"/, `"defaultBranch": "${defaultBranch}"`)
  return out
}

/** Adds the template's block to an existing CLAUDE.md, or replaces the block if it's already there. */
export function mergeBlock(existing, block) {
  const s = existing.indexOf(START)
  const e = existing.indexOf(END)
  if (s >= 0 && e > s) return existing.slice(0, s) + block.trim() + existing.slice(e + END.length)
  return `${existing.replace(/\s*$/, '')}\n\n${block.trim()}\n`
}

export function validateOptions(o) {
  const problems = []
  if (!/^[\w.-]+\/[\w.-]+$/.test(o.repo ?? '')) problems.push('--repo must be owner/name of this template repo.')
  if (!/^[0-9a-f]{40}$/.test(o.ref ?? '')) problems.push('--ref must be a full 40-character commit SHA, so the checks can’t change under you.')
  if (o.defaultBranch !== undefined && !/^[\w./-]+$/.test(o.defaultBranch)) problems.push('--default-branch must be a branch name.')
  return problems
}

/** Copies the template into dir. Returns what it wrote, merged and skipped. */
export function init(dir, options) {
  const opts = { version: options.version ?? options.ref.slice(0, 7), ...options }
  const result = { written: [], merged: [], skipped: [] }
  for (const rel of listFiles(TEMPLATE_DIR)) {
    const text = fill(fs.readFileSync(path.join(TEMPLATE_DIR, rel), 'utf8'), opts)
    const target = path.join(dir, rel)
    if (fs.existsSync(target)) {
      if (MERGED.has(rel)) {
        fs.writeFileSync(target, mergeBlock(fs.readFileSync(target, 'utf8'), text))
        result.merged.push(rel)
      } else {
        result.skipped.push(rel)
      }
      continue
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, text)
    result.written.push(rel)
  }
  return result
}

function detectDefaultBranch(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim()
      .replace(/^origin\//, '')
  } catch {
    return undefined
  }
}

function main(argv) {
  const [dir, ...rest] = argv
  const o = {}
  for (let i = 0; i < rest.length; i += 2) o[rest[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase())] = rest[i + 1]
  const problems = !dir ? ['Name the project folder first.'] : validateOptions(o)
  if (problems.length) {
    console.error(['Usage: node scripts/init.mjs <project-dir> --repo <owner/name> --ref <sha> [--version <label>] [--default-branch <name>]', ...problems].join('\n'))
    return 2
  }
  o.defaultBranch ??= detectDefaultBranch(dir)
  const r = init(dir, o)
  const list = (title, items) => (items.length ? [title, ...items.map((f) => `  ${f}`)] : [])
  console.log(
    [
      ...list('Wrote:', r.written),
      ...list('Merged the rules for agents into:', r.merged),
      ...list('Already there, left alone (merge by hand):', r.skipped),
      '',
      'Next: fill in proof.config.json (which tests the owner approves, extra protected paths),',
      'describe the tests’ interface in docs/verification.md, and make "Verification guard" and',
      '"Adversary report" required checks on the default branch.',
    ].join('\n'),
  )
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2))
