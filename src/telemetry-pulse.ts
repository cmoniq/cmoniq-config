/**
 * Allowlist-only L2 daily anonymous pulse and opted-in uninstall pulse builders and sender.
 *
 * Strictly zero network calls unless `telemetry.dailyPulse === true` and no hard env
 * override suppresses telemetry. Stamps `lastSentDate` atomically before dispatching a
 * short-timeout POST to `/api/pulse`, and stays completely silent on offline/network errors.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { writeJsonConfigAtomic } from "./json-config.js"
import { readJsonFile } from "./json-file.js"
import {
  DEFAULT_TELEMETRY_BASE_URL,
  evaluateTelemetrySuppression,
  INSTALL_ID_UUID_V4_RE,
  resolveTelemetryConfig,
} from "./telemetry-config.js"
import { toUtcIsoDay } from "./telemetry-usage-state.js"
import type { CmoniqToolsRegistry } from "./tools-registry.js"
import { xdgStateHome } from "./xdg-paths.js"

const STATE_FOLDER = "cmoniq"
const PULSE_STATE_FILE = "pulse-state.json"

export const PULSE_SCHEMA_VERSION = 1
export const PULSE_TIMEOUT_MS = 1500
export const MAX_TOP_PROBLEM_EVENTS = 5
export const MAX_PULSE_TOOLS = 20
export const MAX_PULSE_IDES = 8

/** Placeholder UUIDv4 used exclusively in local `telemetry preview` when `dailyPulse` is not yet enabled. */
export const PREVIEW_PLACEHOLDER_INSTALL_ID = "00000000-0000-4000-8000-000000000000"

export const TELEMETRY_ALLOWED_OS = ["linux", "darwin", "win32", "other"] as const
export type TelemetryOs = (typeof TELEMETRY_ALLOWED_OS)[number]

export const TELEMETRY_ALLOWED_IDES = ["claude-code", "opencode", "antigravity", "codex", "other"] as const
export type TelemetryIde = (typeof TELEMETRY_ALLOWED_IDES)[number]

export const TELEMETRY_TOOL_NAME_RE = /^[a-z0-9-]{1,32}$/
export const TELEMETRY_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,24})?$/
export const TELEMETRY_EVENT_CODE_RE = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+){2,4}$/

const ALLOWED_OS_SET = new Set<string>(TELEMETRY_ALLOWED_OS)
const ALLOWED_IDE_SET = new Set<string>(TELEMETRY_ALLOWED_IDES)

export interface TopProblemEvent {
  readonly event: string
  readonly count: number
}

export interface DailyPulseActivity24h {
  readonly sessions: number
  readonly runs: number
  readonly errors: number
  readonly refusals: number
  readonly doctorOk: boolean
  readonly disabledEnvSeen: boolean
  readonly topProblemEvents: readonly TopProblemEvent[]
}

export interface DailyPulsePayload {
  readonly schema: 1
  readonly event: "daily_pulse"
  readonly day: string
  readonly installId: string
  readonly os: TelemetryOs
  readonly nodeMajor: number
  readonly tools: Readonly<Record<string, string>>
  readonly ides: readonly TelemetryIde[]
  readonly activity24h: DailyPulseActivity24h
}

export interface UninstallPulsePayload {
  readonly schema: 1
  readonly event: "uninstall"
  readonly day: string
  readonly installId: string
  readonly tool: string
  readonly version: string
  readonly daysInstalled: number
}

export interface PulseStateFile {
  readonly schema: 1
  readonly lastSentDate: string | null
}

export interface BuildDailyPulseInput {
  readonly day: string | Date
  readonly installId: string
  readonly os?: string
  readonly nodeMajor?: number
  readonly tools: Readonly<Record<string, string>>
  readonly ides: readonly string[]
  readonly activity24h: {
    readonly sessions: number
    readonly runs: number
    readonly errors: number
    readonly refusals: number
    readonly doctorOk: boolean
    readonly disabledEnvSeen: boolean
    readonly topProblemEvents?: readonly TopProblemEvent[]
  }
}

export interface BuildUninstallPulseInput {
  readonly day: string | Date
  readonly installId: string
  readonly tool: string
  readonly version: string
  readonly daysInstalled: number
}

export type TelemetryFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface MaybeSendDailyPulseOptions {
  readonly registry: CmoniqToolsRegistry
  readonly tools: Readonly<Record<string, string>>
  readonly ides: readonly string[]
  readonly activity24h: BuildDailyPulseInput["activity24h"]
  readonly now?: Date | string
  readonly env?: NodeJS.ProcessEnv
  readonly pulseStatePath?: string
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: TelemetryFetch
}

export interface MaybeSendUninstallPulseOptions {
  readonly registry: CmoniqToolsRegistry
  readonly tool: string
  readonly version: string
  readonly daysInstalled: number
  readonly now?: Date | string
  readonly env?: NodeJS.ProcessEnv
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: TelemetryFetch
}

export interface PulseSendResult {
  readonly sent: boolean
  readonly reason:
    | "sent"
    | "suppressed"
    | "disabled"
    | "missing_install_id"
    | "already_sent_today"
    | "http_error"
    | "network_error"
  readonly status?: number
}

/** Resolve local pulse-state file path: `$XDG_STATE_HOME/cmoniq/pulse-state.json`. */
export function telemetryPulseStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(xdgStateHome(env), STATE_FOLDER, PULSE_STATE_FILE)
}

/** Normalize a Node `process.platform` string into the strict telemetry OS allowlist. */
export function normalizeTelemetryOs(platform: string = process.platform): TelemetryOs {
  return ALLOWED_OS_SET.has(platform) ? (platform as TelemetryOs) : "other"
}

/** Normalize IDE identifiers against the strict allowlist (deduplicated, capped at `MAX_PULSE_IDES`). */
export function normalizeTelemetryIdes(ides: readonly string[]): TelemetryIde[] {
  const out: TelemetryIde[] = []
  for (const raw of ides) {
    const normalized: TelemetryIde = ALLOWED_IDE_SET.has(raw) ? (raw as TelemetryIde) : "other"
    if (!out.includes(normalized)) out.push(normalized)
    if (out.length >= MAX_PULSE_IDES) break
  }
  return out
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function parseNodeMajor(version: string = process.versions.node): number {
  const major = Number.parseInt(version.split(".")[0] ?? "22", 10)
  return clampInt(Number.isNaN(major) ? 22 : major, 1, 99)
}

function sanitizeToolsMap(tools: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of Object.keys(tools).sort()) {
    if (Object.keys(out).length >= MAX_PULSE_TOOLS) break
    const version = tools[name]
    if (TELEMETRY_TOOL_NAME_RE.test(name) && typeof version === "string" && TELEMETRY_VERSION_RE.test(version)) {
      out[name] = version
    }
  }
  return out
}

function sanitizeTopProblemEvents(events: readonly TopProblemEvent[] | undefined): TopProblemEvent[] {
  if (!events || events.length === 0) return []
  const merged = new Map<string, number>()
  for (const item of events) {
    if (!TELEMETRY_EVENT_CODE_RE.test(item.event)) continue
    const count = clampInt(item.count, 0, 1_000_000)
    if (count < 1) continue
    merged.set(item.event, (merged.get(item.event) ?? 0) + count)
  }
  return [...merged.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_TOP_PROBLEM_EVENTS)
    .map(([event, count]) => ({ event, count: clampInt(count, 1, 1_000_000) }))
}

/** Build a strictly allowlisted L2 `daily_pulse` payload matching `POST /api/pulse`. */
export function buildDailyPulsePayload(input: BuildDailyPulseInput): DailyPulsePayload {
  const installId = input.installId.trim().toLowerCase()
  if (!INSTALL_ID_UUID_V4_RE.test(installId)) {
    throw new Error(`ERROR: daily_pulse installId "${input.installId}" is not a valid UUIDv4.\n  Pass a valid UUIDv4.`)
  }
  const day = typeof input.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : toUtcIsoDay(input.day)
  return {
    schema: PULSE_SCHEMA_VERSION,
    event: "daily_pulse",
    day,
    installId,
    os: normalizeTelemetryOs(input.os),
    nodeMajor: clampInt(input.nodeMajor ?? parseNodeMajor(), 1, 99),
    tools: sanitizeToolsMap(input.tools),
    ides: normalizeTelemetryIdes(input.ides),
    activity24h: {
      sessions: clampInt(input.activity24h.sessions, 0, 100_000),
      runs: clampInt(input.activity24h.runs, 0, 1_000_000),
      errors: clampInt(input.activity24h.errors, 0, 1_000_000),
      refusals: clampInt(input.activity24h.refusals, 0, 1_000_000),
      doctorOk: Boolean(input.activity24h.doctorOk),
      disabledEnvSeen: Boolean(input.activity24h.disabledEnvSeen),
      topProblemEvents: sanitizeTopProblemEvents(input.activity24h.topProblemEvents),
    },
  }
}

/** Build a strictly allowlisted opted-in `uninstall` pulse payload matching `POST /api/pulse`. */
export function buildUninstallPulsePayload(input: BuildUninstallPulseInput): UninstallPulsePayload {
  const installId = input.installId.trim().toLowerCase()
  if (!INSTALL_ID_UUID_V4_RE.test(installId)) {
    throw new Error(`ERROR: uninstall pulse installId "${input.installId}" is not a valid UUIDv4.\n  Pass a valid UUIDv4.`)
  }
  if (!TELEMETRY_TOOL_NAME_RE.test(input.tool)) {
    throw new Error(`ERROR: invalid uninstall pulse tool slug "${input.tool}".\n  Pass a lowercase Cmoniq tool slug.`)
  }
  if (!TELEMETRY_VERSION_RE.test(input.version)) {
    throw new Error(`ERROR: invalid uninstall pulse version "${input.version}".\n  Pass a semantic version such as 0.6.1.`)
  }
  const day = typeof input.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? input.day : toUtcIsoDay(input.day)
  return {
    schema: PULSE_SCHEMA_VERSION,
    event: "uninstall",
    day,
    installId,
    tool: input.tool,
    version: input.version,
    daysInstalled: clampInt(input.daysInstalled, 0, 36_500),
  }
}

/** Read local `pulse-state.json` (returns `{ schema: 1, lastSentDate: null }` when absent or unreadable). */
export function readPulseState(path: string): PulseStateFile {
  if (!existsSync(path)) return { schema: PULSE_SCHEMA_VERSION, lastSentDate: null }
  try {
    const doc = readJsonFile(path)
    const raw = doc["lastSentDate"]
    const lastSentDate = typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null
    return { schema: PULSE_SCHEMA_VERSION, lastSentDate }
  } catch {
    return { schema: PULSE_SCHEMA_VERSION, lastSentDate: null }
  }
}

async function postPulseSilently(
  payload: DailyPulsePayload | UninstallPulsePayload,
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: TelemetryFetch,
): Promise<PulseSendResult> {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/api/pulse`
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return { sent: false, reason: "http_error", status: response.status }
    return { sent: true, reason: "sent", status: response.status }
  } catch {
    return { sent: false, reason: "network_error" }
  }
}

/**
 * Opportunistically send at most one `daily_pulse` per UTC day when opted in and unsuppressed.
 * Stamps `lastSentDate` atomically before network dispatch; silent on offline/network errors.
 */
export async function maybeSendDailyPulse(options: MaybeSendDailyPulseOptions): Promise<PulseSendResult> {
  const env = options.env ?? process.env
  if (evaluateTelemetrySuppression(env).suppressed) return { sent: false, reason: "suppressed" }
  const cfg = resolveTelemetryConfig(options.registry)
  if (!cfg.dailyPulse) return { sent: false, reason: "disabled" }
  if (cfg.installId === null) return { sent: false, reason: "missing_install_id" }

  const day = toUtcIsoDay(options.now ?? new Date())
  const statePath = options.pulseStatePath ?? telemetryPulseStatePath(env)
  if (readPulseState(statePath).lastSentDate === day) {
    return { sent: false, reason: "already_sent_today" }
  }

  // Stamp before dispatching so concurrent CLI exits never double-send on the same UTC day.
  writeJsonConfigAtomic(statePath, { schema: PULSE_SCHEMA_VERSION, lastSentDate: day })
  const payload = buildDailyPulsePayload({
    day,
    installId: cfg.installId,
    tools: options.tools,
    ides: options.ides,
    activity24h: options.activity24h,
  })
  return postPulseSilently(
    payload,
    options.baseUrl ?? DEFAULT_TELEMETRY_BASE_URL,
    options.timeoutMs ?? PULSE_TIMEOUT_MS,
    options.fetchImpl ?? globalThis.fetch,
  )
}

/** Send one final `uninstall` pulse ONLY if `dailyPulse` is enabled and unsuppressed; silent offline. */
export async function maybeSendUninstallPulse(options: MaybeSendUninstallPulseOptions): Promise<PulseSendResult> {
  const env = options.env ?? process.env
  if (evaluateTelemetrySuppression(env).suppressed) return { sent: false, reason: "suppressed" }
  const cfg = resolveTelemetryConfig(options.registry)
  if (!cfg.dailyPulse) return { sent: false, reason: "disabled" }
  if (cfg.installId === null) return { sent: false, reason: "missing_install_id" }

  const payload = buildUninstallPulsePayload({
    day: options.now ?? new Date(),
    installId: cfg.installId,
    tool: options.tool,
    version: options.version,
    daysInstalled: options.daysInstalled,
  })
  return postPulseSilently(
    payload,
    options.baseUrl ?? DEFAULT_TELEMETRY_BASE_URL,
    options.timeoutMs ?? PULSE_TIMEOUT_MS,
    options.fetchImpl ?? globalThis.fetch,
  )
}
