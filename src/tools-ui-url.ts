/**
 * Optional web UI registration metadata of a Cmoniq tool in `cmoniq-tools.json`.
 *
 * One validated set of fields (`uiUrl`, optional `uiLabel`, optional `uiHealthPath`)
 * lets sibling Cmoniq cockpits discover each other dynamically from the shared machine
 * registry without hardcoding ports or tool lists across packages.
 */
import { describeValue } from "./describe-value.js"
import { readCmoniqToolsRegistry, upsertCmoniqToolEntry, type CmoniqToolEntry } from "./tools-registry.js"

const ALLOWED_UI_PROTOCOLS = new Set(["http:", "https:"])

/** Normalized UI registration entry read from `cmoniq-tools.json`. */
export interface CmoniqToolUiEntry {
  readonly tool: string
  readonly url: string
  readonly proxyUrl?: string
  readonly label: string
  readonly healthPath?: string
}

/** Input accepted by `setCmoniqToolUi`. */
export interface SetCmoniqToolUiInput {
  readonly uiUrl: string
  readonly uiProxyUrl?: string
  readonly uiLabel?: string
  readonly uiHealthPath?: string
  readonly package?: string
}

/** Derive a clean DNS-safe `<slug>` for `<slug>.localhost` pretty local URLs. */
export function prettyToolSlug(toolOrTargetName: string): string {
  const lower = toolOrTargetName.trim().toLowerCase()
  if (lower === "tracehound-pro" || lower === "tracehound-ui") return "tracehound"
  if (lower === "cmoniq-site-preview" || lower === "cmoniq-site") return "cmoniq"
  if (lower === "cmoniq-design-preview" || lower === "cmoniq-site-design-preview") return "site-design"
  if (lower === "cmoniq-tools-design-preview" || lower === "cmoniq-design-system") return "tools-design"
  const stripped = lower.replace(/^svc-/, "").replace(/-ui$/, "")
  const safe = stripped.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
  return safe || "app"
}

/** Format a pretty `*.localhost` URL preserving the proxy's port (omitted on port 80) and optional path. */
export function formatPrettyLocalUrl(slug: string, proxyBaseUrl: string, pathname = ""): string {
  const parsed = new URL(proxyBaseUrl)
  const portPart = parsed.port && parsed.port !== "80" && parsed.port !== "443" ? `:${parsed.port}` : ""
  const cleanPath = pathname === "/" ? "" : pathname.replace(/\/+$/, "")
  return `${parsed.protocol}//${slug}.localhost${portPart}${cleanPath}`
}

/** Options for reading registered UI entries from `cmoniq-tools.json`. */
export interface ReadCmoniqToolUisOptions {
  /** Omit this tool key (used by a UI discovering its siblings). */
  readonly excludeTool?: string
  /** Include entries with `enabled === false` (defaults to `false`). */
  readonly includeDisabled?: boolean
}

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
 * Validate an optional human-readable `uiLabel` field on a tool entry.
 *
 * Returns `undefined` when absent. Refuses non-string or blank values loudly.
 */
export function validateToolUiLabel(raw: unknown, context: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error(
      `ERROR: ${context} holds ${describeValue(raw)} instead of a non-empty uiLabel string.\n` +
        `  Set "uiLabel" to a non-empty display name, or omit it.`,
    )
  }
  return raw.trim()
}

/**
 * Validate an optional `uiHealthPath` field on a tool entry (e.g. `"/healthz"`, `"/api/health"`).
 *
 * Returns `undefined` when absent. Refuses non-strings, whitespace, or paths not starting
 * with a single `/`.
 */
export function validateToolUiHealthPath(raw: unknown, context: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error(
      `ERROR: ${context} holds ${describeValue(raw)} instead of a uiHealthPath starting with "/".\n` +
        `  Set "uiHealthPath" to a relative HTTP path like "/healthz", or omit it.`,
    )
  }
  const trimmed = raw.trim()
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /\s/.test(trimmed)) {
    throw new Error(
      `ERROR: ${context} uiHealthPath "${trimmed}" must be a single-leading-slash HTTP path without whitespace.\n` +
        `  Set "uiHealthPath" to a path like "/healthz" or "/api/health", or omit it.`,
    )
  }
  return trimmed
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

/**
 * Read every registered tool declaring a `uiUrl` in `cmoniq-tools.json` along with its
 * normalized display label and optional health probe path.
 */
export function readCmoniqToolUis(
  path: string,
  options: ReadCmoniqToolUisOptions = {},
): readonly CmoniqToolUiEntry[] {
  const registry = readCmoniqToolsRegistry(path)
  const includeDisabled = options.includeDisabled === true
  const entries: CmoniqToolUiEntry[] = []
  for (const [name, entry] of Object.entries(registry.tools)) {
    if (options.excludeTool && name === options.excludeTool) continue
    if (!includeDisabled && entry.enabled === false) continue
    const url = validateToolUiUrl(entry.uiUrl, `the tool "${name}" of ${path}`)
    if (!url) continue
    const proxyUrl = validateToolUiUrl(entry.uiProxyUrl, `the tool "${name}" uiProxyUrl of ${path}`)
    const label = validateToolUiLabel(entry.uiLabel, `the tool "${name}" of ${path}`) ?? name
    const healthPath = validateToolUiHealthPath(entry.uiHealthPath, `the tool "${name}" of ${path}`)
    entries.push({
      tool: name,
      url,
      ...(proxyUrl ? { proxyUrl } : {}),
      label,
      ...(healthPath ? { healthPath } : {}),
    })
  }
  return entries
}

/**
 * Atomically write `uiUrl` (and optional `uiLabel` / `uiHealthPath`) on one tool entry
 * in `cmoniq-tools.json` while preserving every sibling field and every other tool.
 */
export function setCmoniqToolUi(
  path: string,
  toolName: string,
  input: SetCmoniqToolUiInput,
): string {
  const context = `the tool "${toolName}" of ${path}`
  const uiUrl = validateToolUiUrl(input.uiUrl, context)
  if (!uiUrl) {
    throw new Error(`ERROR: ${context} requires a valid http(s) uiUrl.`)
  }
  const uiProxyUrl = validateToolUiUrl(input.uiProxyUrl, `${context} uiProxyUrl`)
  const uiLabel = validateToolUiLabel(input.uiLabel, context)
  const uiHealthPath = validateToolUiHealthPath(input.uiHealthPath, context)

  const registry = readCmoniqToolsRegistry(path)
  const existing = Object.hasOwn(registry.tools, toolName) ? registry.tools[toolName] : undefined
  const baseEntry: Record<string, unknown> = { ...(existing ?? {}) }
  if (input.uiProxyUrl === undefined) delete baseEntry["uiProxyUrl"]
  const nextEntry: CmoniqToolEntry = {
    ...(baseEntry as CmoniqToolEntry),
    ...(input.package && !existing?.package ? { package: input.package } : {}),
    uiUrl,
    ...(uiProxyUrl ? { uiProxyUrl } : {}),
    ...(uiLabel ? { uiLabel } : {}),
    ...(uiHealthPath ? { uiHealthPath } : {}),
  }
  return upsertCmoniqToolEntry(path, toolName, nextEntry)
}

/**
 * Remove `uiUrl`, `uiLabel`, and `uiHealthPath` from one tool entry without removing
 * sibling fields or other tools. When `onlyIfUrlMatches` is given, skips removal if
 * another URL has since replaced it.
 */
export function clearCmoniqToolUi(
  path: string,
  toolName: string,
  options: { readonly onlyIfUrlMatches?: string } = {},
): boolean {
  const registry = readCmoniqToolsRegistry(path)
  if (!Object.hasOwn(registry.tools, toolName)) return false
  const existing = registry.tools[toolName]
  if (!existing || existing.uiUrl === undefined) return false

  if (options.onlyIfUrlMatches !== undefined) {
    const current = validateToolUiUrl(existing.uiUrl, `the tool "${toolName}" of ${path}`)
    const wanted = validateToolUiUrl(options.onlyIfUrlMatches, `onlyIfUrlMatches for "${toolName}"`)
    if (current !== wanted) return false
  }

  const nextEntry: Record<string, unknown> = { ...existing }
  delete nextEntry["uiUrl"]
  delete nextEntry["uiProxyUrl"]
  delete nextEntry["uiLabel"]
  delete nextEntry["uiHealthPath"]
  upsertCmoniqToolEntry(path, toolName, nextEntry as CmoniqToolEntry)
  return true
}
