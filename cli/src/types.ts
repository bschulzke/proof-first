// The contract the checks are built against. Tests compile against these
// types, so changing them is a change to what was approved.

export interface ProofConfig {
  /** Folder of criteria files (Markdown). Ends with "/". */
  criteria: string
  /** Folder of cheat patches, one subfolder per criterion ID. Ends with "/". */
  cheats: string
  /** How many cheats each criterion needs. */
  cheatsPerCriterion: number
  tests: {
    /** Test files and folders. A path ending in "/" covers everything under it. */
    paths: string[]
    /** Shell command that runs the tests and writes JUnit XML to $PROOF_FIRST_JUNIT. */
    command: string
  }
  red: {
    /** Failure types that count as failing for the right reason. */
    failureTypes: string[]
    /** Text that stubs throw. A failure whose message contains it counts as right. */
    stubMarker: string
  }
  /** More protected files, such as contract types and the mutation tool's settings. */
  protectedPaths: string[]
  /** SSH public keys allowed to sign approval commits, one key per entry. */
  approvers: string[]
  mutation: {
    /** Shell command that runs mutation testing. */
    command: string
    /** Where the command writes its mutation-testing-elements JSON report. */
    report: string
    /** Lowest passing score, in percent. */
    threshold: number
  } | null
}

export interface SourceFile {
  path: string
  content: string | Uint8Array
}

export interface Criterion {
  id: string
  title: string
  description: string
  /** The criteria file it came from. */
  file: string
}

export type TestStatus = 'passed' | 'failed' | 'errored' | 'skipped'

export interface TestResult {
  name: string
  status: TestStatus
  /** The failure's or error's type attribute, when there is one. */
  type?: string
  /** The failure's or error's message attribute, when there is one. */
  message?: string
}

export interface Finding {
  /** The criterion ID this finding breaks, such as "RED-1". */
  rule: string
  message: string
}

export interface Cheat {
  /** The folder name directly under the cheats folder. */
  criterion: string
  /** Path of the patch from the repository root. */
  path: string
}

/** What happened when a cheat was tried. */
export type CheatRun =
  | { applied: false }
  | { applied: true; protectedTouched: string[]; results: TestResult[] }

export type CheckName = 'approval' | 'red' | 'cheats' | 'green' | 'mutation'

export interface CheckReport {
  findings: Finding[]
  /** Checks that didn't run, with why. */
  skipped: { check: CheckName; reason: string }[]
  /** Things the developer should know that aren't findings. */
  notes: string[]
}

export interface MutationResult {
  findings: Finding[]
  /** True when no changed file appears in the report. */
  skipped: boolean
  /** Percent caught among counted mutants in changed files; null when none counted. */
  score: number | null
}
