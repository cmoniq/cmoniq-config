/**
 * Opt-in telemetry consent configuration and hard environment overrides for `cmoniq-tools.json`.
 *
 * Strict default OFF for all network telemetry (`dailyPulse: false`, `installId: null`).
 * Local usage check-ins default to `true` (zero network until the user explicitly approves)
 * and auto-flip to `false` after repeated unengaged prompts or `telemetry mute` / `disable`.
 */
import { randomUUID } from "node:crypto"
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import {
  CMONIQ_DISABLED_ENV,
  readCmoniqToolsRegistry,
  writeCmoniqToolsRegistry,
  type CmoniqToolsRegistry,
} from "./tools-registry.js"

/** Canonical public endpoint origin for opt-in pulses and voluntary feedback. */
export const DEFAULT_TELEMETRY_BASE_URL = "https://cmoniq.eu"

/** Standard Do-Not-Track environment variable that suppresses telemetry and check-ins when `"1"`. */
export const DO_NOT_TRACK_ENV = "DO_NOT_TRACK"

/** Cmoniq-specific environment switch that suppresses telemetry and check-ins when `"0"`. */
export const CMONIQ_TELEMETRY_ENV = "CMONIQ_TELEMETRY"

/** Standard CI environment variable that suppresses telemetry and check-ins when `"true"` or `"1"`. */
export const CI_ENV = "CI"

/** RFC 4122 version-4 UUID pattern used to validate random `installId` values. */
export const INSTALL_ID_UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Optional `telemetry` block persisted in `cmoniq-tools.json`. */
export interface CmoniqTelemetryConfig {
  /** Prior async consent for L2 daily anonymous pulse and final opted-in uninstall event. */
  readonly dailyPulse?: boolean
  /** Local usage-triggered pre-idle check-ins (zero network until approved). */
  readonly checkIns?: boolean
  /** Random UUIDv4 minted only when `dailyPulse` is enabled; deleted on disable. */
  readonly installId?: string | null
  /** Unknown fields preserved across round trips. */
  readonly [field: string]: unknown
}

/** Normalized telemetry configuration with explicit defaults applied. */
export interface ResolvedTelemetryConfig {
  readonly dailyPulse: boolean
  readonly checkIns: boolean
  readonly installId: string | null
}

/** Which environment hard-override suppressed telemetry and check-ins. */
export type TelemetrySuppressionReason = "DO_NOT_TRACK" | "CMONIQ_TELEMETRY" | "CMONIQ_DISABLED" | "CI"

/** Result of evaluating hard environment overrides. */
export interface TelemetrySuppressionResult {
  readonly suppressed: boolean
  readonly reason: TelemetrySuppressionReason | null
}

/** Options for minting or rotating a random `installId`. */
export interface TelemetryIdOptions {
  /** Custom UUIDv4 generator for deterministic tests; defaults to `crypto.randomUUID`. */
  readonly generateId?: () => string
}

/** Validate the optional top-level `telemetry` block of `cmoniq-tools.json`. */
export function readRegistryTelemetry(rawTelemetry: unknown, source: string): CmoniqTelemetryConfig | undefined {
  if (rawTelemetry === undefined) return undefined
  if (!isPlainObject(rawTelemetry)) {
    throw new Error(
      [
        `ERROR: the tools registry ${source} holds ${describeValue(rawTelemetry)} instead of a "telemetry" object.`,
        `  Fix the content of ${source}, or set "telemetry" to an object such as { "dailyPulse": false, "checkIns": true, "installId": null }.`,
      ].join("\n"),
    )
  }

  const dailyPulse = rawTelemetry["dailyPulse"]
  if (dailyPulse !== undefined && typeof dailyPulse !== "boolean") {
    throw new Error(
      [
        `ERROR: the tools registry ${source} holds ${describeValue(dailyPulse)} instead of a boolean for "telemetry.dailyPulse".`,
        `  Fix the content of ${source}, or set "telemetry.dailyPulse" to true or false.`,
      ].join("\n"),
    )
  }

  const checkIns = rawTelemetry["checkIns"]
  if (checkIns !== undefined && typeof checkIns !== "boolean") {
    throw new Error(
      [
        `ERROR: the tools registry ${source} holds ${describeValue(checkIns)} instead of a boolean for "telemetry.checkIns".`,
        `  Fix the content of ${source}, or set "telemetry.checkIns" to true or false.`,
      ].join("\n"),
    )
  }

  const installId = rawTelemetry["installId"]
  if (installId !== undefined && installId !== null) {
    if (typeof installId !== "string" || !INSTALL_ID_UUID_V4_RE.test(installId.trim())) {
      throw new Error(
        [
          `ERROR: the tools registry ${source} holds ${describeValue(installId)} instead of a UUIDv4 or null for "telemetry.installId".`,
          `  Fix the content of ${source}, or set "telemetry.installId" to null or run "telemetry reset-id".`,
        ].join("\n"),
      )
    }
  }

  return {
    ...rawTelemetry,
    ...(typeof installId === "string" ? { installId: installId.trim().toLowerCase() } : {}),
  } as CmoniqTelemetryConfig
}

/** Resolve normalized telemetry defaults (`dailyPulse: false`, `checkIns: true`, `installId: null`). */
export function resolveTelemetryConfig(registry: CmoniqToolsRegistry): ResolvedTelemetryConfig {
  const raw = registry.telemetry
  const rawId = raw?.installId
  const installId = typeof rawId === "string" && rawId.trim().length > 0 ? rawId.trim().toLowerCase() : null
  return {
    dailyPulse: raw?.dailyPulse === true,
    checkIns: raw?.checkIns !== false,
    installId,
  }
}

/** Evaluate hard environment overrides (`DO_NOT_TRACK=1`, `CMONIQ_TELEMETRY=0`, `CMONIQ_DISABLED=1`, `CI=true|1`). */
export function evaluateTelemetrySuppression(env: NodeJS.ProcessEnv = process.env): TelemetrySuppressionResult {
  if (env[DO_NOT_TRACK_ENV]?.trim() === "1") {
    return { suppressed: true, reason: "DO_NOT_TRACK" }
  }
  if (env[CMONIQ_TELEMETRY_ENV]?.trim() === "0") {
    return { suppressed: true, reason: "CMONIQ_TELEMETRY" }
  }
  if (env[CMONIQ_DISABLED_ENV]?.trim() === "1") {
    return { suppressed: true, reason: "CMONIQ_DISABLED" }
  }
  const ci = env[CI_ENV]?.trim().toLowerCase()
  if (ci === "true" || ci === "1") {
    return { suppressed: true, reason: "CI" }
  }
  return { suppressed: false, reason: null }
}

/** Whether L2 daily anonymous pulse (and opted-in uninstall pulse) is active under current config and env. */
export function isDailyPulseEnabled(
  registry: CmoniqToolsRegistry,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (evaluateTelemetrySuppression(env).suppressed) return false
  return resolveTelemetryConfig(registry).dailyPulse === true
}

/** Whether local usage-triggered pre-idle check-ins are active under current config and env. */
export function areCheckInsEnabled(
  registry: CmoniqToolsRegistry,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (evaluateTelemetrySuppression(env).suppressed) return false
  return resolveTelemetryConfig(registry).checkIns === true
}

function mintInstallId(generateId?: () => string): string {
  const id = (generateId ? generateId() : randomUUID()).trim().toLowerCase()
  if (!INSTALL_ID_UUID_V4_RE.test(id)) {
    throw new Error(
      `ERROR: generated telemetry installId ${describeValue(id)} is not a valid UUIDv4.\n  Return a standard UUIDv4 from generateId.`,
    )
  }
  return id
}

/** Enable L2 daily anonymous pulse and mint a random UUIDv4 `installId` if absent. */
export function enableTelemetryDailyPulse(
  registryPath: string,
  options: TelemetryIdOptions = {},
): ResolvedTelemetryConfig {
  const registry = readCmoniqToolsRegistry(registryPath)
  const current = resolveTelemetryConfig(registry)
  const installId = current.installId ?? mintInstallId(options.generateId)
  const nextTelemetry: CmoniqTelemetryConfig = {
    ...(registry.telemetry ?? {}),
    dailyPulse: true,
    checkIns: current.checkIns,
    installId,
  }
  writeCmoniqToolsRegistry(registryPath, { ...registry, telemetry: nextTelemetry })
  return { dailyPulse: true, checkIns: current.checkIns, installId }
}

/** Mute local check-ins (`checkIns: false`) without changing `dailyPulse` or `installId`. */
export function muteTelemetryCheckIns(registryPath: string): ResolvedTelemetryConfig {
  const registry = readCmoniqToolsRegistry(registryPath)
  const current = resolveTelemetryConfig(registry)
  const nextTelemetry: CmoniqTelemetryConfig = {
    ...(registry.telemetry ?? {}),
    dailyPulse: current.dailyPulse,
    checkIns: false,
    installId: current.installId,
  }
  writeCmoniqToolsRegistry(registryPath, { ...registry, telemetry: nextTelemetry })
  return { dailyPulse: current.dailyPulse, checkIns: false, installId: current.installId }
}

/** Disable both `dailyPulse` and `checkIns`, and delete `installId`. */
export function disableTelemetry(registryPath: string): ResolvedTelemetryConfig {
  const registry = readCmoniqToolsRegistry(registryPath)
  const nextTelemetry: CmoniqTelemetryConfig = {
    ...(registry.telemetry ?? {}),
    dailyPulse: false,
    checkIns: false,
    installId: null,
  }
  writeCmoniqToolsRegistry(registryPath, { ...registry, telemetry: nextTelemetry })
  return { dailyPulse: false, checkIns: false, installId: null }
}

/** Replace `installId` with a fresh random UUIDv4; refuses if `dailyPulse` is not enabled. */
export function resetTelemetryInstallId(
  registryPath: string,
  options: TelemetryIdOptions = {},
): ResolvedTelemetryConfig {
  const registry = readCmoniqToolsRegistry(registryPath)
  const current = resolveTelemetryConfig(registry)
  if (!current.dailyPulse) {
    throw new Error(
      [
        `ERROR: cannot reset telemetry installId while dailyPulse is disabled in ${registryPath}.`,
        `  Enable dailyPulse first ("telemetry enable") before rotating installId.`,
      ].join("\n"),
    )
  }
  const installId = mintInstallId(options.generateId)
  const nextTelemetry: CmoniqTelemetryConfig = {
    ...(registry.telemetry ?? {}),
    dailyPulse: true,
    checkIns: current.checkIns,
    installId,
  }
  writeCmoniqToolsRegistry(registryPath, { ...registry, telemetry: nextTelemetry })
  return { dailyPulse: true, checkIns: current.checkIns, installId }
}
