/**
 * Canonical clickable UI deep-link builder for Cmoniq MCP tools, CLIs, and hooks (SRQ-CFG-013).
 *
 * Resolves a tool's direct registered `uiUrl` from `cmoniq-tools.json` (never rewriting to
 * `*.localhost` so agentic IDE localhost link interceptors match reliably), composes
 * validated path/query/hash targets plus optional `?embed=pane` and `?theme=` hints, and
 * returns `undefined` when no UI is registered or enabled so callers never emit dead links.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry } from "./tools-registry.js"
import { validateToolUiLabel, validateToolUiUrl } from "./tools-ui-url.js"

/** Supported IDE-browser embed presentation modes carried on a tool UI deep link. */
export const TOOL_UI_EMBED_MODES = ["pane"] as const

/** Embed presentation mode carried on an IDE-browser deep link (`?embed=pane`). */
export type ToolUiEmbedMode = (typeof TOOL_UI_EMBED_MODES)[number]

/** Supported explicit theme hints carried on a tool UI deep link. */
export const TOOL_UI_THEME_HINTS = ["dark", "light"] as const

/** Theme hint carried on a tool UI deep link (`?theme=dark|light`). */
export type ToolUiThemeHint = (typeof TOOL_UI_THEME_HINTS)[number]

const EMBED_QUERY_KEY = "embed"
const THEME_QUERY_KEY = "theme"
const ALLOWED_EMBED_MODES: ReadonlySet<string> = new Set(TOOL_UI_EMBED_MODES)
const ALLOWED_THEME_HINTS: ReadonlySet<string> = new Set(TOOL_UI_THEME_HINTS)

/** Structured clickable UI handoff returned by Cmoniq MCP tools, CLIs, and hooks. */
export interface ToolUiLink {
  readonly tool: string
  readonly label: string
  readonly url: string
  readonly moment?: string
}

/** Deep-link target specification appended onto a tool's registered base `uiUrl`. */
export interface ToolUiLinkTarget {
  /** Optional HTTP path starting with a single `/` (defaults to keeping the base path). */
  readonly path?: string
  /** Optional query parameters appended in entry order (`undefined` values are omitted). */
  readonly query?: Readonly<Record<string, string | undefined>>
  /**
   * Optional fragment string (with or without leading `#`, e.g. `"lc-top-bar"`) OR structured
   * hash parameters serialized via `URLSearchParams` (e.g. `{ project: "reqcoon", node: "SRQ-001" }`).
   */
  readonly hash?: string | Readonly<Record<string, string | undefined>>
  /** Optional human-readable link label (defaults to registered `uiLabel`, else `toolName`). */
  readonly label?: string
  /** Optional workflow handoff moment identifier (e.g. `"proposal-review"`, `"drift-check"`). */
  readonly moment?: string
}

/** Options for `resolveRegisteredToolUiBase`. */
export interface ResolveToolUiBaseOptions {
  /** Explicit path to `cmoniq-tools.json` (defaults to `cmoniqToolsPath(env)`). */
  readonly registryPath?: string
  /** Environment used when resolving `cmoniqToolsPath` (defaults to `process.env`). */
  readonly env?: NodeJS.ProcessEnv
  /** Include tool entries marked `enabled: false` (defaults to `false`). */
  readonly includeDisabled?: boolean
}

/** Options for `buildToolUiLink`. */
export interface BuildToolUiLinkOptions extends ResolveToolUiBaseOptions {
  /** Explicit validated HTTP(S) base URL override (bypasses `cmoniq-tools.json` lookup). */
  readonly baseUrl?: string
  /** Optional IDE-browser embed hint (`"pane"` appends `?embed=pane` unless already set). */
  readonly embed?: ToolUiEmbedMode
  /** Optional theme hint (`"dark"` or `"light"` appends `?theme=...` unless already set). */
  readonly theme?: ToolUiThemeHint
}

interface ResolvedToolUiRegistration {
  readonly baseUrl: string
  readonly label: string
}

function validateToolName(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error(
      `REFUSED: toolName must be a non-empty string (received ${describeValue(raw)}).\n` +
        `  Pass the registered Cmoniq tool key such as "reqcoon" or "rattorney".`,
    )
  }
  return raw.trim()
}

function validateLinkPath(raw: unknown, context: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error(
      `REFUSED: ${context} path must be a non-empty string starting with "/" (received ${describeValue(raw)}).\n` +
        `  Pass a relative HTTP path like "/proposals/p-123", or omit path.`,
    )
  }
  const trimmed = raw.trim()
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /[\s?#]/.test(trimmed)) {
    throw new Error(
      `REFUSED: ${context} path "${trimmed}" must start with a single "/" and contain no whitespace, "?", or "#".\n` +
        `  Pass query parameters via target.query and fragments via target.hash.`,
    )
  }
  return trimmed
}

function validateQueryMap(
  raw: unknown,
  context: string,
): readonly (readonly [string, string])[] {
  if (raw === undefined) return []
  if (!isPlainObject(raw)) {
    throw new Error(
      `REFUSED: ${context} query must be a plain object of string values (received ${describeValue(raw)}).\n` +
        `  Pass an object like { task: "t-123" }, or omit query.`,
    )
  }
  const entries: [string, string][] = []
  for (const [key, value] of Object.entries(raw)) {
    if (key.trim().length === 0) {
      throw new Error(
        `REFUSED: ${context} query contains an empty parameter key.\n` +
          `  Use non-empty parameter names in target.query.`,
      )
    }
    if (value === undefined) continue
    if (typeof value !== "string") {
      throw new Error(
        `REFUSED: ${context} query["${key}"] must be a string or undefined (received ${describeValue(value)}).\n` +
          `  Convert parameter values to strings before calling buildToolUiLink().`,
      )
    }
    entries.push([key, value])
  }
  return entries
}

function validateHashValue(raw: unknown, context: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    const stripped = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed
    if (stripped.length === 0) return undefined
    if (/[\s\u0000-\u001f]/.test(stripped)) {
      throw new Error(
        `REFUSED: ${context} hash "${raw}" must not contain whitespace or control characters.\n` +
          `  Pass a URL-safe fragment like "lc-top-bar" or use a structured hash object.`,
      )
    }
    return stripped
  }
  if (!isPlainObject(raw)) {
    throw new Error(
      `REFUSED: ${context} hash must be a string or plain object (received ${describeValue(raw)}).\n` +
        `  Pass a fragment string like "lc-top-bar" or an object like { node: "SRQ-001" }.`,
    )
  }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    if (key.trim().length === 0) {
      throw new Error(
        `REFUSED: ${context} hash contains an empty parameter key.\n` +
          `  Use non-empty parameter names in target.hash.`,
      )
    }
    if (value === undefined) continue
    if (typeof value !== "string") {
      throw new Error(
        `REFUSED: ${context} hash["${key}"] must be a string or undefined (received ${describeValue(value)}).\n` +
          `  Convert hash parameter values to strings before calling buildToolUiLink().`,
      )
    }
    params.set(key, value)
  }
  const serialized = params.toString()
  return serialized.length > 0 ? serialized : undefined
}

function validateMoment(raw: unknown, context: string): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error(
      `REFUSED: ${context} moment must be a non-empty string (received ${describeValue(raw)}).\n` +
        `  Pass a short moment label like "drift-check" or omit moment.`,
    )
  }
  return raw.trim()
}

function validateEmbedMode(raw: unknown, context: string): ToolUiEmbedMode | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || !ALLOWED_EMBED_MODES.has(raw)) {
    throw new Error(
      `REFUSED: ${context} embed must be one of ${TOOL_UI_EMBED_MODES.join(", ")} (received ${describeValue(raw)}).\n` +
        `  Pass embed: "pane" or omit embed.`,
    )
  }
  return raw as ToolUiEmbedMode
}

function validateThemeHint(raw: unknown, context: string): ToolUiThemeHint | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== "string" || !ALLOWED_THEME_HINTS.has(raw)) {
    throw new Error(
      `REFUSED: ${context} theme must be one of ${TOOL_UI_THEME_HINTS.join(", ")} (received ${describeValue(raw)}).\n` +
        `  Pass theme: "dark" or "light", or omit theme.`,
    )
  }
  return raw as ToolUiThemeHint
}

function resolveRegistration(
  toolName: string,
  options: ResolveToolUiBaseOptions,
): ResolvedToolUiRegistration | undefined {
  const path = options.registryPath ?? cmoniqToolsPath(options.env)
  const registry = readCmoniqToolsRegistry(path)
  if (!Object.hasOwn(registry.tools, toolName)) return undefined
  const entry = registry.tools[toolName]
  if (!entry) return undefined
  if (options.includeDisabled !== true && entry.enabled === false) return undefined
  const baseUrl = validateToolUiUrl(entry.uiUrl, `the tool "${toolName}" of ${path}`)
  if (!baseUrl) return undefined
  const label = validateToolUiLabel(entry.uiLabel, `the tool "${toolName}" of ${path}`) ?? toolName
  return { baseUrl, label }
}

function composeDeepLinkUrl(
  baseUrl: string,
  path: string | undefined,
  queryEntries: readonly (readonly [string, string])[],
  embed: ToolUiEmbedMode | undefined,
  theme: ToolUiThemeHint | undefined,
  hash: string | undefined,
): string {
  const parsed = new URL(baseUrl)
  if (path !== undefined) {
    const basePath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "")
    parsed.pathname = path === "/" ? `${basePath}/` : `${basePath}${path}`
  } else if (parsed.pathname.length === 0) {
    parsed.pathname = "/"
  }

  for (const [key, value] of queryEntries) {
    parsed.searchParams.set(key, value)
  }
  if (embed !== undefined && !parsed.searchParams.has(EMBED_QUERY_KEY)) {
    parsed.searchParams.set(EMBED_QUERY_KEY, embed)
  }
  if (theme !== undefined && !parsed.searchParams.has(THEME_QUERY_KEY)) {
    parsed.searchParams.set(THEME_QUERY_KEY, theme)
  }
  if (hash !== undefined) {
    parsed.hash = `#${hash}`
  }
  return parsed.toString()
}

/**
 * Resolve one Cmoniq tool's direct registered HTTP(S) base `uiUrl` from `cmoniq-tools.json`.
 *
 * Always returns the direct registered `uiUrl` (never rewriting to `*.localhost`) so agentic
 * IDE localhost link interceptors match reliably. Returns `undefined` when the registry file
 * does not exist, the tool is absent or disabled (unless `includeDisabled: true`), or the
 * tool declares no `uiUrl`.
 */
export function resolveRegisteredToolUiBase(
  toolName: string,
  options: ResolveToolUiBaseOptions = {},
): string | undefined {
  const tool = validateToolName(toolName)
  return resolveRegistration(tool, options)?.baseUrl
}

/**
 * Build a validated clickable UI deep link for a Cmoniq tool from its registered `uiUrl`
 * (or an explicit `options.baseUrl` override).
 *
 * Returns `undefined` when the tool has no registered enabled `uiUrl` (and no `options.baseUrl`
 * was provided), so callers never emit dead localhost links.
 */
export function buildToolUiLink(
  toolName: string,
  target: ToolUiLinkTarget = {},
  options: BuildToolUiLinkOptions = {},
): ToolUiLink | undefined {
  const tool = validateToolName(toolName)
  const context = `buildToolUiLink("${tool}")`
  if (!isPlainObject(target)) {
    throw new Error(
      `REFUSED: ${context} target must be a plain object (received ${describeValue(target)}).\n` +
        `  Pass a target object such as { path: "/proposals/p-1" } or omit target.`,
    )
  }

  const path = validateLinkPath(target.path, context)
  const queryEntries = validateQueryMap(target.query, context)
  const hash = validateHashValue(target.hash, context)
  const explicitLabel = validateToolUiLabel(target.label, `${context} label`)
  const moment = validateMoment(target.moment, context)
  const embed = validateEmbedMode(options.embed, context)
  const theme = validateThemeHint(options.theme, context)

  let baseUrl: string
  let fallbackLabel: string
  if (options.baseUrl !== undefined) {
    const validated = validateToolUiUrl(options.baseUrl, `${context} baseUrl`)
    if (!validated) {
      throw new Error(`REFUSED: ${context} baseUrl must be a valid http(s) URL.`)
    }
    baseUrl = validated
    fallbackLabel = tool
  } else {
    const resolved = resolveRegistration(tool, options)
    if (!resolved) return undefined
    baseUrl = resolved.baseUrl
    fallbackLabel = resolved.label
  }

  const url = composeDeepLinkUrl(baseUrl, path, queryEntries, embed, theme, hash)
  return {
    tool,
    label: explicitLabel ?? fallbackLabel,
    url,
    ...(moment !== undefined ? { moment } : {}),
  }
}

/** Format a validated `ToolUiLink` as a clickable Markdown link `[label](url)`. */
export function formatToolUiMarkdownLink(link: Pick<ToolUiLink, "label" | "url">): string {
  if (!isPlainObject(link)) {
    throw new Error(
      `REFUSED: formatToolUiMarkdownLink() requires a link object with label and url (received ${describeValue(link)}).\n` +
        `  Pass the object returned by buildToolUiLink().`,
    )
  }
  const label = validateToolUiLabel(link.label, "formatToolUiMarkdownLink() label")
  if (!label) {
    throw new Error(
      `REFUSED: formatToolUiMarkdownLink() requires a non-empty label.\n` +
        `  Set link.label to a human-readable link title.`,
    )
  }
  const url = validateToolUiUrl(link.url, "formatToolUiMarkdownLink() url")
  if (!url) {
    throw new Error(
      `REFUSED: formatToolUiMarkdownLink() requires a valid http(s) url.\n` +
        `  Set link.url to an http:// or https:// URL.`,
    )
  }
  const safeLabel = label.replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]")
  return `[${safeLabel}](${link.url.trim()})`
}
