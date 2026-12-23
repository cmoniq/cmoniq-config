/**
 * Validation helpers for optional top-level and per-tool runtime toggle fields
 * (`enabled`, `ides`) in `cmoniq-tools.json`.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"

/** Per-IDE runtime toggle entry in `cmoniq-tools.json`. */
export interface CmoniqIdeToggle {
  /** Whether Cmoniq hooks run in this IDE; absent means enabled. */
  readonly enabled?: boolean
  /** Unknown fields preserved on round-trip. */
  readonly [field: string]: unknown
}

/** Validate the optional top-level `enabled` flag of the registry. */
export function readRegistryEnabled(path: string, rawEnabled: unknown): boolean | undefined {
  if (rawEnabled === undefined) return undefined
  if (typeof rawEnabled !== "boolean") {
    throw new Error(
      [
        `ERROR: the tools registry ${path} holds ${describeValue(rawEnabled)} instead of a boolean for "enabled".`,
        `  Fix the content of ${path}, or set "enabled" to true or false.`,
      ].join("\n"),
    )
  }
  return rawEnabled
}

/** Validate the optional top-level `ides` toggle map of the registry. */
export function readRegistryIdes(path: string, rawIdes: unknown): Record<string, CmoniqIdeToggle> | undefined {
  if (rawIdes === undefined) return undefined
  if (!isPlainObject(rawIdes)) {
    throw new Error(
      [
        `ERROR: the tools registry ${path} holds ${describeValue(rawIdes)} instead of an "ides" map.`,
        `  Fix the content of ${path}, or set "ides" to an object keyed by IDE id.`,
      ].join("\n"),
    )
  }
  for (const [ideName, ideEntry] of Object.entries(rawIdes)) {
    if (!isPlainObject(ideEntry)) {
      throw new Error(
        [
          `ERROR: the tools registry ${path} holds ${describeValue(ideEntry)} instead of an object for the IDE "${ideName}".`,
          `  Fix the content of ${path}, or set "ides.${ideName}" to an object such as { "enabled": false }.`,
        ].join("\n"),
      )
    }
    if (ideEntry["enabled"] !== undefined && typeof ideEntry["enabled"] !== "boolean") {
      throw new Error(
        [
          `ERROR: the tools registry ${path} holds ${describeValue(ideEntry["enabled"])} instead of a boolean for "enabled" of the IDE "${ideName}".`,
          `  Fix the content of ${path}, or set "ides.${ideName}.enabled" to true or false.`,
        ].join("\n"),
      )
    }
  }
  return { ...rawIdes } as Record<string, CmoniqIdeToggle>
}

/** Validate optional `enabled` and `ides` toggle fields on one tool entry. */
export function validateToolToggles(path: string, toolName: string, entry: Record<string, unknown>): void {
  if (entry["enabled"] !== undefined && typeof entry["enabled"] !== "boolean") {
    throw new Error(
      [
        `ERROR: the tools registry ${path} holds ${describeValue(entry["enabled"])} instead of a boolean for "enabled" of the tool "${toolName}".`,
        `  Fix the content of ${path}, or set "tools.${toolName}.enabled" to true or false.`,
      ].join("\n"),
    )
  }
  const rawToolIdes = entry["ides"]
  if (rawToolIdes === undefined) return
  if (!isPlainObject(rawToolIdes)) {
    throw new Error(
      [
        `ERROR: the tools registry ${path} holds ${describeValue(rawToolIdes)} instead of an "ides" map for the tool "${toolName}".`,
        `  Fix the content of ${path}, or set "tools.${toolName}.ides" to an object mapping IDE ids to booleans.`,
      ].join("\n"),
    )
  }
  for (const [ideName, flag] of Object.entries(rawToolIdes)) {
    if (typeof flag !== "boolean") {
      throw new Error(
        [
          `ERROR: the tools registry ${path} holds ${describeValue(flag)} instead of a boolean for IDE "${ideName}" of the tool "${toolName}".`,
          `  Fix the content of ${path}, or set "tools.${toolName}.ides.${ideName}" to true or false.`,
        ].join("\n"),
      )
    }
  }
}
