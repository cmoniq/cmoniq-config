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
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import { readJsonFile } from "./json-file.js"
import { writeJsonConfigAtomic } from "./json-config.js"
import { xdgConfigHome } from "./xdg-paths.js"

/** The folder of the registry under the config root of the user. */
const REGISTRY_FOLDER = "cmoniq"

/** The file of the registry of the tools of the machine. */
const REGISTRY_FILE = "cmoniq-tools.json"

/** The version of the format of the registry. */
const REGISTRY_VERSION = 1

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
  /** The fields of the tool that this library does not know. */
  readonly [field: string]: unknown
}

/** The registry of the tools of the machine: the version of the format and the entry of every tool. */
export interface CmoniqToolsRegistry {
  /** The version of the format of the registry. */
  readonly version: number
  /** The entry of every tool of the machine, by the name of the tool. */
  readonly tools: Record<string, CmoniqToolEntry>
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

  const rawTools = document["tools"]
  if (!isPlainObject(rawTools)) throw new Error(toolsMapRefusal(path, rawTools))

  for (const [name, entry] of Object.entries(rawTools)) {
    if (!isPlainObject(entry)) throw new Error(toolEntryRefusal(path, name, entry))
    readAgentPermissions(entry["agentPermissions"], `the tool "${name}" of ${path}`)
  }

  // The map of the tools is copied with a spread, so a tool named `__proto__` stays a tool
  // of the map instead of becoming the prototype of it - and the write of the registry keeps
  // it, like every other tool.
  const tools = { ...rawTools } as Record<string, CmoniqToolEntry>
  return { version, tools }
}

/**
 * The entry of one tool in the registry, when the registry holds one.
 *
 * The answer is `undefined` when the tools registry holds no entry for the named tool and
 * when the tools registry file is not there: no tool has registered itself yet.
 */
export function readCmoniqToolEntry(path: string, toolName: string): CmoniqToolEntry | undefined {
  return readCmoniqToolsRegistry(path).tools[toolName]
}

/**
 * Write the registry of the tools of the machine.
 *
 * The new file is written beside the old one and moved onto it in one step, so a reader of
 * the registry never reads a half-written file.
 */
export function writeCmoniqToolsRegistry(path: string, registry: CmoniqToolsRegistry): string {
  for (const [name, entry] of Object.entries(registry.tools)) {
    readAgentPermissions(entry.agentPermissions, `the tool "${name}" of ${path}`)
  }
  return writeJsonConfigAtomic(path, registry)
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
