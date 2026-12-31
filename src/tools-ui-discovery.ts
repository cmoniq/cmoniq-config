/**
 * Live availability probing and auto-expanding/shrinking cockpit discovery over
 * `~/.config/cmoniq/cmoniq-tools.json`.
 *
 * Reads the shared tools registry fresh, probes every registered UI in parallel with
 * tight loopback timeouts, and returns only currently reachable UIs so switchers expand
 * when a UI starts and shrink when a UI stops.
 */
import { cmoniqToolsPath } from "./tools-registry.js"
import {
  formatPrettyLocalUrl,
  prettyToolSlug,
  readCmoniqToolUis,
  validateToolUiUrl,
  type CmoniqToolUiEntry,
} from "./tools-ui-url.js"

/** Default probe timeout for local loopback cockpits (`127.0.0.1`, `::1`, `localhost`). */
export const DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS = 350

/** Default probe timeout for non-loopback HTTP(S) cockpits. */
export const DEFAULT_REMOTE_PROBE_TIMEOUT_MS = 1_000

/** Default TTL for in-memory cockpit discovery caching on a UI server. */
export const DEFAULT_UI_DISCOVERY_CACHE_TTL_MS = 2_000

/** Ordered fallback probe paths used when a registered tool omits `uiHealthPath`. */
export const DEFAULT_UI_HEALTH_PATHS = ["/healthz", "/api/health"] as const

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

/** One currently reachable Cmoniq cockpit surfaced to top-bar switchers and palettes. */
export interface CmoniqAvailableUi {
  readonly tool: string
  readonly label: string
  readonly url: string
}

/** Result of probing registered Cmoniq UIs for live reachability. */
export interface CmoniqAvailableUisResult {
  readonly available: readonly CmoniqAvailableUi[]
  readonly checkedAt: string
}

/** Result of probing one UI base URL. */
export interface ToolUiHealthProbe {
  readonly ok: boolean
  readonly status?: number
  readonly service?: string
  readonly path?: string
}

/** Options for `probeToolUiHealth`. */
export interface ProbeToolUiHealthOptions {
  /** Explicit health path (e.g. `"/healthz"`, `"/api/health"`). When omitted, tries defaults then `HEAD /`. */
  readonly healthPath?: string
  /** When set, requires a 2xx JSON payload whose `service` field equals this value (fail-closed). */
  readonly expectedService?: string
  /** Request timeout in milliseconds. */
  readonly timeoutMs?: number
  /** Custom `fetch` implementation for deterministic tests. */
  readonly fetchImpl?: typeof fetch
}

/** Options for `discoverAvailableCmoniqUis`. */
export interface DiscoverCmoniqUisOptions {
  /** Tool key of the calling UI, excluded from the returned sibling list. */
  readonly excludeTool?: string
  /** Explicit tools registry path (defaults to `cmoniqToolsPath(env)`). */
  readonly registryPath?: string
  /** Environment for resolving `cmoniqToolsPath(env)`. */
  readonly env?: NodeJS.ProcessEnv
  /** Optional explicit overrides merged over registry entries (tool → base URL). */
  readonly overrides?: Readonly<Record<string, string | undefined>>
  /** Optional active `*.localhost` proxy base URL used to format discovered loopback sibling URLs. */
  readonly prettyProxyUrl?: string
  /** Probe timeout in ms for loopback URLs (default `350`). */
  readonly loopbackTimeoutMs?: number
  /** Probe timeout in ms for remote HTTP(S) URLs (default `1000`). */
  readonly remoteTimeoutMs?: number
  /** Custom `fetch` implementation for deterministic tests. */
  readonly fetchImpl?: typeof fetch
  /** Custom clock for deterministic tests. */
  readonly now?: () => number
}

/** Options for `createCmoniqUiDiscoveryCache`. */
export interface CachedCmoniqUiDiscoveryOptions extends DiscoverCmoniqUisOptions {
  /** Cache TTL in milliseconds (default `2000`). */
  readonly ttlMs?: number
}

/** Whether a validated HTTP(S) URL targets the local loopback interface (including RFC 6761 `*.localhost`). */
export function isLoopbackUiUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    return LOOPBACK_HOSTNAMES.has(host) || (host.endsWith(".localhost") && host.length > ".localhost".length)
  } catch {
    return false
  }
}

async function runSingleProbe(
  url: string,
  method: "GET" | "HEAD",
  timeoutMs: number,
  fetchImpl: typeof fetch,
  expectedService?: string,
): Promise<{ readonly reached: boolean; readonly ok: boolean; readonly status?: number; readonly service?: string }> {
  try {
    // connection: outside — the page that a registered tool names, to show a link to it
    const res = await fetchImpl(url, {
      method,
      headers: { Accept: "application/json, text/html;q=0.5" },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      return { reached: true, ok: false, status: res.status }
    }
    let service: string | undefined
    if (method === "GET") {
      const contentType = res.headers.get("content-type") ?? ""
      if (expectedService !== undefined || contentType.includes("json")) {
        try {
          const parsed = (await res.json()) as { service?: unknown }
          if (typeof parsed?.service === "string" && parsed.service.trim().length > 0) {
            service = parsed.service.trim()
          }
        } catch {
          // Non-JSON 2xx body fails closed only when `expectedService` is required.
        }
      } else {
        await res.body?.cancel().catch(() => {})
      }
    }
    if (expectedService !== undefined && service !== expectedService) {
      return { reached: true, ok: false, status: res.status, ...(service ? { service } : {}) }
    }
    return { reached: true, ok: true, status: res.status, ...(service ? { service } : {}) }
  } catch {
    return { reached: false, ok: false }
  }
}

/**
 * Probe whether a Cmoniq UI at `baseUrl` is currently reachable (and optionally matches `expectedService`).
 */
export async function probeToolUiHealth(
  baseUrl: string,
  options: ProbeToolUiHealthOptions = {},
): Promise<ToolUiHealthProbe> {
  let normalized: string
  try {
    const validated = validateToolUiUrl(baseUrl, "probeToolUiHealth baseUrl")
    if (!validated) return { ok: false }
    normalized = validated
  } catch {
    return { ok: false }
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs =
    options.timeoutMs ??
    (isLoopbackUiUrl(normalized) ? DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS : DEFAULT_REMOTE_PROBE_TIMEOUT_MS)

  if (options.healthPath) {
    const res = await runSingleProbe(
      `${normalized}${options.healthPath}`,
      "GET",
      timeoutMs,
      fetchImpl,
      options.expectedService,
    )
    return {
      ok: res.ok,
      ...(res.status !== undefined ? { status: res.status } : {}),
      ...(res.service !== undefined ? { service: res.service } : {}),
      path: options.healthPath,
    }
  }

  for (const path of DEFAULT_UI_HEALTH_PATHS) {
    const res = await runSingleProbe(`${normalized}${path}`, "GET", timeoutMs, fetchImpl, options.expectedService)
    if (res.ok) {
      return {
        ok: true,
        ...(res.status !== undefined ? { status: res.status } : {}),
        ...(res.service !== undefined ? { service: res.service } : {}),
        path,
      }
    }
    // Connection refused or timed out: fail immediately instead of waiting on fallback paths.
    if (!res.reached) return { ok: false }
    if (options.expectedService !== undefined && res.status === 200) {
      return {
        ok: false,
        status: res.status,
        ...(res.service !== undefined ? { service: res.service } : {}),
        path,
      }
    }
  }

  // Fallback HEAD / only when no strict service-name check is requested.
  if (options.expectedService === undefined) {
    const rootRes = await runSingleProbe(`${normalized}/`, "HEAD", timeoutMs, fetchImpl)
    return {
      ok: rootRes.ok,
      ...(rootRes.status !== undefined ? { status: rootRes.status } : {}),
      path: "/",
    }
  }
  return { ok: false }
}

function collectCandidates(options: DiscoverCmoniqUisOptions): readonly CmoniqToolUiEntry[] {
  const env = options.env ?? process.env
  const registryPath = options.registryPath ?? cmoniqToolsPath(env)
  const byTool = new Map<string, CmoniqToolUiEntry>()

  try {
    for (const entry of readCmoniqToolUis(registryPath, { excludeTool: options.excludeTool })) {
      byTool.set(entry.tool, entry)
    }
  } catch {
    // Fail open when reading the shared registry from a UI switcher so a malformed entry never breaks the page.
  }

  if (options.overrides) {
    for (const [tool, rawUrl] of Object.entries(options.overrides)) {
      if (options.excludeTool && tool === options.excludeTool) continue
      if (!rawUrl || !rawUrl.trim()) continue
      try {
        const url = validateToolUiUrl(rawUrl, `override for "${tool}"`)
        if (!url) continue
        const existing = byTool.get(tool)
        byTool.set(tool, {
          tool,
          url,
          label: existing?.label ?? tool,
          ...(existing?.healthPath ? { healthPath: existing.healthPath } : {}),
        })
      } catch {
        // Ignore unsafe override URLs.
      }
    }
  }

  return [...byTool.values()]
}

/**
 * Discover all currently reachable Cmoniq UIs declared in `cmoniq-tools.json`.
 *
 * Automatically expands when registered UIs start and shrinks when they stop.
 */
export async function discoverAvailableCmoniqUis(
  options: DiscoverCmoniqUisOptions = {},
): Promise<CmoniqAvailableUisResult> {
  const now = options.now ?? (() => Date.now())
  const candidates = collectCandidates(options)
  const loopbackTimeoutMs = options.loopbackTimeoutMs ?? DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS
  const remoteTimeoutMs = options.remoteTimeoutMs ?? DEFAULT_REMOTE_PROBE_TIMEOUT_MS

  const probed = await Promise.all(
    candidates.map(async (entry) => {
      const timeoutMs = isLoopbackUiUrl(entry.url) ? loopbackTimeoutMs : remoteTimeoutMs
      const health = await probeToolUiHealth(entry.url, {
        ...(entry.healthPath ? { healthPath: entry.healthPath } : {}),
        timeoutMs,
        fetchImpl: options.fetchImpl,
      })
      return health.ok ? entry : null
    }),
  )

  const liveEntries = probed.filter((item): item is CmoniqToolUiEntry => item !== null)
  const advertisedProxy = liveEntries.find((item) => item.tool === "wotter" && item.proxyUrl)?.proxyUrl
  const activeProxyBase =
    options.prettyProxyUrl && isLoopbackUiUrl(options.prettyProxyUrl)
      ? options.prettyProxyUrl
      : advertisedProxy && isLoopbackUiUrl(advertisedProxy)
        ? advertisedProxy
        : undefined

  const available = liveEntries
    .map((entry): CmoniqAvailableUi => {
      let url = entry.url
      if (activeProxyBase && isLoopbackUiUrl(entry.url)) {
        try {
          const parsed = new URL(entry.url)
          url = formatPrettyLocalUrl(prettyToolSlug(entry.tool), activeProxyBase, parsed.pathname)
        } catch {
          url = entry.url
        }
      }
      return { tool: entry.tool, label: entry.label, url }
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }) || a.tool.localeCompare(b.tool))

  return {
    available,
    checkedAt: new Date(now()).toISOString(),
  }
}

/**
 * Create a short-TTL cached live-UI discoverer for a Cmoniq UI server.
 *
 * Coalesces concurrent requests and supports `discover(true)` to bypass cache when a user
 * explicitly opens the Cockpits switcher or presses `Ctrl+K`.
 */
export function createCmoniqUiDiscoveryCache(options: CachedCmoniqUiDiscoveryOptions = {}): {
  discover(force?: boolean): Promise<CmoniqAvailableUisResult>
  invalidate(): void
} {
  const ttlMs = options.ttlMs ?? DEFAULT_UI_DISCOVERY_CACHE_TTL_MS
  const now = options.now ?? (() => Date.now())
  let cached: { readonly result: CmoniqAvailableUisResult; readonly atMs: number } | null = null
  let inFlight: Promise<CmoniqAvailableUisResult> | null = null

  const discover = (force = false): Promise<CmoniqAvailableUisResult> => {
    if (!force && cached && now() - cached.atMs < ttlMs) {
      return Promise.resolve(cached.result)
    }
    if (!force && inFlight) {
      return inFlight
    }
    const pending = discoverAvailableCmoniqUis(options).then((result) => {
      cached = { result, atMs: now() }
      if (inFlight === pending) inFlight = null
      return result
    })
    inFlight = pending
    return pending
  }

  return {
    discover,
    invalidate() {
      cached = null
    },
  }
}
