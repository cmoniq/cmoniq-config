/**
 * Optional local or remote web UI base URL of a Cmoniq tool in `cmoniq-tools.json`.
 *
 * One validated field lets sibling cockpits (Reqcoon, Rizzstructions Studio, Rattorney,
 * Wotter) discover each other from the shared machine registry without hardcoding ports
 * or duplicating URLs across per-repo configs.
 */
import { describeValue } from "./describe-value.js"
import { readCmoniqToolsRegistry } from "./tools-registry.js"

const ALLOWED_UI_PROTOCOLS = new Set(["http:", "https:"])

/**
 * Validate an optional `uiUrl` field on a tool entry and strip trailing slashes.
 *
 * Returns `undefined` when absent. Throws an explicit refusal when present with a
 * non-string value, malformed URL, or non-`http(s)` scheme (preventing unsafe links).
 */
export function validateToolUiUrl(raw: unknown, context: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error(
      `ERROR: ${context} holds ${describeValue(raw)} instead of an http(s) uiUrl.\n` +
        `  Set "uiUrl" to a valid http:// or https:// base URL, or omit it.`,
    )
  }
  const trimmed = raw.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(
      `ERROR: ${context} holds an unreadable uiUrl "${trimmed}".\n` +
        `  Set "uiUrl" to a valid http:// or https:// base URL, or omit it.`,
    )
  }
  if (!ALLOWED_UI_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      `ERROR: ${context} uiUrl "${trimmed}" uses unsupported protocol "${parsed.protocol}".\n` +
        `  Only http:// and https:// cockpit URLs are permitted.`,
    )
  }
  return trimmed.replace(/\/+$/, "")
}

/**
 * Read every tool's validated `uiUrl` from `cmoniq-tools.json` (tool name → base URL
 * without trailing slash). Returns `{}` when the registry file does not exist yet.
 */
export function readCmoniqUiUrls(path: string): Readonly<Record<string, string>> {
  const registry = readCmoniqToolsRegistry(path)
  const urls: Record<string, string> = {}
  for (const [name, entry] of Object.entries(registry.tools)) {
    const validated = validateToolUiUrl(entry.uiUrl, `the tool "${name}" of ${path}`)
    if (validated) urls[name] = validated
  }
  return urls
}
