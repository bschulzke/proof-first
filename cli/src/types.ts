// The contract the checks are built against. Tests compile against these
// types, so changing them is a change to what was approved.

export interface ProofConfig {
  /** Folder of criteria files (Markdown). Ends with "/". */
  criteria: string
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
  /** Paths that aren't app code. A change touching only these skips the test runs. */
  exemptPaths: string[]
  /** SSH public keys allowed to sign approval commits, one key per entry. */
  approvers: string[]
  /** Fixed checks that need no model, each run on a copy of head and passing when its command exits 0 (GATE-1). */
  gates: Gate[]
  mutation: {
    /** Shell command that runs mutation testing. */
    command: string
    /** Where the command writes its mutation-testing-elements JSON report. */
    report: string
    /** Lowest passing score, in percent. */
    threshold: number
  } | null
}

/** One fixed check (GATE-1). */
export interface Gate {
  /** Its name, unique among the gates, as findings name it. */
  name: string
  /** Shell command run from the root of a copy of the commit. Exit 0 passes. */
  command: string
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

export type CheckName = 'approval' | 'red' | 'green' | 'gates' | 'mutation'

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

/** The roles the loop runs as agent sessions. */
export type Role = 'test-writer' | 'cheater' | 'implementer' | 'reviewer'

/** Claude Code's permission modes (PERM-1). */
export const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'] as const
export type PermissionMode = (typeof PERMISSION_MODES)[number]

/** One agent session the loop asks an adapter to run. */
export interface Session {
  role: Role
  /** The folder the session works in. */
  dir: string
  /** The role's skill, the text of skills/<role>.md in the proof-first package. */
  skill: string
  /** What this session is asked to do. */
  task: string
  /** Where the session writes its report. Outside dir. */
  report: string
  /** The permission mode the session runs with (PERM-1). */
  permissionMode: PermissionMode
  /** The project's test command, from the settings at the start commit, which the session may run. */
  testCommand: string
}

/** What a session left to say how it ended, as far as the adapter can tell (ADAPT-1). */
export interface SessionEnd {
  /** The session's last message. */
  message?: string
  /** Each tool use that was refused, one line each. */
  refused?: string[]
}

/** Runs agent sessions for the loop. */
export interface AgentAdapter {
  /** Resolves when the session has ended. Rejects, naming the role, when it can't run or fails. */
  run(session: Session): Promise<SessionEnd | void>
}

/** Where a command runs and writes. */
export interface Io {
  cwd: string
  stdout: (text: string) => void
  stderr: (text: string) => void
  /** The terminal proof-first runs in, when it runs in one (TERM-1). */
  terminal?: Terminal
}

/** The developer's terminal (TERM-1). */
export interface Terminal {
  /**
   * Shows the question with its choices, the highlight starting on initial,
   * and resolves to the index of the choice picked, or null when the
   * developer cancels or input ends.
   */
  choose(question: string, choices: string[], initial: number): Promise<number | null>
  /**
   * Starts the spinner that shows while proof-first works without printing
   * (BUSY-1). Returns the function that stops it and erases it.
   */
  busy(): () => void
}

/** The parts of the running process that proof-first's Io comes from (TERM-1). */
export interface ProcessStreams {
  cwd(): string
  stdin: NodeJS.ReadableStream & { isTTY?: boolean }
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream & { isTTY?: boolean }
}
