/**
 * Shared fail-open lifecycle telemetry helpers for all user-facing Cmoniq CLIs
 * (doctor status, local usage-state recording, opt-in daily/uninstall pulses, and
 * last-tool `--purge` `installId` cleanup). Zero runtime dependencies.
 */
import { existsSync, statSync } from "node:fs"
import { disableTelemetry, resolveTelemetryConfig } from "./telemetry-config.js"
import {
  maybeSendDailyPulse,
  maybeSendUninstallPulse,
  type PulseSendResult,
  type TelemetryFetch,
  type TopProblemEvent,
} from "./telemetry-pulse.js"
import { recordUsageActivity } from "./telemetry-usage.js"
import { readUsageState, telemetryUsageStatePath, toUtcIsoDay, writeUsageState } from "./telemetry-usage-state.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry } from "./tools-registry.js"

const MS_PER_DAY = 24 * 60 * 60 * 1000
const DEFAULT_SKIP_COMMANDS = new Set(["mcp", "serve", "telemetry", "feedback", "uninstall", "help", "--help", "-h", "version", "--version", "-v"])

export interface TelemetryDoctorStatus {
  readonly dailyPulse: boolean
  readonly checkIns: boolean
}

export interface ToolProblemStats {
  readonly runs: number
  readonly errors: number
  readonly refusals: number
  readonly topProblemEvents: readonly TopProblemEvent[]
}

export interface ToolTelemetryIdentity {
  readonly tool: string
  readonly version: string
  readonly configFilePath?: (env: NodeJS.ProcessEnv) => string
  readonly collectProblemStats?: (input: { readonly env: NodeJS.ProcessEnv; readonly now: Date | string }) => ToolProblemStats
}

/** Read current `dailyPulse` and `checkIns` status for `<tool> doctor --json` (fails open). */
export function readTelemetryDoctorStatus(env: NodeJS.ProcessEnv = process.env): TelemetryDoctorStatus {
  try {
    const resolved = resolveTelemetryConfig(readCmoniqToolsRegistry(cmoniqToolsPath(env)))
    return { dailyPulse: resolved.dailyPulse, checkIns: resolved.checkIns }
  } catch {
    return { dailyPulse: false, checkIns: true }
  }
}

/** Record local CLI/daemon activity into `$XDG_STATE_HOME/cmoniq/usage-state.json` (fail-open). */
export function recordToolUsageActivity(input: {
  readonly tool: string
  readonly version: string
  readonly env?: NodeJS.ProcessEnv
  readonly now?: Date | string
  readonly sessions?: number
  readonly runs?: number
  readonly errors?: number
  readonly refusals?: number
  readonly sessionId?: string
  readonly refusalEventCode?: string
  readonly errorEventCode?: string
}): void {
  const env = input.env ?? process.env
  try {
    const usagePath = telemetryUsageStatePath(env)
    const next = recordUsageActivity(readUsageState(usagePath), {
      at: input.now ?? new Date(),
      sessions: input.sessions,
      runs: input.runs,
      errors: input.errors,
      refusals: input.refusals,
      sessionId: input.sessionId,
      tool: input.tool,
      version: input.version,
      refusalEventCode: input.refusalEventCode,
      errorEventCode: input.errorEventCode,
    })
    writeUsageState(usagePath, next)
  } catch {
    // Auxiliary usage-state I/O must never block a tool command.
  }
}

/** Opportunistically send at most one `daily_pulse` per UTC day when opted in and unsuppressed. */
export async function maybeDispatchToolDailyPulse(
  identity: ToolTelemetryIdentity,
  options: {
    readonly env?: NodeJS.ProcessEnv
    readonly now?: Date | string
    readonly baseUrl?: string
    readonly fetchImpl?: TelemetryFetch
  } = {},
): Promise<PulseSendResult> {
  const env = options.env ?? process.env
  try {
    const registry = readCmoniqToolsRegistry(cmoniqToolsPath(env))
    const resolved = resolveTelemetryConfig(registry)
    if (!resolved.dailyPulse || resolved.installId === null) {
      return { sent: false, reason: "disabled" }
    }
    const now = options.now ?? new Date()
    const stats = identity.collectProblemStats
      ? identity.collectProblemStats({ env, now })
      : { runs: 0, errors: 0, refusals: 0, topProblemEvents: [] }
    const usage = readUsageState(telemetryUsageStatePath(env))
    const day = toUtcIsoDay(now)
    const today = usage.days[day] ?? { sessions: 0, runs: 0, errors: 0, refusals: 0 }
    return await maybeSendDailyPulse({
      registry,
      tools: { [identity.tool]: identity.version },
      ides: Object.keys(registry.ides ?? {}),
      activity24h: {
        sessions: today.sessions,
        runs: Math.max(today.runs, stats.runs),
        errors: Math.max(today.errors, stats.errors),
        refusals: Math.max(today.refusals, stats.refusals),
        doctorOk: true,
        disabledEnvSeen: false,
        topProblemEvents: stats.topProblemEvents,
      },
      now,
      env,
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
    })
  } catch {
    return { sent: false, reason: "network_error" }
  }
}

function estimateDaysInstalled(
  identity: ToolTelemetryIdentity,
  env: NodeJS.ProcessEnv,
  now: Date,
): number {
  if (!identity.configFilePath) return 0
  try {
    const file = identity.configFilePath(env)
    if (!existsSync(file)) return 0
    const st = statSync(file)
    const originMs = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs
    return Math.max(0, Math.floor((now.getTime() - originMs) / MS_PER_DAY))
  } catch {
    return 0
  }
}

/** Send one final `uninstall` pulse ONLY if `dailyPulse` is enabled and unsuppressed; silent offline. */
export async function maybeDispatchToolUninstallPulse(
  identity: ToolTelemetryIdentity,
  options: {
    readonly env?: NodeJS.ProcessEnv
    readonly now?: Date | string
    readonly baseUrl?: string
    readonly fetchImpl?: TelemetryFetch
  } = {},
): Promise<PulseSendResult> {
  const env = options.env ?? process.env
  const now = options.now === undefined ? new Date() : options.now instanceof Date ? options.now : new Date(options.now)
  try {
    const registry = readCmoniqToolsRegistry(cmoniqToolsPath(env))
    return await maybeSendUninstallPulse({
      registry,
      tool: identity.tool,
      version: identity.version,
      daysInstalled: estimateDaysInstalled(identity, env, now),
      now,
      env,
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
    })
  } catch {
    return { sent: false, reason: "network_error" }
  }
}

/** Clear `installId` when `--purge` removes the last registered Cmoniq tool. */
export function clearInstallIdIfLastToolPurged(env: NodeJS.ProcessEnv = process.env): void {
  try {
    const regPath = cmoniqToolsPath(env)
    const registry = readCmoniqToolsRegistry(regPath)
    if (Object.keys(registry.tools).length === 0 && resolveTelemetryConfig(registry).installId !== null) {
      disableTelemetry(regPath)
    }
  } catch {
    // Best-effort cleanup only.
  }
}

/** Record CLI run stats and opportunistically fire daily pulse (skipped for server/telemetry/uninstall commands). */
export function finalizeToolCliTelemetry(
  identity: ToolTelemetryIdentity,
  argv: readonly string[],
  exitCode: number,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const group = argv[0] ?? ""
  if (group === "" || DEFAULT_SKIP_COMMANDS.has(group)) return
  recordToolUsageActivity({
    tool: identity.tool,
    version: identity.version,
    env,
    runs: 1,
    errors: exitCode !== 0 ? 1 : 0,
  })
  void maybeDispatchToolDailyPulse(identity, { env })
}
