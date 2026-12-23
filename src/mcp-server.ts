/**
 * Neutral declaration of a Cmoniq tool's local stdio MCP server in the tools registry.
 *
 * One source per fact: each MCP-capable Cmoniq tool declares its command, arguments, optional
 * mutual-exclusion guard (`onlyWhenAbsent`), and optional per-IDE overrides in its registry
 * entry, so `ide-adapter mcp` translates and wires the server into every IDE without per-tool
 * editor writers.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"

/** Optional per-IDE override for a Cmoniq tool's local stdio MCP server declaration. */
export interface CmoniqMcpServerIdeOverride {
  /** Override executable name or path for this IDE. */
  readonly command?: string
  /** Override argument list passed to the executable for this IDE. */
  readonly args?: readonly string[]
  /** Optional allowlist of MCP tool names (used by IDEs such as Codex `enabled_tools`). */
  readonly enabledTools?: readonly string[]
  /** Optional default approval mode for the server's tools (used by Codex `default_tools_approval_mode`). */
  readonly approvalMode?: string
  /** Whether Claude Code should load this server eagerly on turn 1 (`alwaysLoad` in MCP config). */
  readonly alwaysLoad?: boolean
  /** Unknown fields preserved on round-trip. */
  readonly [field: string]: unknown
}

/** Neutral declaration of a Cmoniq tool's local stdio MCP server. */
export interface CmoniqMcpServer {
  /** Executable invoked over stdio (for example `"rattorney"` or `"reqcoon"`). */
  readonly command: string
  /** Arguments passed to the executable (for example `["mcp"]` or `["mcp", "--readonly"]`). */
  readonly args?: readonly string[]
  /** Tool names whose enabled presence suppresses wiring this server (for example `["rattorney"]`). */
  readonly onlyWhenAbsent?: readonly string[]
  /** Per-IDE overrides keyed by IDE id (`claude-code`, `antigravity`, `codex`, `opencode`). */
  readonly ideOverrides?: Readonly<Record<string, CmoniqMcpServerIdeOverride>>
  /** Unknown fields preserved on round-trip. */
  readonly [field: string]: unknown
}

/** Validate an optional list of strings (optionally requiring non-empty strings). */
function readStringList(
  value: unknown,
  field: string,
  source: string,
  requireNonEmpty: boolean,
): readonly string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new Error(
      [
        `ERROR: the "${field}" field of ${source} is ${describeValue(value)} instead of a list of strings.`,
        `  Fix "${field}" of ${source}, or set it to an array of strings.`,
      ].join("\n"),
    )
  }
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (typeof item !== "string" || (requireNonEmpty && item.trim().length === 0)) {
      const actual =
        typeof item === "string"
          ? "an empty string"
          : `${describeValue(item)} instead of a string`
      throw new Error(
        [
          `ERROR: item ${index + 1} of "${field}" in ${source} is ${actual}.`,
          `  Fix "${field}" of ${source} so every entry is a ${requireNonEmpty ? "non-empty " : ""}string.`,
        ].join("\n"),
      )
    }
  }
  return [...value]
}

/** Validate an optional non-empty string field. */
function readOptionalNonEmptyString(
  value: unknown,
  field: string,
  source: string,
): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim().length === 0) {
    const actual =
      typeof value === "string" ? "an empty string" : `${describeValue(value)} instead of a non-empty string`
    throw new Error(
      [
        `ERROR: the "${field}" field of ${source} is ${actual}.`,
        `  Fix "${field}" of ${source}, or remove it.`,
      ].join("\n"),
    )
  }
  return value
}

/** Validate an optional boolean field. */
function readOptionalBoolean(
  value: unknown,
  field: string,
  source: string,
): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "boolean") {
    throw new Error(
      [
        `ERROR: the "${field}" field of ${source} is ${describeValue(value)} instead of a boolean.`,
        `  Fix "${field}" of ${source} to true or false, or remove it.`,
      ].join("\n"),
    )
  }
  return value
}

/** Validate the optional `ideOverrides` map of an MCP server declaration. */
function readIdeOverrides(
  value: unknown,
  source: string,
): Record<string, CmoniqMcpServerIdeOverride> | undefined {
  if (value === undefined) return undefined
  if (!isPlainObject(value)) {
    throw new Error(
      [
        `ERROR: the "ideOverrides" field of ${source} is ${describeValue(value)} instead of an object keyed by IDE id.`,
        `  Fix "ideOverrides" of ${source}, or remove it.`,
      ].join("\n"),
    )
  }
  const result: Record<string, CmoniqMcpServerIdeOverride> = {}
  for (const [ide, rawOverride] of Object.entries(value)) {
    const ideSource = `ideOverrides.${ide} of ${source}`
    if (!isPlainObject(rawOverride)) {
      throw new Error(
        [
          `ERROR: ${ideSource} is ${describeValue(rawOverride)} instead of an object.`,
          `  Fix ${ideSource}, or remove it.`,
        ].join("\n"),
      )
    }
    readOptionalNonEmptyString(rawOverride["command"], "command", ideSource)
    readStringList(rawOverride["args"], "args", ideSource, false)
    readStringList(rawOverride["enabledTools"], "enabledTools", ideSource, true)
    readOptionalNonEmptyString(rawOverride["approvalMode"], "approvalMode", ideSource)
    readOptionalBoolean(rawOverride["alwaysLoad"], "alwaysLoad", ideSource)
    result[ide] = { ...rawOverride } as CmoniqMcpServerIdeOverride
  }
  return result
}

/**
 * Validate and return an optional `mcpServer` declaration on a tool entry.
 *
 * Returns `undefined` when absent. Preserves unknown fields on round-trip and fails loudly with
 * file, cause, and way out when malformed.
 */
export function readCmoniqMcpServer(value: unknown, source: string): CmoniqMcpServer | undefined {
  if (value === undefined) return undefined
  const mcpSource = `mcpServer of ${source}`
  if (!isPlainObject(value)) {
    throw new Error(
      [
        `ERROR: ${mcpSource} is ${describeValue(value)} instead of an object.`,
        `  Fix ${mcpSource} so it holds an object with a non-empty "command" string.`,
      ].join("\n"),
    )
  }
  const command = value["command"]
  if (typeof command !== "string" || command.trim().length === 0) {
    const actual =
      typeof command === "string" ? "an empty command" : `${describeValue(command)} instead of a non-empty command string`
    throw new Error(
      [
        `ERROR: ${mcpSource} holds ${actual}.`,
        `  Fix ${mcpSource} so "command" is a non-empty executable string.`,
      ].join("\n"),
    )
  }
  readStringList(value["args"], "args", mcpSource, false)
  readStringList(value["onlyWhenAbsent"], "onlyWhenAbsent", mcpSource, true)
  readIdeOverrides(value["ideOverrides"], mcpSource)
  return { ...value } as CmoniqMcpServer
}
