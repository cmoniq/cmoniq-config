/**
 * Shared CLI browser-opening, running-UI reuse, and persistent `cmoniq-tools.json`
 * registration helpers for Cmoniq `<tool> ui` commands.
 */
import { spawn } from "node:child_process"
import { cmoniqToolsPath, readCmoniqToolEntry } from "./tools-registry.js"
import {
  DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS,
  isLoopbackUiUrl,
  probeToolUiHealth,
} from "./tools-ui-discovery.js"
import { clearCmoniqToolUi, setCmoniqToolUi, validateToolUiUrl } from "./tools-ui-url.js"

/** Options for `openBrowserUrl`. */
export interface OpenBrowserUrlOptions {
  readonly platform?: NodeJS.Platform
  readonly spawnImpl?: typeof spawn
}

/** Options for checking whether this tool's UI is already running and healthy on loopback. */
export interface FindRunningToolUiOptions {
  /** Tool key in `cmoniq-tools.json` (e.g. `"rattorney"`, `"reqcoon"`). */
  readonly tool: string
  /** Expected `service` field from the tool's health endpoint (fail-closed identity check). */
  readonly expectedService: string
  /** Target bind host requested by the CLI (e.g. `"127.0.0.1"`). */
  readonly host: string
  /** Target port requested by the CLI (`0` means ephemeral). */
  readonly port: number
  /** Whether the user passed `--port` explicitly. */
  readonly explicitPort: boolean
  /** Standard default port for this tool's background UI service (used when `--port` is omitted). */
  readonly defaultPort?: number
  /** Relative health endpoint path (e.g. `"/healthz"`, `"/api/health"`). */
  readonly healthPath: string
  /** Optional environment for locating `cmoniq-tools.json`. */
  readonly env?: NodeJS.ProcessEnv
  /** Optional explicit registry path override. */
  readonly registryPath?: string
  /** Probe timeout in ms (default `350`). */
  readonly timeoutMs?: number
  /** Custom `fetch` implementation for deterministic tests. */
  readonly fetchImpl?: typeof fetch
}

/** Result of `findRunningToolUi`. */
export type FindRunningToolUiResult =
  | { readonly running: true; readonly url: string }
  | { readonly running: false }

/** Options for registering a live tool UI in `cmoniq-tools.json`. */
export interface RegisterRunningToolUiOptions {
  readonly tool: string
  readonly url: string
  readonly proxyUrl?: string
  readonly label: string
  readonly healthPath: string
  readonly expectedService?: string
  readonly package?: string
  /** True when the server was bound to a non-default temporary port (cleaned up on graceful close). */
  readonly ephemeral?: boolean
  readonly env?: NodeJS.ProcessEnv
  readonly registryPath?: string
  readonly timeoutMs?: number
  readonly fetchImpl?: typeof fetch
}

/** Format an HTTP loopback base URL without a trailing slash (handles IPv6 brackets). */
export function formatLoopbackBaseUrl(host: string, port: number): string {
  const trimmed = host.trim()
  const formattedHost = trimmed.includes(":") && !trimmed.startsWith("[") ? `[${trimmed}]` : trimmed
  return `http://${formattedHost}:${port}`
}

/**
 * Open an HTTP(S) URL in the user's default browser using standard platform openers
 * (`open` on macOS, `cmd.exe /c start` on Windows, `wslview` → `cmd.exe` → `xdg-open` on Linux/WSL).
 */
export function openBrowserUrl(url: string, options: OpenBrowserUrlOptions = {}): void {
  const platform = options.platform ?? process.platform
  const spawnImpl = options.spawnImpl ?? spawn
  const candidates: Array<[string, string[]]> =
    platform === "darwin"
      ? [["open", [url]]]
      : platform === "win32"
        ? [["cmd.exe", ["/c", "start", "", url]]]
        : [
            ["wslview", [url]],
            ["cmd.exe", ["/c", "start", "", url]],
            ["xdg-open", [url]],
          ]
  const tryNext = (index: number): void => {
    if (index >= candidates.length) return
    const [bin, args] = candidates[index]!
    // connection: outside — the browser
    const child = spawnImpl(bin, args, { stdio: "ignore", detached: true })
    child.on("error", () => tryNext(index + 1))
    child.unref()
  }
  tryNext(0)
}

function readRegisteredLoopbackUrl(registryPath: string, tool: string): string | undefined {
  try {
    const entry = readCmoniqToolEntry(registryPath, tool)
    const url = validateToolUiUrl(entry?.uiUrl, `the tool "${tool}" of ${registryPath}`)
    return url && isLoopbackUiUrl(url) ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * Check whether this tool's own UI is already running and healthy on loopback so interactive
 * `<tool> ui` invocations can reuse and open it instead of failing with `EADDRINUSE`.
 *
 * Fail-closed: only matches when the probe returns HTTP 2xx with `service === expectedService`.
 */
export async function findRunningToolUi(
  options: FindRunningToolUiOptions,
): Promise<FindRunningToolUiResult> {
  if (options.explicitPort && options.port === 0) {
    return { running: false }
  }

  const env = options.env ?? process.env
  const registryPath = options.registryPath ?? cmoniqToolsPath(env)
  const candidates: string[] = []
  const pushUnique = (url: string | undefined) => {
    if (!url) return
    const normalized = url.replace(/\/+$/, "")
    if (!candidates.includes(normalized)) candidates.push(normalized)
  }

  if (options.explicitPort) {
    if (options.port > 0) pushUnique(formatLoopbackBaseUrl(options.host, options.port))
  } else {
    pushUnique(readRegisteredLoopbackUrl(registryPath, options.tool))
    const fallbackPort = options.port > 0 ? options.port : (options.defaultPort ?? 0)
    if (fallbackPort > 0) pushUnique(formatLoopbackBaseUrl(options.host, fallbackPort))
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS
  for (const candidate of candidates) {
    const probe = await probeToolUiHealth(candidate, {
      healthPath: options.healthPath,
      expectedService: options.expectedService,
      timeoutMs,
      fetchImpl: options.fetchImpl,
    })
    if (probe.ok) {
      return { running: true, url: `${candidate}/` }
    }
  }
  return { running: false }
}

/**
 * Register a running UI's metadata in `cmoniq-tools.json` without clobbering a different
 * already-healthy instance (for example, a background service when launching a temporary
 * preview on another port). Returns a `cleanup()` callback for ephemeral runs.
 */
export async function registerRunningToolUi(
  options: RegisterRunningToolUiOptions,
): Promise<{ readonly registered: boolean; readonly cleanup: () => void }> {
  const noop = { registered: false, cleanup: () => {} }
  const env = options.env ?? process.env
  const registryPath = options.registryPath ?? cmoniqToolsPath(env)
  let normalizedUrl: string
  try {
    const validated = validateToolUiUrl(options.url, `registerRunningToolUi "${options.tool}"`)
    if (!validated) return noop
    normalizedUrl = validated
  } catch {
    return noop
  }

  try {
    const existing = readCmoniqToolEntry(registryPath, options.tool)
    const existingUrl = existing?.uiUrl
      ? validateToolUiUrl(existing.uiUrl, `the tool "${options.tool}" of ${registryPath}`)
      : undefined
    if (existingUrl && existingUrl !== normalizedUrl) {
      const existingHealthy = await probeToolUiHealth(existingUrl, {
        healthPath: existing?.uiHealthPath ?? options.healthPath,
        ...(options.expectedService ? { expectedService: options.expectedService } : {}),
        timeoutMs: options.timeoutMs ?? DEFAULT_LOOPBACK_PROBE_TIMEOUT_MS,
        fetchImpl: options.fetchImpl,
      })
      if (existingHealthy.ok) {
        return noop
      }
    }
    setCmoniqToolUi(registryPath, options.tool, {
      uiUrl: normalizedUrl,
      ...(options.proxyUrl ? { uiProxyUrl: options.proxyUrl } : {}),
      uiLabel: options.label,
      uiHealthPath: options.healthPath,
      ...(options.package ? { package: options.package } : {}),
    })
  } catch {
    // Fail open: a read-only or unreadable registry must never prevent a UI server from starting.
    return noop
  }

  const cleanup = options.ephemeral
    ? () => {
        try {
          clearCmoniqToolUi(registryPath, options.tool, { onlyIfUrlMatches: normalizedUrl })
        } catch {
          // Ignore shutdown cleanup errors on unreadable/read-only registries.
        }
      }
    : () => {}

  return { registered: true, cleanup }
}
