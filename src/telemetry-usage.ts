/**
 * Local 3-day usage activity recorder and command-wait / idle calibration updates.
 *
 * All tracking stays strictly local in `~/.local/state/cmoniq/usage-state.json`.
 */
import {
  IDLE_GAP_MINUTES,
  pruneUsageState,
  SESSION_END_CLOSURE_GRACE_MINUTES,
  SUDDEN_OFF_SWITCH_PRIOR_ACTIVE_DAYS,
  toEpochMs,
  toUtcIsoDay,
  type TelemetryUsageState,
} from "./telemetry-usage-state.js"

const MS_PER_MINUTE = 60 * 1000

export type PromptOrigin = "user" | "program"

export interface RecordUsageActivityInput {
  readonly at: Date | string
  readonly sessions?: number
  readonly runs?: number
  readonly errors?: number
  readonly refusals?: number
  readonly toolCalls?: number
  readonly sessionId?: string
  readonly tool?: string
  readonly version?: string
  readonly refusalEventCode?: string
  readonly errorEventCode?: string
  readonly disabledSwitch?: boolean
}

export interface UsageWindowSummary {
  readonly activeDays: number
  readonly sessions: number
  readonly runs: number
  readonly errors: number
  readonly refusals: number
  readonly errorRate: number
}

/** Summarize the retained 3-day rolling buckets. */
export function summarizeUsageWindow(state: TelemetryUsageState): UsageWindowSummary {
  let activeDays = 0
  let sessions = 0
  let runs = 0
  let errors = 0
  let refusals = 0
  for (const bucket of Object.values(state.days)) {
    if (bucket.sessions > 0 || bucket.runs > 0) activeDays += 1
    sessions += bucket.sessions
    runs += bucket.runs
    errors += bucket.errors
    refusals += bucket.refusals
  }
  const errorRate = runs > 0 ? errors / runs : 0
  return { activeDays, sessions, runs, errors, refusals, errorRate }
}

/** Update 3-day rolling counters, friction trails, and work-block depth for a local event. */
export function recordUsageActivity(
  currentState: TelemetryUsageState,
  input: RecordUsageActivityInput,
): TelemetryUsageState {
  const nowMs = toEpochMs(input.at)
  const isoAt = new Date(nowMs).toISOString()
  const pruned = pruneUsageState(currentState, isoAt)
  const day = toUtcIsoDay(isoAt)
  const priorActiveDays = Object.entries(pruned.days).filter(
    ([d, b]) => d !== day && (b.sessions > 0 || b.runs > 0),
  ).length

  const prev = pruned.days[day] ?? { sessions: 0, runs: 0, errors: 0, refusals: 0 }
  const nextBucket = {
    sessions: prev.sessions + Math.max(0, Math.trunc(input.sessions ?? 0)),
    runs: prev.runs + Math.max(0, Math.trunc(input.runs ?? 0)),
    errors: prev.errors + Math.max(0, Math.trunc(input.errors ?? 0)),
    refusals: prev.refusals + Math.max(0, Math.trunc(input.refusals ?? 0)),
  }

  const recentRefusals = [...pruned.recentRefusals]
  if ((input.refusals ?? 0) > 0 && input.refusalEventCode) {
    recentRefusals.push({
      at: isoAt,
      sessionId: input.sessionId ?? "",
      eventCode: input.refusalEventCode,
    })
  }

  const recentErrors = [...pruned.recentErrors]
  if ((input.errors ?? 0) > 0 && input.errorEventCode) {
    recentErrors.push({
      at: isoAt,
      tool: input.tool ?? "cmoniq",
      version: input.version ?? "",
      eventCode: input.errorEventCode,
    })
  }

  let offSwitchEvent = pruned.offSwitchEvent
  if (input.disabledSwitch === true && priorActiveDays >= SUDDEN_OFF_SWITCH_PRIOR_ACTIVE_DAYS) {
    offSwitchEvent = {
      at: isoAt,
      tool: input.tool ?? "cmoniq",
      version: input.version ?? "",
    }
  }

  const idleReset =
    pruned.lastActivityAt !== null && nowMs - toEpochMs(pruned.lastActivityAt) >= IDLE_GAP_MINUTES * MS_PER_MINUTE
  const blockStartedAt = idleReset || pruned.blockStartedAt === null ? isoAt : pruned.blockStartedAt
  const baseBlockCalls = idleReset ? 0 : pruned.blockToolCalls

  return pruneUsageState(
    {
      ...pruned,
      days: { ...pruned.days, [day]: nextBucket },
      lastActivityAt: isoAt,
      blockStartedAt,
      blockToolCalls: baseBlockCalls + Math.max(0, Math.trunc(input.toolCalls ?? 0)),
      recentRefusals,
      recentErrors,
      offSwitchEvent,
    },
    isoAt,
  )
}

/** Mark a shell/CLI command as currently in flight (`tool.before`) so long builds are never miscounted as idle. */
export function recordCommandStart(state: TelemetryUsageState, at: Date | string): TelemetryUsageState {
  const nowMs = toEpochMs(at)
  const isoAt = new Date(nowMs).toISOString()
  const idleReset =
    state.inFlightCommandAt === null &&
    state.lastActivityAt !== null &&
    nowMs - toEpochMs(state.lastActivityAt) >= IDLE_GAP_MINUTES * MS_PER_MINUTE
  return {
    ...state,
    inFlightCommandAt: isoAt,
    lastActivityAt: isoAt,
    blockStartedAt: idleReset || state.blockStartedAt === null ? isoAt : state.blockStartedAt,
    blockToolCalls: (idleReset ? 0 : state.blockToolCalls) + 1,
  }
}

/** Clear the in-flight command marker (`tool.after`) and refresh `lastActivityAt`. */
export function recordCommandEnd(state: TelemetryUsageState, at: Date | string): TelemetryUsageState {
  const isoAt = new Date(toEpochMs(at)).toISOString()
  return {
    ...state,
    inFlightCommandAt: null,
    lastActivityAt: isoAt,
  }
}

/** Record the next human prompt after a closure event to calibrate 1A `idleHits / totalHits`. */
export function recordUserPromptReturn(
  state: TelemetryUsageState,
  input: { readonly at: Date | string; readonly origin: PromptOrigin },
): TelemetryUsageState {
  const atMs = toEpochMs(input.at)
  const isoAt = new Date(atMs).toISOString()
  if (input.origin === "program") return state

  let closures = state.closures
  if (state.lastClosure !== null) {
    const ev = state.lastClosure.event
    const closureMs = toEpochMs(state.lastClosure.at)
    const activityMs = state.lastActivityAt !== null ? toEpochMs(state.lastActivityAt) : closureMs
    const latestActivityMs = Math.max(closureMs, activityMs)
    const gapMs = atMs - latestActivityMs
    const stats = closures[ev]
    if (state.inFlightCommandAt === null && gapMs >= IDLE_GAP_MINUTES * MS_PER_MINUTE) {
      closures = { ...closures, [ev]: { idleHits: stats.idleHits + 1, totalHits: stats.totalHits + 1 } }
    } else if (state.inFlightCommandAt === null) {
      closures = { ...closures, [ev]: { idleHits: stats.idleHits, totalHits: stats.totalHits + 1 } }
    }
  }

  return {
    ...state,
    closures,
    lastClosure: null,
    lastActivityAt: isoAt,
    blockStartedAt: isoAt,
    blockToolCalls: 0,
  }
}

/** Record clean session end (`session.end`): credits `idleHits` if within 5 min of `lastClosure`. */
export function recordSessionEnd(
  state: TelemetryUsageState,
  input: { readonly at: Date | string },
): TelemetryUsageState {
  const atMs = toEpochMs(input.at)
  let closures = state.closures
  if (state.lastClosure !== null) {
    const closureMs = toEpochMs(state.lastClosure.at)
    const deltaMs = atMs - closureMs
    if (deltaMs >= 0 && deltaMs <= SESSION_END_CLOSURE_GRACE_MINUTES * MS_PER_MINUTE) {
      const ev = state.lastClosure.event
      const stats = closures[ev]
      closures = { ...closures, [ev]: { idleHits: stats.idleHits + 1, totalHits: stats.totalHits + 1 } }
    }
  }
  return {
    ...state,
    closures,
    inFlightCommandAt: null,
    lastClosure: null,
  }
}
