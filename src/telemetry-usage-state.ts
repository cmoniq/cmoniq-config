/**
 * Local-only 3-day usage state storage (`~/.local/state/cmoniq/usage-state.json`)
 * and named constants for usage triggers and 1A pre-idle self-calibration.
 *
 * This file never leaves the machine; only aggregate 24h counts enter opt-in daily pulses.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import { writeJsonConfigAtomic } from "./json-config.js"
import { readJsonFile } from "./json-file.js"
import { xdgStateHome } from "./xdg-paths.js"

const STATE_FOLDER = "cmoniq"
const USAGE_STATE_FILE = "usage-state.json"

export const USAGE_STATE_SCHEMA_VERSION = 1

/** Rolling window in UTC days retained in `usage-state.json`. */
export const HIGH_USAGE_WINDOW_DAYS = 3
export const HIGH_USAGE_MIN_ACTIVE_DAYS = 2
export const HIGH_USAGE_MIN_SESSIONS = 10
export const HIGH_USAGE_MAX_ERROR_RATE = 0.15

export const REFUSAL_LOOP_SESSION_MIN = 4
export const REFUSAL_LOOP_CODE_MIN = 3
export const REFUSAL_LOOP_WINDOW_MS = 10 * 60 * 1000
export const HARD_ERROR_BURST_MIN = 3
export const HARD_ERROR_BURST_WINDOW_MS = 24 * 60 * 60 * 1000
export const SUDDEN_OFF_SWITCH_PRIOR_ACTIVE_DAYS = 2

export const MIN_BLOCK_TOOL_CALLS = 4
export const MIN_BLOCK_MINUTES = 3
export const PRE_IDLE_PRIOR_IDLE_HITS = 3
export const PRE_IDLE_PRIOR_TOTAL_HITS = 4
export const PRE_IDLE_THRESHOLD = 0.55
export const IDLE_GAP_MINUTES = 10
export const SESSION_END_CLOSURE_GRACE_MINUTES = 5

export const CHECKIN_COOLDOWN_DAYS = 14
export const MAX_IGNORED_CHECKINS = 2

const MAX_RECENT_EVENTS = 50
const MS_PER_DAY = 24 * 60 * 60 * 1000
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export type ClosureEventKind = "close_task" | "pr_create"

export interface DailyUsageBucket {
  readonly sessions: number
  readonly runs: number
  readonly errors: number
  readonly refusals: number
}

export interface ClosureCalibrationStats {
  readonly idleHits: number
  readonly totalHits: number
}

export interface RecentRefusalRecord {
  readonly at: string
  readonly sessionId: string
  readonly eventCode: string
}

export interface RecentErrorRecord {
  readonly at: string
  readonly tool: string
  readonly version: string
  readonly eventCode: string
}

export interface OffSwitchRecord {
  readonly at: string
  readonly tool: string
  readonly version: string
}

export interface LastClosureRecord {
  readonly event: ClosureEventKind
  readonly at: string
  readonly sessionId: string
}

export interface TelemetryUsageState {
  readonly schema: 1
  readonly days: Readonly<Record<string, DailyUsageBucket>>
  readonly closures: Readonly<Record<ClosureEventKind, ClosureCalibrationStats>>
  readonly inFlightCommandAt: string | null
  readonly lastActivityAt: string | null
  readonly blockStartedAt: string | null
  readonly blockToolCalls: number
  readonly recentRefusals: readonly RecentRefusalRecord[]
  readonly recentErrors: readonly RecentErrorRecord[]
  readonly offSwitchEvent: OffSwitchRecord | null
  readonly lastClosure: LastClosureRecord | null
  readonly lastCheckInAt: string | null
  readonly lastFrictionKey: string | null
  readonly pendingCheckInAt: string | null
  readonly ignoredCount: number
}

/** Resolve the local state file path: `$XDG_STATE_HOME/cmoniq/usage-state.json`. */
export function telemetryUsageStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(xdgStateHome(env), STATE_FOLDER, USAGE_STATE_FILE)
}

/** Format a Date or ISO timestamp as `YYYY-MM-DD` in UTC. */
export function toUtcIsoDay(at: Date | string): string {
  const parsed = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`ERROR: invalid timestamp ${describeValue(at)}.\n  Pass a valid Date or ISO-8601 timestamp string.`)
  }
  return parsed.toISOString().slice(0, 10)
}

/** Parse a Date or ISO timestamp into epoch milliseconds, refusing invalid values loudly. */
export function toEpochMs(at: Date | string): number {
  const parsed = at instanceof Date ? at : new Date(at)
  const ms = parsed.getTime()
  if (Number.isNaN(ms)) {
    throw new Error(`ERROR: invalid timestamp ${describeValue(at)}.\n  Pass a valid Date or ISO-8601 timestamp string.`)
  }
  return ms
}

/** Create a clean initial usage state with 1A Laplace cold-start priors (`3/4 = 0.75`). */
export function createInitialUsageState(): TelemetryUsageState {
  return {
    schema: USAGE_STATE_SCHEMA_VERSION,
    days: {},
    closures: {
      close_task: { idleHits: PRE_IDLE_PRIOR_IDLE_HITS, totalHits: PRE_IDLE_PRIOR_TOTAL_HITS },
      pr_create: { idleHits: PRE_IDLE_PRIOR_IDLE_HITS, totalHits: PRE_IDLE_PRIOR_TOTAL_HITS },
    },
    inFlightCommandAt: null,
    lastActivityAt: null,
    blockStartedAt: null,
    blockToolCalls: 0,
    recentRefusals: [],
    recentErrors: [],
    offSwitchEvent: null,
    lastClosure: null,
    lastCheckInAt: null,
    lastFrictionKey: null,
    pendingCheckInAt: null,
    ignoredCount: 0,
  }
}

/** Prune day buckets older than `HIGH_USAGE_WINDOW_DAYS` and ephemeral error/refusal trails older than 24h. */
export function pruneUsageState(state: TelemetryUsageState, now: Date | string): TelemetryUsageState {
  const nowMs = toEpochMs(now)
  const todayUtc = toUtcIsoDay(new Date(nowMs))
  const todayMs = Date.parse(`${todayUtc}T00:00:00.000Z`)
  const minDayMs = todayMs - (HIGH_USAGE_WINDOW_DAYS - 1) * MS_PER_DAY
  const min24hMs = nowMs - HARD_ERROR_BURST_WINDOW_MS

  const days: Record<string, DailyUsageBucket> = {}
  for (const [day, bucket] of Object.entries(state.days)) {
    if (!ISO_DAY_RE.test(day)) continue
    const dayMs = Date.parse(`${day}T00:00:00.000Z`)
    if (!Number.isNaN(dayMs) && dayMs >= minDayMs && dayMs <= todayMs + MS_PER_DAY) {
      days[day] = bucket
    }
  }

  const recentRefusals = state.recentRefusals
    .filter((entry) => {
      const ms = Date.parse(entry.at)
      return !Number.isNaN(ms) && ms >= min24hMs && ms <= nowMs + 60_000
    })
    .slice(-MAX_RECENT_EVENTS)

  const recentErrors = state.recentErrors
    .filter((entry) => {
      const ms = Date.parse(entry.at)
      return !Number.isNaN(ms) && ms >= min24hMs && ms <= nowMs + 60_000
    })
    .slice(-MAX_RECENT_EVENTS)

  let offSwitchEvent = state.offSwitchEvent
  if (offSwitchEvent !== null) {
    const offMs = Date.parse(offSwitchEvent.at)
    if (Number.isNaN(offMs) || offMs < minDayMs) offSwitchEvent = null
  }

  return { ...state, days, recentRefusals, recentErrors, offSwitchEvent }
}

function readClosureStats(raw: unknown, fallback: ClosureCalibrationStats): ClosureCalibrationStats {
  if (!isPlainObject(raw)) return fallback
  const idleHits = raw["idleHits"]
  const totalHits = raw["totalHits"]
  if (
    typeof idleHits === "number" &&
    Number.isInteger(idleHits) &&
    idleHits >= 0 &&
    typeof totalHits === "number" &&
    Number.isInteger(totalHits) &&
    totalHits >= idleHits &&
    totalHits >= 1
  ) {
    return { idleHits, totalHits }
  }
  return fallback
}

function readOptionalIso(raw: unknown): string | null {
  return typeof raw === "string" && !Number.isNaN(Date.parse(raw)) ? raw : null
}

/** Read local `usage-state.json`; returns clean initial state if missing, refuses malformed JSON loudly. */
export function readUsageState(path: string): TelemetryUsageState {
  if (!existsSync(path)) return createInitialUsageState()
  const doc = readJsonFile(path)
  if (doc["schema"] !== USAGE_STATE_SCHEMA_VERSION) {
    throw new Error(
      [
        `ERROR: usage state file ${path} holds ${describeValue(doc["schema"])} instead of schema ${USAGE_STATE_SCHEMA_VERSION}.`,
        `  Remove or fix ${path} so Cmoniq can recreate its local usage state.`,
      ].join("\n"),
    )
  }

  const init = createInitialUsageState()
  const days: Record<string, DailyUsageBucket> = {}
  if (isPlainObject(doc["days"])) {
    for (const [day, rawBucket] of Object.entries(doc["days"])) {
      if (!ISO_DAY_RE.test(day) || !isPlainObject(rawBucket)) continue
      days[day] = {
        sessions: typeof rawBucket["sessions"] === "number" && rawBucket["sessions"] >= 0 ? Math.trunc(rawBucket["sessions"]) : 0,
        runs: typeof rawBucket["runs"] === "number" && rawBucket["runs"] >= 0 ? Math.trunc(rawBucket["runs"]) : 0,
        errors: typeof rawBucket["errors"] === "number" && rawBucket["errors"] >= 0 ? Math.trunc(rawBucket["errors"]) : 0,
        refusals: typeof rawBucket["refusals"] === "number" && rawBucket["refusals"] >= 0 ? Math.trunc(rawBucket["refusals"]) : 0,
      }
    }
  }

  const rawClosures = isPlainObject(doc["closures"]) ? doc["closures"] : {}
  const closures: Record<ClosureEventKind, ClosureCalibrationStats> = {
    close_task: readClosureStats(rawClosures["close_task"], init.closures.close_task),
    pr_create: readClosureStats(rawClosures["pr_create"], init.closures.pr_create),
  }

  const rawLastClosure = doc["lastClosure"]
  const lastClosure: LastClosureRecord | null =
    isPlainObject(rawLastClosure) &&
    (rawLastClosure["event"] === "close_task" || rawLastClosure["event"] === "pr_create") &&
    typeof rawLastClosure["at"] === "string" &&
    !Number.isNaN(Date.parse(rawLastClosure["at"])) &&
    typeof rawLastClosure["sessionId"] === "string"
      ? { event: rawLastClosure["event"], at: rawLastClosure["at"], sessionId: rawLastClosure["sessionId"] }
      : null

  const rawOff = doc["offSwitchEvent"]
  const offSwitchEvent: OffSwitchRecord | null =
    isPlainObject(rawOff) &&
    typeof rawOff["at"] === "string" &&
    !Number.isNaN(Date.parse(rawOff["at"])) &&
    typeof rawOff["tool"] === "string" &&
    typeof rawOff["version"] === "string"
      ? { at: rawOff["at"], tool: rawOff["tool"], version: rawOff["version"] }
      : null

  const recentRefusals: RecentRefusalRecord[] = Array.isArray(doc["recentRefusals"])
    ? doc["recentRefusals"].filter(
        (r): r is RecentRefusalRecord =>
          isPlainObject(r) &&
          typeof r["at"] === "string" &&
          typeof r["sessionId"] === "string" &&
          typeof r["eventCode"] === "string",
      )
    : []

  const recentErrors: RecentErrorRecord[] = Array.isArray(doc["recentErrors"])
    ? doc["recentErrors"].filter(
        (r): r is RecentErrorRecord =>
          isPlainObject(r) &&
          typeof r["at"] === "string" &&
          typeof r["tool"] === "string" &&
          typeof r["version"] === "string" &&
          typeof r["eventCode"] === "string",
      )
    : []

  return {
    schema: USAGE_STATE_SCHEMA_VERSION,
    days,
    closures,
    inFlightCommandAt: readOptionalIso(doc["inFlightCommandAt"]),
    lastActivityAt: readOptionalIso(doc["lastActivityAt"]),
    blockStartedAt: readOptionalIso(doc["blockStartedAt"]),
    blockToolCalls: typeof doc["blockToolCalls"] === "number" && doc["blockToolCalls"] >= 0 ? Math.trunc(doc["blockToolCalls"]) : 0,
    recentRefusals,
    recentErrors,
    offSwitchEvent,
    lastClosure,
    lastCheckInAt: readOptionalIso(doc["lastCheckInAt"]),
    lastFrictionKey: typeof doc["lastFrictionKey"] === "string" ? doc["lastFrictionKey"] : null,
    pendingCheckInAt: readOptionalIso(doc["pendingCheckInAt"]),
    ignoredCount: typeof doc["ignoredCount"] === "number" && doc["ignoredCount"] >= 0 ? Math.trunc(doc["ignoredCount"]) : 0,
  }
}

/** Write local `usage-state.json` atomically. */
export function writeUsageState(path: string, state: TelemetryUsageState): string {
  return writeJsonConfigAtomic(path, state)
}
