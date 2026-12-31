/**
 * Cross-platform command resolution and safe Windows `.cmd`/`.bat` invocation.
 *
 * On Windows, Node.js `spawn`/`spawnSync`/`execFile` without a shell cannot execute `.cmd` or `.bat`
 * shims (returning `ENOENT` for bare names like `npm` or `EINVAL` for direct `.cmd` paths on Node 22+),
 * while naive `{ shell: true }` breaks paths containing spaces and introduces `cmd.exe` metacharacter
 * injection. This module resolves `PATHEXT` executables explicitly and invokes `.cmd`/`.bat` shims via
 * `ComSpec /d /s /c` with `windowsVerbatimArguments: true` and double-escaped batch quoting.
 */
import {
  spawnSync,
  type SpawnSyncOptions,
  type SpawnSyncOptionsWithBufferEncoding,
  type SpawnSyncOptionsWithStringEncoding,
  type SpawnSyncReturns,
} from "node:child_process"
import { statSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

/** Default Windows runnable executable extensions in precedence order when `PATHEXT` is absent. */
export const WIN32_DEFAULT_PATHEXT = [".com", ".exe", ".bat", ".cmd"] as const

const WIN32_RUNNABLE_EXTENSIONS: ReadonlySet<string> = new Set(WIN32_DEFAULT_PATHEXT)
const WIN32_BATCH_EXTENSIONS: ReadonlySet<string> = new Set([".bat", ".cmd"])
const WIN32_DRIVE_PREFIX_RE = /^[A-Za-z]:/
const WIN32_ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/
const CMD_UNESCAPABLE_CONTROL_RE = /[\r\n\0]/
const CMD_COMMAND_META_RE = /([()%!^"<>&|;,= ])/g
const CMD_ARG_META_RE = /([()%!^"<>&|])/g

/** Prepared arguments and Windows flags ready for `spawn`, `spawnSync`, or `execFile`. */
export interface PreparedCommandInvocation {
  readonly command: string
  readonly args: readonly string[]
  readonly windowsVerbatimArguments: boolean
  readonly windowsHide: boolean
}

/** Options controlling command resolution and platform selection (injectable for tests). */
export interface PrepareCommandOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly cwd?: string
  readonly platform?: NodeJS.Platform
}

function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const direct = env[key]
  if (typeof direct === "string") return direct
  const target = key.toLowerCase()
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target && typeof v === "string") return v
  }
  return undefined
}

function isRegularFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile()
  } catch {
    return false
  }
}

function hasPathSeparator(file: string): boolean {
  return file.includes("/") || file.includes("\\") || WIN32_DRIVE_PREFIX_RE.test(file)
}

function isAbsoluteAnyPlatform(file: string): boolean {
  return WIN32_ABS_PATH_RE.test(file)
}

function hasRunnableWin32Extension(file: string): boolean {
  const lower = file.toLowerCase()
  for (const ext of WIN32_RUNNABLE_EXTENSIONS) {
    if (lower.endsWith(ext)) return true
  }
  return false
}

function isWindowsBatchFile(file: string): boolean {
  const lower = file.toLowerCase()
  for (const ext of WIN32_BATCH_EXTENSIONS) {
    if (lower.endsWith(ext)) return true
  }
  return false
}

function parseWin32PathExt(env: NodeJS.ProcessEnv): readonly string[] {
  const raw = readEnvCaseInsensitive(env, "PATHEXT")?.trim()
  if (!raw) return WIN32_DEFAULT_PATHEXT
  const seen = new Set<string>()
  const parsed: string[] = []
  for (const token of raw.split(";")) {
    const ext = token.trim().toLowerCase()
    if (!WIN32_RUNNABLE_EXTENSIONS.has(ext) || seen.has(ext)) continue
    seen.add(ext)
    parsed.push(ext)
  }
  return parsed.length > 0 ? parsed : WIN32_DEFAULT_PATHEXT
}

function assertNoCmdControlChars(value: string, label: string): void {
  if (CMD_UNESCAPABLE_CONTROL_RE.test(value)) {
    throw new Error(
      `REFUSED: cannot safely pass ${label} containing CR, LF, or NUL to a Windows .cmd/.bat shim.`,
    )
  }
}

function escapeCmdCommand(commandPath: string): string {
  assertNoCmdControlChars(commandPath, "command path")
  return commandPath.replace(CMD_COMMAND_META_RE, "^$1")
}

function escapeCmdArgument(arg: string): string {
  assertNoCmdControlChars(arg, "command argument")
  // 1. Quote according to Windows CommandLineToArgvW / MSVCRT rules.
  let escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")
  escaped = `"${escaped}"`
  // 2. Escape cmd.exe metacharacters twice: once for the outer `cmd.exe /d /s /c` pass and
  //    once for the `.cmd`/`.bat` `%*` expansion pass so `&`, `|`, `<`, `>`, `(`, `)`, `^`, `%`, `!`, `"` stay literal.
  escaped = escaped.replace(CMD_ARG_META_RE, "^$1")
  escaped = escaped.replace(CMD_ARG_META_RE, "^$1")
  return escaped
}

/**
 * Locate a runnable Windows executable (`.com`, `.exe`, `.bat`, `.cmd`) honoring `PATHEXT` order.
 *
 * Intentionally ignores extensionless POSIX shell shims (such as npm's `npm` / `<tool>` files)
 * when searching for bare command names on `PATH` so Windows always selects `.exe`/`.cmd`.
 */
export function resolveWindowsExecutable(
  file: string,
  env: NodeJS.ProcessEnv = process.env,
  cwd?: string,
): string | undefined {
  if (!file) return undefined
  const exts = parseWin32PathExt(env)

  if (hasPathSeparator(file)) {
    const base = isAbsoluteAnyPlatform(file) ? file : resolve(cwd ?? process.cwd(), file)
    const candidates = hasRunnableWin32Extension(base) ? [base] : [...exts.map((ext) => `${base}${ext}`), base]
    for (const candidate of candidates) {
      if (isRegularFile(candidate)) return candidate
    }
    return undefined
  }

  const rawPath = readEnvCaseInsensitive(env, "PATH") ?? ""
  if (!rawPath) return undefined
  const pathDirs = rawPath
    .split(";")
    .map((entry) => entry.trim().replace(/^"+|"+$/g, ""))
    .filter((entry) => entry.length > 0)
  const suffixes = hasRunnableWin32Extension(file) ? [""] : exts

  for (const dir of pathDirs) {
    for (const suffix of suffixes) {
      const candidate = join(dir, `${file}${suffix}`)
      if (isRegularFile(candidate)) return candidate
    }
  }
  return undefined
}

/**
 * Prepare a command + argument vector for `spawn`, `spawnSync`, or `execFile`.
 *
 * On POSIX platforms, returns the command and arguments verbatim. On Windows, resolves the
 * executable against `PATH`/`PATHEXT`; `.exe`/`.com` run directly, while `.cmd`/`.bat` shims
 * execute through `ComSpec /d /s /c` with `windowsVerbatimArguments: true`.
 */
export function prepareCommandInvocation(
  file: string,
  args: readonly string[],
  options: PrepareCommandOptions = {},
): PreparedCommandInvocation {
  const platform = options.platform ?? process.platform
  if (platform !== "win32") {
    return {
      command: file,
      args: [...args],
      windowsVerbatimArguments: false,
      windowsHide: false,
    }
  }

  const env = options.env ?? process.env
  const resolved = resolveWindowsExecutable(file, env, options.cwd) ?? file
  if (!isWindowsBatchFile(resolved)) {
    return {
      command: resolved,
      args: [...args],
      windowsVerbatimArguments: false,
      windowsHide: true,
    }
  }

  const parts = [escapeCmdCommand(resolved), ...args.map(escapeCmdArgument)]
  const cmdLine = `"${parts.join(" ")}"`
  const comspec =
    readEnvCaseInsensitive(env, "ComSpec")?.trim() ||
    (platform === process.platform ? readEnvCaseInsensitive(process.env, "ComSpec")?.trim() : undefined) ||
    "cmd.exe"

  return {
    command: comspec,
    args: ["/d", "/s", "/c", cmdLine],
    windowsVerbatimArguments: true,
    windowsHide: true,
  }
}

function normalizeCwd(cwd: string | URL | undefined): string | undefined {
  if (typeof cwd === "string") return cwd
  if (cwd instanceof URL) return fileURLToPath(cwd)
  return undefined
}

/** Execute a synchronous subprocess using `prepareCommandInvocation` so Windows `.cmd` shims work. */
export function spawnSyncCommand(
  file: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
): SpawnSyncReturns<string>
export function spawnSyncCommand(
  file: string,
  args: readonly string[],
  options?: SpawnSyncOptionsWithBufferEncoding,
): SpawnSyncReturns<Buffer>
export function spawnSyncCommand(
  file: string,
  args: readonly string[],
  options?: SpawnSyncOptions,
): SpawnSyncReturns<string | Buffer>
export function spawnSyncCommand(
  file: string,
  args: readonly string[],
  options: SpawnSyncOptions = {},
): SpawnSyncReturns<string | Buffer> {
  const cwd = normalizeCwd(options.cwd)
  const prepared = prepareCommandInvocation(file, args, { env: options.env, cwd })
  // connection: callers
  return spawnSync(prepared.command, prepared.args, {
    ...options,
    windowsVerbatimArguments: prepared.windowsVerbatimArguments,
    windowsHide: options.windowsHide ?? prepared.windowsHide,
  })
}
