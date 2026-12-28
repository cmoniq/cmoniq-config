/**
 * Shared CLI runners for `<tool> telemetry ...` and `<tool> feedback ...`
 * so all 7 user-facing Cmoniq CLIs expose identical flags, refusals, and JSON output.
 */
import { existsSync } from "node:fs"
import {
  DEFAULT_TELEMETRY_BASE_URL,
  disableTelemetry,
  enableTelemetryDailyPulse,
  evaluateTelemetrySuppression,
  muteTelemetryCheckIns,
  resetTelemetryInstallId,
  resolveTelemetryConfig,
} from "./telemetry-config.js"
import {
  buildFeedbackPayload,
  FEEDBACK_CATEGORIES,
  FEEDBACK_ORIGINS,
  sendFeedbackPayload,
  type FeedbackCategory,
  type FeedbackOrigin,
} from "./telemetry-feedback.js"
import {
  buildDailyPulsePayload,
  PREVIEW_PLACEHOLDER_INSTALL_ID,
  readPulseState,
  telemetryPulseStatePath,
  type DailyPulseActivity24h,
  type TelemetryFetch,
  type TopProblemEvent,
} from "./telemetry-pulse.js"
import { closurePreIdleProbability, markCheckInEngaged } from "./telemetry-checkin.js"
import { readUsageState, telemetryUsageStatePath, toUtcIsoDay, writeUsageState } from "./telemetry-usage-state.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry } from "./tools-registry.js"

export interface TelemetryCliContext {
  readonly tool: string
  readonly version: string
  readonly env?: NodeJS.ProcessEnv
  readonly registryPath?: string
  readonly usageStatePath?: string
  readonly pulseStatePath?: string
  readonly baseUrl?: string
  readonly now?: Date | string
  readonly toolsVersions?: Readonly<Record<string, string>>
  readonly detectedIdes?: readonly string[]
  readonly doctorOk?: boolean
  readonly topProblemEvents?: readonly TopProblemEvent[]
  readonly generateId?: () => string
}

export interface FeedbackCliContext {
  readonly tool: string
  readonly version: string
  readonly redact: (text: string) => string
  readonly env?: NodeJS.ProcessEnv
  readonly usageStatePath?: string
  readonly baseUrl?: string
  readonly fetchImpl?: TelemetryFetch
}

export interface CliCommandOutput {
  readonly text: string
  readonly data: unknown
}

function engageUsageStateIfPresent(usagePath: string): void {
  if (!existsSync(usagePath)) return
  try {
    const state = readUsageState(usagePath)
    if (state.pendingCheckInAt !== null || state.ignoredCount > 0) {
      writeUsageState(usagePath, markCheckInEngaged(state))
    }
  } catch {
    // never block explicit user consent toggles on an auxiliary local state file
  }
}

/** Execute `<tool> telemetry <status|preview|enable|mute|disable|reset-id> [--json]`. */
export function runTelemetryCliCommand(args: readonly string[], ctx: TelemetryCliContext): CliCommandOutput {
  const env = ctx.env ?? process.env
  const registryPath = ctx.registryPath ?? cmoniqToolsPath(env)
  const usagePath = ctx.usageStatePath ?? telemetryUsageStatePath(env)
  const pulsePath = ctx.pulseStatePath ?? telemetryPulseStatePath(env)
  const baseUrl = ctx.baseUrl ?? DEFAULT_TELEMETRY_BASE_URL

  let subcommand = "status"
  let json = false
  let subcommandSet = false
  for (const arg of args) {
    if (arg === "--json") {
      json = true
    } else if (!arg.startsWith("-") && !subcommandSet) {
      subcommand = arg
      subcommandSet = true
    } else {
      throw new Error(
        `REFUSED: unknown argument "${arg}" for "${ctx.tool} telemetry".\n  Usage: ${ctx.tool} telemetry [status|preview|enable|mute|disable|reset-id] [--json]`,
      )
    }
  }

  const out = (data: unknown, lines: readonly string[]): CliCommandOutput => ({
    data,
    text: json ? JSON.stringify(data, null, 2) : lines.join("\n"),
  })

  if (subcommand === "enable") {
    const cfg = enableTelemetryDailyPulse(registryPath, { generateId: ctx.generateId })
    engageUsageStateIfPresent(usagePath)
    return out(cfg, [
      `Enabled daily anonymous health pulse (installId=${cfg.installId}).`,
      `Inspect exact payload anytime with: ${ctx.tool} telemetry preview`,
    ])
  }
  if (subcommand === "mute") {
    const cfg = muteTelemetryCheckIns(registryPath)
    engageUsageStateIfPresent(usagePath)
    return out(cfg, [`Muted local check-ins (checkIns=false, dailyPulse=${cfg.dailyPulse}).`])
  }
  if (subcommand === "disable") {
    const cfg = disableTelemetry(registryPath)
    engageUsageStateIfPresent(usagePath)
    return out(cfg, ["Disabled telemetry and local check-ins (dailyPulse=false, checkIns=false, installId=null)."])
  }
  if (subcommand === "reset-id") {
    const cfg = resetTelemetryInstallId(registryPath, { generateId: ctx.generateId })
    return out(cfg, [`Rotated telemetry installId to ${cfg.installId}.`])
  }

  const registry = readCmoniqToolsRegistry(registryPath)
  const resolved = resolveTelemetryConfig(registry)
  const suppression = evaluateTelemetrySuppression(env)
  const pulseState = readPulseState(pulsePath)
  const usage = readUsageState(usagePath)

  if (subcommand === "status") {
    const data = {
      ...resolved,
      suppressed: suppression.suppressed,
      suppressionReason: suppression.reason,
      lastSentDate: pulseState.lastSentDate,
      endpoint: `${baseUrl.replace(/\/+$/, "")}/api/pulse`,
      closures: {
        close_task: { ...usage.closures.close_task, score: Number(closurePreIdleProbability(usage.closures.close_task).toFixed(3)) },
        pr_create: { ...usage.closures.pr_create, score: Number(closurePreIdleProbability(usage.closures.pr_create).toFixed(3)) },
      },
    }
    return out(data, [
      `dailyPulse: ${data.dailyPulse}`,
      `checkIns: ${data.checkIns}`,
      `installId: ${data.installId ?? "(none)"}`,
      `suppressed: ${data.suppressed ? data.suppressionReason : "no"}`,
      `lastSentDate: ${data.lastSentDate ?? "(never)"}`,
      `endpoint: ${data.endpoint}`,
    ])
  }

  if (subcommand === "preview") {
    const day = toUtcIsoDay(ctx.now ?? new Date())
    const todayBucket = usage.days[day] ?? { sessions: 0, runs: 0, errors: 0, refusals: 0 }
    const activity24h: DailyPulseActivity24h = {
      sessions: todayBucket.sessions,
      runs: todayBucket.runs,
      errors: todayBucket.errors,
      refusals: todayBucket.refusals,
      doctorOk: ctx.doctorOk ?? true,
      disabledEnvSeen: suppression.reason === "CMONIQ_DISABLED",
      topProblemEvents: ctx.topProblemEvents ?? [],
    }
    const payload = buildDailyPulsePayload({
      day,
      installId: resolved.installId ?? PREVIEW_PLACEHOLDER_INSTALL_ID,
      tools: ctx.toolsVersions ?? { [ctx.tool]: ctx.version },
      ides: ctx.detectedIdes ?? Object.keys(registry.ides ?? {}),
      activity24h,
    })
    return { data: payload, text: JSON.stringify(payload, null, 2) }
  }

  throw new Error(
    `REFUSED: unknown telemetry subcommand "${subcommand}".\n  Use one of: status, preview, enable, mute, disable, reset-id.`,
  )
}

/** Execute `<tool> feedback [--rating 1-5] [--category <cat>] [--summary <text>] [--origin human|agent_assisted] [--dry-run|--send] [--json]`. */
export async function runFeedbackCliCommand(
  args: readonly string[],
  ctx: FeedbackCliContext,
): Promise<CliCommandOutput> {
  const env = ctx.env ?? process.env
  const usagePath = ctx.usageStatePath ?? telemetryUsageStatePath(env)

  let rating: number | null = null
  let category: FeedbackCategory = "other"
  let summary = ""
  let origin: FeedbackOrigin = "human"
  let ide = ""
  let eventCode = ""
  let send = false
  let dryRunExplicit = false
  let json = false

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    if (arg === "--send") {
      send = true
      continue
    }
    if (arg === "--dry-run") {
      dryRunExplicit = true
      continue
    }
    if (arg === "--json") {
      json = true
      continue
    }
    const requireValue = (): string => {
      const next = args[i + 1]
      if (next === undefined || next.startsWith("-")) {
        throw new Error(`REFUSED: option "${arg}" requires a value.\n  Run: ${ctx.tool} feedback --help`)
      }
      i += 1
      return next
    }
    if (arg === "--rating") {
      const raw = requireValue()
      const parsed = Number(raw)
      if (!Number.isInteger(parsed)) {
        throw new Error(`REFUSED: --rating must be an integer between 1 and 5 (got "${raw}").\n  Run: ${ctx.tool} feedback --help`)
      }
      rating = parsed
    } else if (arg === "--category") {
      const raw = requireValue()
      if (!FEEDBACK_CATEGORIES.includes(raw as FeedbackCategory)) {
        throw new Error(`REFUSED: unknown --category "${raw}".\n  Use one of: ${FEEDBACK_CATEGORIES.join(", ")}.`)
      }
      category = raw as FeedbackCategory
    } else if (arg === "--summary") {
      summary = requireValue()
    } else if (arg === "--origin") {
      const raw = requireValue()
      if (!FEEDBACK_ORIGINS.includes(raw as FeedbackOrigin)) {
        throw new Error(`REFUSED: unknown --origin "${raw}".\n  Use one of: ${FEEDBACK_ORIGINS.join(", ")}.`)
      }
      origin = raw as FeedbackOrigin
    } else if (arg === "--ide") {
      ide = requireValue()
    } else if (arg === "--event-code") {
      eventCode = requireValue()
    } else {
      throw new Error(
        `REFUSED: unknown argument "${arg}" for "${ctx.tool} feedback".\n  Valid flags: --rating, --category, --summary, --origin, --ide, --event-code, --dry-run, --send, --json\n  Run: ${ctx.tool} feedback --help`,
      )
    }
  }

  if (send && dryRunExplicit) {
    throw new Error('REFUSED: cannot combine "--dry-run" and "--send".\n  Pass either --dry-run (preview) or --send (submit).')
  }

  const built = buildFeedbackPayload({
    origin,
    tool: ctx.tool,
    version: ctx.version,
    ide,
    category,
    rating,
    eventCode,
    summary,
    redact: ctx.redact,
    env,
  })

  if (!send) {
    const preview = { dryRun: true, ...built }
    const lines = [
      JSON.stringify(built.payload, null, 2),
      built.redacted ? "Note: sensitive tokens or local paths were redacted in the summary above." : "",
      `Dry run only (nothing sent). Re-run with --send after reviewing the payload above.`,
    ].filter(Boolean)
    return { data: preview, text: json ? JSON.stringify(preview, null, 2) : lines.join("\n") }
  }

  const sent = await sendFeedbackPayload(built.payload, {
    baseUrl: ctx.baseUrl,
    fetchImpl: ctx.fetchImpl,
  })
  engageUsageStateIfPresent(usagePath)
  const result = { sent: true, ...sent, payload: built.payload, redacted: built.redacted, truncated: built.truncated }
  return {
    data: result,
    text: json
      ? JSON.stringify(result, null, 2)
      : `Feedback submitted (${sent.recorded ? "recorded" : "accepted"}). Thank you!`,
  }
}
