/**
 * Validation and read/write helpers for optional per-tool `paused` metadata in `cmoniq-tools.json`.
 *
 * Pause state is operational and orthogonal to runtime enablement (`enabled`, `ides`,
 * `CMONIQ_DISABLED`): a tool entry may hold a `paused` object while staying enabled.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"

/** ISO-8601 timestamp with a required timezone designator (`Z`, `±HH:MM`, or `±HHMM`). */
const ISO_8601_WITH_TIMEZONE_PATTERN =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.\d{1,9})?(?<tz>Z|[+-](?<tzHour>\d{2}):?(?<tzMinute>\d{2}))$/

/** ISO-8601 date-time without a timezone designator, matched only to report a clearer cause. */
const ISO_8601_WITHOUT_TIMEZONE_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?$/

/** Structured operational pause metadata stored under `tools.<tool>.paused`. */
export interface CmoniqToolPause {
  /** Non-empty explanation of why the tool is paused. */
  readonly reason: string
  /** ISO-8601 timestamp with timezone designator recording when the pause started. */
  readonly since: string
  /** Non-empty author identifier recording who set the pause. */
  readonly by: string
  /** Unknown nested fields preserved on round-trip. */
  readonly [field: string]: unknown
}

/** Validate an optional `paused` field on a tool entry; returns `undefined` when absent. */
export function validateToolPause(
  path: string,
  toolName: string,
  rawPaused: unknown,
): CmoniqToolPause | undefined {
  if (rawPaused === undefined) return undefined
  return validatePresentToolPause(path, toolName, rawPaused)
}

/** Validate a required `paused` object for a tool entry and preserve unknown nested fields. */
export function validatePresentToolPause(
  path: string,
  toolName: string,
  rawPaused: unknown,
): CmoniqToolPause {
  if (!isPlainObject(rawPaused)) {
    throw new Error(
      pauseRefusal(
        path,
        toolName,
        `holds ${describeValue(rawPaused)} instead of an object for "paused"`,
      ),
    )
  }

  validateNonEmptyField(path, toolName, rawPaused, "reason")
  validateSinceField(path, toolName, rawPaused)
  validateNonEmptyField(path, toolName, rawPaused, "by")

  return { ...rawPaused } as CmoniqToolPause
}

/** Validate a required non-empty trimmed string field (`reason` or `by`) inside `paused`. */
function validateNonEmptyField(
  path: string,
  toolName: string,
  paused: Record<string, unknown>,
  field: "reason" | "by",
): void {
  if (!Object.hasOwn(paused, field) || paused[field] === undefined) {
    throw new Error(pauseRefusal(path, toolName, `is missing required "paused.${field}" string`))
  }
  const value = paused[field]
  if (typeof value !== "string") {
    throw new Error(
      pauseRefusal(
        path,
        toolName,
        `holds ${describeValue(value)} instead of a string for "paused.${field}"`,
      ),
    )
  }
  if (value.trim().length === 0) {
    throw new Error(
      pauseRefusal(path, toolName, `holds an empty or whitespace-only string for "paused.${field}"`),
    )
  }
}

/** Validate `paused.since` as a strict calendar-valid ISO-8601 timestamp with a timezone designator. */
function validateSinceField(
  path: string,
  toolName: string,
  paused: Record<string, unknown>,
): void {
  if (!Object.hasOwn(paused, "since") || paused["since"] === undefined) {
    throw new Error(pauseRefusal(path, toolName, `is missing required "paused.since" ISO-8601 timestamp`))
  }
  const value = paused["since"]
  if (typeof value !== "string") {
    throw new Error(
      pauseRefusal(
        path,
        toolName,
        `holds ${describeValue(value)} instead of an ISO-8601 timestamp string for "paused.since"`,
      ),
    )
  }
  if (value.trim().length === 0) {
    throw new Error(
      pauseRefusal(path, toolName, `holds an empty or whitespace-only string for "paused.since"`),
    )
  }
  if (ISO_8601_WITHOUT_TIMEZONE_PATTERN.test(value)) {
    throw new Error(
      pauseRefusal(
        path,
        toolName,
        `holds a timezone-less ISO-8601 timestamp ${JSON.stringify(value)} for "paused.since"`,
      ),
    )
  }
  if (!isValidIso8601WithTimezone(value)) {
    throw new Error(
      pauseRefusal(
        path,
        toolName,
        `holds an invalid ISO-8601 timestamp ${JSON.stringify(value)} for "paused.since"`,
      ),
    )
  }
}

/** Check calendar and clock validity for an ISO-8601 timestamp carrying a timezone designator. */
export function isValidIso8601WithTimezone(value: string): boolean {
  const groups = ISO_8601_WITH_TIMEZONE_PATTERN.exec(value)?.groups
  if (groups === undefined) return false

  const year = Number(groups["year"])
  const month = Number(groups["month"])
  const day = Number(groups["day"])
  const hour = Number(groups["hour"])
  const minute = Number(groups["minute"])
  const second = Number(groups["second"])

  if (month < 1 || month > 12) return false
  // Day 0 of the following month yields the exact last calendar day of `month` (including leap years).
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (day < 1 || day > maxDay) return false
  if (hour > 23 || minute > 59 || second > 59) return false

  if (groups["tz"] !== "Z") {
    const tzHour = Number(groups["tzHour"])
    const tzMinute = Number(groups["tzMinute"])
    if (tzHour > 23 || tzMinute > 59) return false
  }
  return true
}

/** Format a refusal naming the registry path, tool name, cause, and recovery action. */
function pauseRefusal(path: string, toolName: string, cause: string): string {
  return [
    `ERROR: the tools registry ${path} ${cause} for the tool "${toolName}".`,
    `  Fix "tools.${toolName}.paused" in ${path} to { "reason": "<text>", "since": "<ISO-8601 with timezone>", "by": "<author>" }, or remove "paused".`,
  ].join("\n")
}
