/**
 * Allowlist-only L1 qualitative feedback builder (with fail-closed redaction gate)
 * and explicit user-triggered sender for `POST https://cmoniq.eu/api/feedback`.
 */
import { describeValue } from "./describe-value.js"
import { DEFAULT_TELEMETRY_BASE_URL } from "./telemetry-config.js"
import {
  normalizeTelemetryOs,
  TELEMETRY_ALLOWED_IDES,
  TELEMETRY_EVENT_CODE_RE,
  TELEMETRY_TOOL_NAME_RE,
  TELEMETRY_VERSION_RE,
  type TelemetryFetch,
  type TelemetryIde,
  type TelemetryOs,
} from "./telemetry-pulse.js"
import { homeDir } from "./xdg-paths.js"

export const FEEDBACK_SCHEMA_VERSION = 1
export const MAX_FEEDBACK_SUMMARY_LEN = 280
export const FEEDBACK_TIMEOUT_MS = 5000

export const FEEDBACK_ORIGINS = ["human", "agent_assisted"] as const
export type FeedbackOrigin = (typeof FEEDBACK_ORIGINS)[number]

export const FEEDBACK_CATEGORIES = [
  "praise",
  "false_refusal",
  "deadlock",
  "install_stall",
  "cli_error",
  "docs_gap",
  "feature_request",
  "uninstall",
  "other",
] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]

const ORIGIN_SET = new Set<string>(FEEDBACK_ORIGINS)
const CATEGORY_SET = new Set<string>(FEEDBACK_CATEGORIES)
const IDE_SET = new Set<string>(TELEMETRY_ALLOWED_IDES)

/** Fail-closed error thrown when feedback redaction is missing or fails. */
export class TelemetryRedactionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "TelemetryRedactionError"
  }
}

export interface FeedbackPayload {
  readonly schema: 1
  readonly origin: FeedbackOrigin
  readonly tool: string
  readonly version: string
  readonly ide: TelemetryIde | ""
  readonly os: TelemetryOs | ""
  readonly category: FeedbackCategory
  readonly rating: number | null
  readonly eventCode: string
  readonly summary: string
}

export interface BuildFeedbackInput {
  readonly origin: FeedbackOrigin
  readonly tool: string
  readonly version?: string
  readonly ide?: string
  readonly os?: string
  readonly category: FeedbackCategory
  readonly rating?: number | null
  readonly eventCode?: string
  readonly summary?: string
  /** Required fail-closed redactor (for example `redactText` from `@cmoniq/cmoniq-logging`). */
  readonly redact: (text: string) => string
  readonly env?: NodeJS.ProcessEnv
}

export interface BuiltFeedbackResult {
  readonly payload: FeedbackPayload
  readonly redacted: boolean
  readonly truncated: boolean
}

export interface SendFeedbackOptions {
  readonly baseUrl?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: TelemetryFetch
}

export interface SendFeedbackResult {
  readonly ok: true
  readonly status: number
  readonly recorded: boolean
}

const UNIX_HOME_PATH_RE = /(?:\/home\/[^/\s"'`]+|\/Users\/[^/\s"'`]+)(?:\/[^\s"'`,;)]*)*/g
const WIN_HOME_PATH_RE = /[A-Za-z]:\\Users\\[^\\\s"'`]+(?:\\[^\s"'`,;)]*)*/g

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Scrub local home directory paths so personal usernames and workspace paths never leave the machine. */
export function scrubLocalPaths(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text
  const home = homeDir(env).replace(/[/\\]+$/, "")
  if (home.length >= 3) {
    const homeRe = new RegExp(`${escapeRegexLiteral(home)}(?:[/\\\\][^\\s"'\\\`,;)]*)*`, "g")
    out = out.replace(homeRe, "[PATH]")
  }
  out = out.replace(UNIX_HOME_PATH_RE, "[PATH]")
  out = out.replace(WIN_HOME_PATH_RE, "[PATH]")
  return out
}

function normalizeSummaryText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Validate and redact an L1 qualitative feedback payload; fails closed if redaction throws. */
export function buildFeedbackPayload(input: BuildFeedbackInput): BuiltFeedbackResult {
  if (typeof input.redact !== "function") {
    throw new TelemetryRedactionError(
      "REFUSED: feedback payload requires a redaction function (fail-closed).\n  Pass redactText from @cmoniq/cmoniq-logging.",
    )
  }
  if (!ORIGIN_SET.has(input.origin)) {
    throw new Error(
      `REFUSED: feedback origin ${describeValue(input.origin)} is invalid.\n  Use one of: ${FEEDBACK_ORIGINS.join(", ")}.`,
    )
  }
  if (!TELEMETRY_TOOL_NAME_RE.test(input.tool)) {
    throw new Error(`REFUSED: feedback tool slug ${describeValue(input.tool)} is invalid.\n  Pass a lowercase Cmoniq tool slug.`)
  }
  const version = (input.version ?? "").trim()
  if (version !== "" && !TELEMETRY_VERSION_RE.test(version)) {
    throw new Error(`REFUSED: feedback version ${describeValue(version)} is not a valid semantic version.\n  Pass empty or X.Y.Z.`)
  }
  const rawIde = (input.ide ?? "").trim()
  let ide: TelemetryIde | "" = ""
  if (rawIde !== "") {
    if (!IDE_SET.has(rawIde)) {
      throw new Error(`REFUSED: unknown feedback IDE ${describeValue(rawIde)}.\n  Use one of: ${TELEMETRY_ALLOWED_IDES.join(", ")}.`)
    }
    ide = rawIde as TelemetryIde
  }
  const os: TelemetryOs | "" = input.os === "" ? "" : normalizeTelemetryOs(input.os)
  if (!CATEGORY_SET.has(input.category)) {
    throw new Error(
      `REFUSED: feedback category ${describeValue(input.category)} is invalid.\n  Use one of: ${FEEDBACK_CATEGORIES.join(", ")}.`,
    )
  }

  let rating: number | null = null
  if (input.rating !== undefined && input.rating !== null) {
    if (input.origin === "agent_assisted") {
      throw new Error(
        'REFUSED: feedback "rating" is human-only and must be omitted/null for origin "agent_assisted".\n  Remove --rating or submit as human.',
      )
    }
    if (typeof input.rating !== "number" || !Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
      throw new Error(`REFUSED: feedback rating ${describeValue(input.rating)} must be an integer between 1 and 5.`)
    }
    rating = input.rating
  }

  const eventCode = (input.eventCode ?? "").trim()
  if (eventCode !== "" && !TELEMETRY_EVENT_CODE_RE.test(eventCode)) {
    throw new Error(
      `REFUSED: feedback eventCode ${describeValue(eventCode)} is not a canonical <program>.<subject>.<outcome> code.`,
    )
  }

  const rawSummary = normalizeSummaryText(input.summary ?? "")
  let scrubbed = ""
  let redacted = false
  if (rawSummary !== "") {
    let afterRedactor: string
    try {
      afterRedactor = input.redact(rawSummary)
    } catch (cause) {
      throw new TelemetryRedactionError(
        "REFUSED: redacting feedback summary failed — nothing was prepared or sent.\n  Fix the redactor rule configuration and retry.",
        { cause },
      )
    }
    if (typeof afterRedactor !== "string") {
      throw new TelemetryRedactionError("REFUSED: redactor returned a non-string value for feedback summary.")
    }
    const afterPaths = normalizeSummaryText(scrubLocalPaths(afterRedactor, input.env))
    redacted = afterPaths !== rawSummary
    scrubbed = afterPaths
  }

  const truncated = scrubbed.length > MAX_FEEDBACK_SUMMARY_LEN
  const summary = truncated ? scrubbed.slice(0, MAX_FEEDBACK_SUMMARY_LEN).trimEnd() : scrubbed
  if (summary === "" && rating === null) {
    throw new Error('REFUSED: feedback requires either a non-empty "--summary" or a human "--rating" (1..5).')
  }

  return {
    payload: {
      schema: FEEDBACK_SCHEMA_VERSION,
      origin: input.origin,
      tool: input.tool,
      version,
      ide,
      os,
      category: input.category,
      rating,
      eventCode,
      summary,
    },
    redacted,
    truncated,
  }
}

/** Explicitly post a built L1 feedback payload to `POST /api/feedback`; fails loudly on errors. */
export async function sendFeedbackPayload(
  payload: FeedbackPayload,
  options: SendFeedbackOptions = {},
): Promise<SendFeedbackResult> {
  if (payload.origin === "agent_assisted" && payload.rating !== null) {
    throw new Error('REFUSED: cannot send agent_assisted feedback carrying a non-null rating.')
  }
  if (payload.summary === "" && payload.rating === null) {
    throw new Error("REFUSED: cannot send empty feedback without a summary or rating.")
  }
  const baseUrl = (options.baseUrl ?? DEFAULT_TELEMETRY_BASE_URL).replace(/\/+$/, "")
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? FEEDBACK_TIMEOUT_MS
  const endpoint = `${baseUrl}/api/feedback`

  // connection: outside — the feedback service of Cmoniq
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  })

  if (!response.ok) {
    let detail = ""
    try {
      const body = (await response.json()) as { error?: unknown }
      if (typeof body?.error === "string") detail = `: ${body.error}`
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(
      `ERROR: feedback submission to ${endpoint} failed with HTTP ${response.status}${detail}.\n  Check network connectivity and try again.`,
    )
  }

  let recorded = true
  try {
    const body = (await response.json()) as { recorded?: unknown }
    if (typeof body?.recorded === "boolean") recorded = body.recorded
  } catch {
    // treat 2xx without JSON body as recorded
  }
  return { ok: true, status: response.status, recorded }
}
