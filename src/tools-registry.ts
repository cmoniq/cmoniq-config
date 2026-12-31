/**
 * The registry of the tools of the machine: `~/.config/cmoniq/cmoniq-tools.json`.
 *
 * The registry belongs to the machine and not to one tool: a tool that registers itself
 * touches only its own entry and leaves every other tool of the registry as it is. A
 * registry that is not readable JSON is a refusal and not an empty registry — a tool that
 * registers itself must not replace a file it does not understand.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { readAgentPermissions, type AgentPermissions } from "./agent-permissions.js"
import { readCmoniqMcpServer, type CmoniqMcpServer } from "./mcp-server.js"
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import { readJsonFile } from "./json-file.js"
import { writeJsonConfigAtomic } from "./json-config.js"
import { readRegistryTelemetry, type CmoniqTelemetryConfig } from "./telemetry-config.js"
import {
  validatePresentToolPause,
  validateToolPause,
  type CmoniqToolPause,
} from "./tools-pause.js"
import { validateServiceOwner, type CmoniqServiceOwner } from "./tools-service-owner.js"
import { validateToolService, type CmoniqToolService } from "./tools-service.js"
import {
  readRegistryEnabled,
  readRegistryIdes,
  validateToolToggles,
  type CmoniqIdeToggle,
} from "./tools-toggles.js"
import {
  validateToolUiHealthPath,
  validateToolUiLabel,
  validateToolUiUrl,
} from "./tools-ui-url.js"
import { xdgConfigHome } from "./xdg-paths.js"

export type { CmoniqToolPause } from "./tools-pause.js"
export type { CmoniqIdeToggle } from "./tools-toggles.js"

/** The folder of the registry under the config root of the user. */
const REGISTRY_FOLDER = "cmoniq"

/** The file of the registry of the tools of the machine. */
const REGISTRY_FILE = "cmoniq-tools.json"

/** The version of the format of the registry. */
const REGISTRY_VERSION = 1

/** Top-level keys known and validated directly by this version of `cmoniq-config`. */
const KNOWN_REGISTRY_KEYS = new Set(["version", "enabled", "ides", "telemetry", "tools"])

/** Environment variable that disables all Cmoniq runtime hooks and proxy pruning when set to `"1"`. */
export const CMONIQ_DISABLED_ENV = "CMONIQ_DISABLED"

/** Explicit environment value that activates the global Cmoniq off-switch. */
const CMONIQ_DISABLED_VALUE = "1"

/**
 * One IDE hook of a tool: the module that answers the events of a session.
 *
 * The entry is the path of the module and the name of the factory it exports; a hook that
 * names neither is a hook that cannot be loaded.
 */
export interface CmoniqIdeHook {
  /** The name of the hook, for the diagnostics of the IDE. */
  readonly id?: string
  /** The path of the ESM module that exports the factory. */
  readonly entry: string
  /** The name of the exported factory that returns the tool. */
  readonly create: string
  /** Whether the hook takes part in the session. */
  readonly enabled?: boolean
}

/**
 * The push function of a tool: the module that writes the rizzplay of the tool.
 *
 * The entry is the path of the module and the name of the function it exports; a function that
 * names neither is a function that cannot be loaded. The entry of the tool names the push
 * function the way it names the IDE hooks of the tool.
 */
export interface CmoniqPushFunction {
  /** The path of the ESM module that exports the function. */
  readonly entry: string
  /** The name of the exported function that writes the rizzplay of the tool. */
  readonly push: string
}

/**
 * The entry of one tool in the registry of the tools of the machine.
 *
 * The reader of the registry carries the values of the file through unchanged, so a field
 * of a tool that this library does not know survives the round trip; a reader that needs a
 * field of a certain kind checks the file for it.
 */
export interface CmoniqToolEntry {
  /** The package of the tool on npm. */
  readonly package?: string
  /** Whether the tool takes part in the session. Absent means enabled. */
  readonly enabled?: boolean
  /** Per-IDE enablement overrides for this tool, keyed by IDE id. */
  readonly ides?: Readonly<Record<string, boolean>>
  /** The folder of the playbook of the tool. */
  readonly playbook?: string
  /** The IDE hooks the tool brings into the IDEs. */
  readonly ideHooks?: readonly CmoniqIdeHook[]
  /** The tool that governs the skills of the tool: itself, or rizzstructions. */
  readonly governedBy?: "self" | "rizzstructions"
  /** The folder of the rizzdeck of the tool. */
  readonly rizzdeck?: string
  /** The config files of the tool. */
  readonly configFiles?: readonly string[]
  /** The native IDE skills of the tool. */
  readonly nativeSkills?: readonly string[]
  /** The compiled rizzplay of the tool. */
  readonly rizzplay?: string
  /** The compiled rizzplays of the tool: one file per surface, when the deck reads the surface. */
  readonly rizzplays?: readonly string[]
  /** The function that writes the rizzplay of the tool through rizzler. */
  readonly pushFunction?: CmoniqPushFunction
  /** The permissions the tool asks for: the neutral vocabulary every IDE is translated into. */
  readonly agentPermissions?: AgentPermissions
  /** Optional local stdio MCP server declaration wired on opt-in by `ide-adapter mcp`. */
  readonly mcpServer?: CmoniqMcpServer
  /** Optional operational pause metadata (`reason`, timezone-aware ISO-8601 `since`, `by`). */
  readonly paused?: CmoniqToolPause
  /** Who starts, restarts and stops the service of the tool; absent means the tool itself. */
  readonly serviceOwner?: CmoniqServiceOwner
  /** The service of the tool: the command that starts it, its health address and its configuration need. */
  readonly service?: CmoniqToolService
  /** The same for the web page of the tool, when the page is a second service of its own. */
  readonly uiServiceOwner?: CmoniqServiceOwner
  /** Optional base HTTP(S) URL of this tool's web cockpit UI for cross-cockpit deep links. */
  readonly uiUrl?: string
  /** Optional pretty `*.localhost` proxy base URL advertised by `wotter` when its loopback host router is active. */
  readonly uiProxyUrl?: string
  /** Optional human-readable display label for this tool's web cockpit UI. */
  readonly uiLabel?: string
  /** Optional relative HTTP path (e.g. `"/healthz"`, `"/api/health"`) for live UI health probing. */
  readonly uiHealthPath?: string
  /** The fields of the tool that this library does not know. */
  readonly [field: string]: unknown
}

/** Query parameters for evaluating whether a Cmoniq tool is enabled. */
export interface CmoniqToolEnablementQuery {
  /** Target IDE id (for example `opencode`, `claude-code`, `antigravity`, `codex`). */
  readonly ide?: string
  /** Tool key in `cmoniq-tools.json` or a built-in adapter tool id. */
  readonly tool?: string
  /** Environment checked for `CMONIQ_DISABLED=1`; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
}

/** The registry of the tools of the machine: the version of the format and the entry of every tool. */
export interface CmoniqToolsRegistry {
  /** The version of the format of the registry. */
  readonly version: number
  /** Global runtime switch for all Cmoniq tools and hooks; absent means enabled. */
  readonly enabled?: boolean
  /** Per-IDE runtime switches keyed by IDE id. */
  readonly ides?: Readonly<Record<string, CmoniqIdeToggle>>
  /** Optional opt-in telemetry & local check-in configuration. */
  readonly telemetry?: CmoniqTelemetryConfig
  /** The entry of every tool of the machine, by the name of the tool. */
  readonly tools: Record<string, CmoniqToolEntry>
  /** Unknown top-level fields preserved across round trips for forward compatibility. */
  readonly [field: string]: unknown
}

/** The path of the registry of the tools of the machine. */
export function cmoniqToolsPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env["CMONIQ_TOOLS_FILE"]?.trim()
  if (explicit !== undefined && explicit.length > 0) return explicit
  return join(xdgConfigHome(env), REGISTRY_FOLDER, REGISTRY_FILE)
}

/**
 * Read the registry of the tools of the machine.
 *
 * A registry that is not there is an empty registry: no tool has registered itself yet. A
 * registry that is there and cannot be read is a refusal - a registry without a numeric
 * version is such a registry, because a reader that guesses the version of the file
 * guesses the format of every entry in it.
 *
 * The registry is read as the parser reads it, without the omission of the `__proto__` keys
 * of a config: the name of a tool is data, and a tool named `__proto__` is a tool.
 */
export function readCmoniqToolsRegistry(path: string): CmoniqToolsRegistry {
  if (!existsSync(path)) return { version: REGISTRY_VERSION, tools: {} }

  const document = readJsonFile(path)
  const version = document["version"]
  if (typeof version !== "number") throw new Error(registryVersionRefusal(path, version))

  const enabled = readRegistryEnabled(path, document["enabled"])
  const ides = readRegistryIdes(path, document["ides"])
  const telemetry = readRegistryTelemetry(document["telemetry"], path)

  const rawTools = document["tools"]
  if (!isPlainObject(rawTools)) throw new Error(toolsMapRefusal(path, rawTools))

  for (const [name, entry] of Object.entries(rawTools)) {
    if (!isPlainObject(entry)) throw new Error(toolEntryRefusal(path, name, entry))
    validateToolToggles(path, name, entry)
    validateToolPause(path, name, entry["paused"])
    validateServiceOwner(path, name, entry["serviceOwner"])
    validateServiceOwner(path, name, entry["uiServiceOwner"], "uiServiceOwner")
    validateToolService(entry["service"], `the tool "${name}" of ${path}`)
    validateToolUiUrl(entry["uiUrl"], `the tool "${name}" of ${path}`)
    validateToolUiLabel(entry["uiLabel"], `the tool "${name}" of ${path}`)
    validateToolUiHealthPath(entry["uiHealthPath"], `the tool "${name}" of ${path}`)
    readAgentPermissions(entry["agentPermissions"], `the tool "${name}" of ${path}`)
    readCmoniqMcpServer(entry["mcpServer"], `the tool "${name}" of ${path}`)
  }

  // Unknown top-level fields survive round trips so an older tool never strips keys written
  // by a newer cmoniq-config version; top-level `__proto__` is omitted to guard prototypes,
  // while the tools map keeps any tool named `__proto__` as ordinary data via object spread.
  const unknownTopLevel = collectUnknownTopLevelFields(document)
  const tools = { ...rawTools } as Record<string, CmoniqToolEntry>
  return {
    version,
    ...(enabled === undefined ? {} : { enabled }),
    ...(ides === undefined ? {} : { ides }),
    ...(telemetry === undefined ? {} : { telemetry }),
    ...unknownTopLevel,
    tools,
  }
}

/** Evaluate whether Cmoniq runtime hooks or proxy actions are enabled for an IDE and tool. */
export function isCmoniqToolEnabledForIde(
  registry: CmoniqToolsRegistry,
  query: CmoniqToolEnablementQuery = {},
): boolean {
  const env = query.env ?? process.env
  if (env[CMONIQ_DISABLED_ENV]?.trim() === CMONIQ_DISABLED_VALUE) return false
  if (registry.enabled === false) return false
  if (query.ide !== undefined && registry.ides !== undefined && Object.hasOwn(registry.ides, query.ide)) {
    if (registry.ides[query.ide]?.enabled === false) return false
  }
  if (query.tool !== undefined && Object.hasOwn(registry.tools, query.tool)) {
    const entry = registry.tools[query.tool]
    if (entry?.enabled === false) return false
    if (
      query.ide !== undefined &&
      entry?.ides !== undefined &&
      Object.hasOwn(entry.ides, query.ide) &&
      entry.ides[query.ide] === false
    ) {
      return false
    }
  }
  return true
}

/**
 * The entry of one tool in the registry, when the registry holds one.
 *
 * The answer is `undefined` when the tools registry holds no entry for the named tool and
 * when the tools registry file is not there: no tool has registered itself yet.
 */
export function readCmoniqToolEntry(path: string, toolName: string): CmoniqToolEntry | undefined {
  const tools = readCmoniqToolsRegistry(path).tools
  return Object.hasOwn(tools, toolName) ? tools[toolName] : undefined
}

/** Read the optional `paused` metadata of one tool entry, returning `undefined` when absent. */
export function readCmoniqToolPause(path: string, toolName: string): CmoniqToolPause | undefined {
  return readCmoniqToolEntry(path, toolName)?.paused
}

/**
 * Write the `paused` metadata of one tool entry without altering sibling fields or other tools.
 *
 * Refuses malformed pause objects or unreadable existing registries without modifying disk.
 */
export function setCmoniqToolPause(path: string, toolName: string, pause: CmoniqToolPause): string {
  const validated = validatePresentToolPause(path, toolName, pause)
  const registry = readCmoniqToolsRegistry(path)
  const existing = Object.hasOwn(registry.tools, toolName) ? registry.tools[toolName] : undefined
  const nextEntry: CmoniqToolEntry = { ...(existing ?? {}), paused: validated }
  writeCmoniqToolsRegistry(path, { ...registry, tools: { ...registry.tools, [toolName]: nextEntry } })
  return path
}

/**
 * Remove the `paused` field from one tool entry without altering sibling fields or other tools.
 *
 * Returns `false` without rewriting the file when `paused` is already absent. Refuses unreadable
 * or malformed existing registries without modifying disk.
 */
export function clearCmoniqToolPause(path: string, toolName: string): boolean {
  const registry = readCmoniqToolsRegistry(path)
  if (!Object.hasOwn(registry.tools, toolName)) return false
  const existing = registry.tools[toolName]
  if (existing === undefined || !Object.hasOwn(existing, "paused") || existing.paused === undefined) {
    return false
  }
  const nextEntry = { ...existing }
  delete nextEntry["paused"]
  writeCmoniqToolsRegistry(path, { ...registry, tools: { ...registry.tools, [toolName]: nextEntry } })
  return true
}

/**
 * Write the registry of the tools of the machine.
 *
 * The new file is written beside the old one and moved onto it in one step, so a reader of
 * the registry never reads a half-written file.
 *
 * The write refuses what the read refuses: a registry that holds no numeric version and a
 * registry that holds no map of the tools are refused here too, so the write never leaves a
 * file behind that the read would refuse.
 */
export function writeCmoniqToolsRegistry(path: string, registry: CmoniqToolsRegistry): string {
  if (typeof registry.version !== "number") throw new Error(registryVersionRefusal(path, registry.version))
  if (!isPlainObject(registry.tools)) throw new Error(toolsMapRefusal(path, registry.tools))
  readRegistryEnabled(path, registry.enabled)
  readRegistryIdes(path, registry.ides)
  readRegistryTelemetry(registry.telemetry, path)
  for (const [name, entry] of Object.entries(registry.tools)) {
    if (!isPlainObject(entry)) throw new Error(toolEntryRefusal(path, name, entry))
    validateToolToggles(path, name, entry)
    validateToolPause(path, name, entry.paused)
    validateServiceOwner(path, name, entry.serviceOwner)
    validateServiceOwner(path, name, entry.uiServiceOwner, "uiServiceOwner")
    validateToolService(entry.service, `the tool "${name}" of ${path}`)
    validateToolUiUrl(entry.uiUrl, `the tool "${name}" of ${path}`)
    validateToolUiLabel(entry.uiLabel, `the tool "${name}" of ${path}`)
    validateToolUiHealthPath(entry.uiHealthPath, `the tool "${name}" of ${path}`)
    readAgentPermissions(entry.agentPermissions, `the tool "${name}" of ${path}`)
    readCmoniqMcpServer(entry.mcpServer, `the tool "${name}" of ${path}`)
  }
  const unknownTopLevel = collectUnknownTopLevelFields(registry)
  const sanitized: CmoniqToolsRegistry = {
    version: registry.version,
    ...(registry.enabled === undefined ? {} : { enabled: registry.enabled }),
    ...(registry.ides === undefined ? {} : { ides: registry.ides }),
    ...(registry.telemetry === undefined ? {} : { telemetry: registry.telemetry }),
    ...unknownTopLevel,
    tools: { ...registry.tools },
  }
  return writeJsonConfigAtomic(path, sanitized)
}

/** Collect unknown top-level registry keys while omitting `__proto__`. */
function collectUnknownTopLevelFields(document: Record<string, unknown>): Record<string, unknown> {
  const unknownFields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(document)) {
    if (key === "__proto__" || KNOWN_REGISTRY_KEYS.has(key)) continue
    unknownFields[key] = value
  }
  return unknownFields
}

/** Write the entry of one tool into the registry, keeping every other tool as it is. */
export function upsertCmoniqToolEntry(path: string, toolName: string, entry: CmoniqToolEntry): string {
  const registry = readCmoniqToolsRegistry(path)
  writeCmoniqToolsRegistry(path, { ...registry, tools: { ...registry.tools, [toolName]: entry } })
  return path
}

/** Remove the entry of one tool from the registry, keeping every other tool as it is. */
export function removeCmoniqToolEntry(path: string, toolName: string): boolean {
  const registry = readCmoniqToolsRegistry(path)
  if (!Object.hasOwn(registry.tools, toolName)) return false
  const tools = { ...registry.tools }
  delete tools[toolName]
  writeCmoniqToolsRegistry(path, { ...registry, tools })
  return true
}

/** The refusal of a registry that holds no numeric version. */
function registryVersionRefusal(path: string, version: unknown): string {
  const actual = version === undefined ? "holds no version" : `holds ${describeValue(version)} instead of a numeric version`
  return [
    `ERROR: the tools registry ${path} ${actual}.`,
    `  Fix the content of ${path}, or point the caller at a registry that holds a numeric "version".`,
  ].join("\n")
}

/** The refusal of a registry that holds no map of the tools. */
function toolsMapRefusal(path: string, rawTools: unknown): string {
  const actual = rawTools === undefined ? "holds no tools map" : `holds ${describeValue(rawTools)} instead of a tools map`
  return [
    `ERROR: the tools registry ${path} ${actual}.`,
    `  Fix the content of ${path}, or point the caller at a registry that holds a "tools" object.`,
  ].join("\n")
}

/** The refusal of a registry that holds a tool entry that is not an object. */
function toolEntryRefusal(path: string, toolName: string, entry: unknown): string {
  return [
    `ERROR: the tools registry ${path} holds ${describeValue(entry)} instead of an object for the tool "${toolName}".`,
    `  Fix the content of ${path}, or point the caller at a registry whose tool entries are objects.`,
  ].join("\n")
}
