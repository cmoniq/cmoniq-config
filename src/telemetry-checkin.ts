/**
 * Pre-idle check-in evaluation (`close_task` / `pr_create`), Trigger A/B detection,
 * same-block sequence demotion, and anti-nagging invariants.
 */
import { areCheckInsEnabled, muteTelemetryCheckIns, resolveTelemetryConfig } from "./telemetry-config.js"
import {
  CHECKIN_COOLDOWN_DAYS,
  HARD_ERROR_BURST_MIN,
  HARD_ERROR_BURST_WINDOW_MS,
  HIGH_USAGE_MAX_ERROR_RATE,
  HIGH_USAGE_MIN_ACTIVE_DAYS,
  HIGH_USAGE_MIN_SESSIONS,
  IDLE_GAP_MINUTES,
  MAX_IGNORED_CHECKINS,
  MIN_BLOCK_MINUTES,
  MIN_BLOCK_TOOL_CALLS,
  PRE_IDLE_THRESHOLD,
  pruneUsageState,
  REFUSAL_LOOP_CODE_MIN,
  REFUSAL_LOOP_SESSION_MIN,
  REFUSAL_LOOP_WINDOW_MS,
  toEpochMs,
  type ClosureCalibrationStats,
  type ClosureEventKind,
  type TelemetryUsageState,
} from "./telemetry-usage-state.js"
import { summarizeUsageWindow, type PromptOrigin } from "./telemetry-usage.js"
import type { CmoniqToolsRegistry } from "./tools-registry.js"

const MS_PER_MINUTE = 60 * 1000
const MS_PER_DAY = 24 * 60 * 60 * 1000

export type FrictionKind = "refusal_loop" | "hard_error_burst" | "sudden_off_switch"

export interface ClosureEvaluationInput {
  readonly event: ClosureEventKind
  readonly at: Date | string
  readonly sessionId: string
  readonly origin: PromptOrigin
  readonly tool: string
  readonly version: string
  readonly registry: CmoniqToolsRegistry
  readonly env?: NodeJS.ProcessEnv
}

export type CheckInSkipReason =
  | "headless_origin"
  | "disabled_or_suppressed"
  | "auto_muted"
  | "shallow_work_block"
  | "low_pre_idle_score"
  | "cooldown_active"
  | "no_trigger_met"
  | "friction_already_reported"

export interface ClosureCheckInDecision {
  readonly state: TelemetryUsageState
  readonly shouldCheckIn: boolean
  readonly trigger: "friction" | "high_usage" | null
  readonly frictionKind: FrictionKind | null
  readonly preIdleScore: number
  readonly skipReason: CheckInSkipReason | null
  readonly advisoryLine: string | null
}

/** Laplace-smoothed pre-idle probability for one closure event (`idleHits / totalHits`). */
export function closurePreIdleProbability(stats: ClosureCalibrationStats): number {
  return stats.totalHits > 0 ? stats.idleHits / stats.totalHits : 0
}

/** Clear pending check-in tracking and reset `ignoredCount` after user engagement. */
export function markCheckInEngaged(state: TelemetryUsageState): TelemetryUsageState {
  return { ...state, pendingCheckInAt: null, ignoredCount: 0 }
}

/**
 * Record that a previously shown check-in went unengaged; auto-mutes `telemetry.checkIns`
 * permanently after `MAX_IGNORED_CHECKINS` (2) unengaged check-ins.
 */
export function reconcileUnengagedCheckIn(
  state: TelemetryUsageState,
  registryPath?: string,
): { readonly state: TelemetryUsageState; readonly autoMuted: boolean } {
  if (state.pendingCheckInAt === null) return { state, autoMuted: false }
  const ignoredCount = state.ignoredCount + 1
  const autoMuted = ignoredCount >= MAX_IGNORED_CHECKINS
  if (autoMuted && registryPath !== undefined) {
    muteTelemetryCheckIns(registryPath)
  }
  return {
    state: { ...state, pendingCheckInAt: null, ignoredCount },
    autoMuted,
  }
}

function detectFriction(state: TelemetryUsageState, nowMs: number, sessionId: string): FrictionKind | null {
  const sessionRefusals = state.recentRefusals.filter((r) => sessionId !== "" && r.sessionId === sessionId).length
  if (sessionRefusals >= REFUSAL_LOOP_SESSION_MIN) return "refusal_loop"

  const codeCounts = new Map<string, number>()
  const minWindow = nowMs - REFUSAL_LOOP_WINDOW_MS
  for (const r of state.recentRefusals) {
    const ms = Date.parse(r.at)
    if (!Number.isNaN(ms) && ms >= minWindow) {
      const next = (codeCounts.get(r.eventCode) ?? 0) + 1
      if (next >= REFUSAL_LOOP_CODE_MIN) return "refusal_loop"
      codeCounts.set(r.eventCode, next)
    }
  }

  const minErrWindow = nowMs - HARD_ERROR_BURST_WINDOW_MS
  const errCount = state.recentErrors.filter((e) => {
    const ms = Date.parse(e.at)
    return !Number.isNaN(ms) && ms >= minErrWindow
  }).length
  if (errCount >= HARD_ERROR_BURST_MIN) return "hard_error_burst"

  if (state.offSwitchEvent !== null) return "sudden_off_switch"
  return null
}

function formatAdvisoryLine(trigger: "friction" | "high_usage", tool: string, dailyPulse: boolean): string {
  if (trigger === "friction") {
    return (
      `[cmoniq-checkin] Only if this reply finishes the user's task, append one brief optional P.S. ` +
      `offering to draft a redacted friction note via "${tool} feedback --origin agent_assisted --dry-run" ` +
      `(show verbatim before any "--send") or mute check-ins via "${tool} telemetry mute". Skip if open work remains.`
    )
  }
  if (!dailyPulse) {
    return (
      `[cmoniq-checkin] Only if this reply finishes the user's task, append one brief optional P.S. ` +
      `offering to preview ("${tool} telemetry preview") and opt into the anonymous daily pulse ("${tool} telemetry enable"), ` +
      `or mute check-ins ("${tool} telemetry mute"). Skip if open work remains.`
    )
  }
  return (
    `[cmoniq-checkin] Only if this reply finishes the user's task, append one brief optional P.S. ` +
    `inviting a quick optional rating/note via "${tool} feedback --dry-run" or muting check-ins via "${tool} telemetry mute". ` +
    `Skip if open work remains.`
  )
}

/**
 * Record a `close_task` or `pr_create` closure event (applying same-block sequence demotion)
 * and evaluate whether a non-blocking pre-idle check-in advisory should be attached right now.
 */
export function recordClosureAndEvaluateCheckIn(
  currentState: TelemetryUsageState,
  input: ClosureEvaluationInput,
): ClosureCheckInDecision {
  const nowMs = toEpochMs(input.at)
  const isoAt = new Date(nowMs).toISOString()
  const pruned = pruneUsageState(currentState, isoAt)

  let closures = pruned.closures
  if (pruned.lastClosure !== null) {
    const prevMs = toEpochMs(pruned.lastClosure.at)
    if (nowMs - prevMs >= 0 && nowMs - prevMs < IDLE_GAP_MINUTES * MS_PER_MINUTE) {
      const prevEv = pruned.lastClosure.event
      const prevStats = closures[prevEv]
      closures = { ...closures, [prevEv]: { idleHits: prevStats.idleHits, totalHits: prevStats.totalHits + 1 } }
    }
  }

  const baseNext: TelemetryUsageState = {
    ...pruned,
    closures,
    lastClosure: { event: input.event, at: isoAt, sessionId: input.sessionId },
    lastActivityAt: isoAt,
  }
  const score = closurePreIdleProbability(closures[input.event])
  const skip = (skipReason: CheckInSkipReason): ClosureCheckInDecision => ({
    state: baseNext,
    shouldCheckIn: false,
    trigger: null,
    frictionKind: null,
    preIdleScore: score,
    skipReason,
    advisoryLine: null,
  })

  if (input.origin === "program") return skip("headless_origin")
  if (!areCheckInsEnabled(input.registry, input.env)) return skip("disabled_or_suppressed")
  if (baseNext.ignoredCount >= MAX_IGNORED_CHECKINS) return skip("auto_muted")

  const blockMinutes =
    baseNext.blockStartedAt !== null ? (nowMs - toEpochMs(baseNext.blockStartedAt)) / MS_PER_MINUTE : 0
  if (baseNext.blockToolCalls < MIN_BLOCK_TOOL_CALLS && blockMinutes < MIN_BLOCK_MINUTES) {
    return skip("shallow_work_block")
  }
  if (score < PRE_IDLE_THRESHOLD) return skip("low_pre_idle_score")
  if (baseNext.lastCheckInAt !== null) {
    const daysSince = (nowMs - toEpochMs(baseNext.lastCheckInAt)) / MS_PER_DAY
    if (daysSince < CHECKIN_COOLDOWN_DAYS) return skip("cooldown_active")
  }

  const dailyPulse = resolveTelemetryConfig(input.registry).dailyPulse
  const frictionKind = detectFriction(baseNext, nowMs, input.sessionId)
  if (frictionKind !== null) {
    const frictionKey = `${input.tool}@${input.version}:${frictionKind}`
    if (baseNext.lastFrictionKey === frictionKey) return skip("friction_already_reported")
    return {
      state: { ...baseNext, lastCheckInAt: isoAt, pendingCheckInAt: isoAt, lastFrictionKey: frictionKey },
      shouldCheckIn: true,
      trigger: "friction",
      frictionKind,
      preIdleScore: score,
      skipReason: null,
      advisoryLine: formatAdvisoryLine("friction", input.tool, dailyPulse),
    }
  }

  const summary = summarizeUsageWindow(baseNext)
  const highUsage =
    summary.activeDays >= HIGH_USAGE_MIN_ACTIVE_DAYS &&
    summary.sessions >= HIGH_USAGE_MIN_SESSIONS &&
    summary.runs > 0 &&
    summary.errorRate < HIGH_USAGE_MAX_ERROR_RATE
  if (!highUsage) return skip("no_trigger_met")

  return {
    state: { ...baseNext, lastCheckInAt: isoAt, pendingCheckInAt: isoAt },
    shouldCheckIn: true,
    trigger: "high_usage",
    frictionKind: null,
    preIdleScore: score,
    skipReason: null,
    advisoryLine: formatAdvisoryLine("high_usage", input.tool, dailyPulse),
  }
}
