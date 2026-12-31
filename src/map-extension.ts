/**
 * The personal extension of the map of the connections: `~/.config/cmoniq/map.json`.
 *
 * The file holds private names, addresses and folders. No reason of this reader repeats any text
 * of the file, so that a caller can log the reason without a look at the content.
 */
import { lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isPlainObject } from "./is-plain-object.js"
import { xdgConfigHome } from "./xdg-paths.js"

/** The environment variable that names another file for the personal extension. */
export const CMONIQ_MAP_ENV = "CMONIQ_MAP_FILE"

const CMONIQ_CONFIG_FOLDER = "cmoniq"
const MAP_FILENAME = "map.json"
const PART_SCOPES: ReadonlySet<unknown> = new Set(["cmoniq", "personal", "outside"])

/** Why the personal extension cannot be used, without any text of the file. */
export type MapExtensionInvalidReason = "read_error" | "invalid_json" | "invalid_shape"

/** The personal extension with its state. `map` has the format of `@cmoniq/cmoniq-map`. */
export type MapExtension =
  | { readonly state: "absent"; readonly map: null }
  | { readonly state: "loaded"; readonly map: Readonly<Record<string, unknown>> }
  | { readonly state: "invalid"; readonly map: null; readonly reason: MapExtensionInvalidReason }

/** The path of the personal extension: `$CMONIQ_MAP_FILE`, else `cmoniq/map.json` below the config root. */
export function cmoniqMapPath(env: NodeJS.ProcessEnv = process.env): string {
  const named = env[CMONIQ_MAP_ENV]?.trim()
  if (named !== undefined && named.length > 0) return named
  return join(xdgConfigHome(env), CMONIQ_CONFIG_FOLDER, MAP_FILENAME)
}

/** Read the personal extension. A file that is not there is `absent`; no fault of the file throws. */
export function readMapExtension(env: NodeJS.ProcessEnv = process.env): MapExtension {
  const path = cmoniqMapPath(env)
  let text: string
  try {
    text = readFileSync(path, "utf8")
  } catch {
    return hasDirectoryEntry(path) ? invalidExtension("read_error") : { state: "absent", map: null }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return invalidExtension("invalid_json")
  }
  if (!isPlainObject(parsed) || !hasMapFormat(parsed)) return invalidExtension("invalid_shape")
  return { state: "loaded", map: parsed }
}

function invalidExtension(reason: MapExtensionInvalidReason): MapExtension {
  return { state: "invalid", map: null, reason }
}

/**
 * Whether anything is at the path. A link whose target is gone counts, because the user has set up
 * a personal extension that no tool can read.
 */
function hasDirectoryEntry(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code !== "ENOENT"
  }
}

function hasMapFormat(map: Record<string, unknown>): boolean {
  return (
    ["readOn", "docsBase"].every((field) => isOptional(map[field], (value) => typeof value === "string")) &&
    isOptional(map["roots"], isRootsSection) &&
    isOptional(map["tools"], isToolsSection) &&
    isOptional(map["topology"], isTopologySection)
  )
}

function isOptional(value: unknown, isValid: (value: unknown) => boolean): boolean {
  return value === undefined || isValid(value)
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function isRootsSection(value: unknown): boolean {
  return isPlainObject(value) && Object.values(value).every(isText)
}

function isToolsSection(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  return (
    ["zones", "groups", "views"].every((field) => isOptional(value[field], Array.isArray)) &&
    ["types", "partOverrides"].every((field) => isOptional(value[field], isPlainObject)) &&
    isOptional(value["libraries"], isLibraryList) &&
    isOptional(value["components"], (parts) => Array.isArray(parts) && parts.every(isPart)) &&
    isOptional(value["interfaces"], (connections) => Array.isArray(connections) && connections.every(isConnection))
  )
}

function isLibraryList(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  return Object.values(value).every(
    (library) => isPlainObject(library) && Array.isArray(library["usedBy"]) && library["usedBy"].every(isText),
  )
}

function isPart(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    isText(value["id"]) &&
    isOptional(value["name"], (name) => typeof name === "string") &&
    isOptional(value["scope"], (scope) => PART_SCOPES.has(scope))
  )
}

function isConnection(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    ["from", "to", "type"].every((field) => typeof value[field] === "string") &&
    isOptional(value["src"], (src) => typeof src === "string" || (Array.isArray(src) && src.every(isText))) &&
    isOptional(value["proof"], isText) &&
    isOptional(
      value["settings"],
      (settings) => Array.isArray(settings) && settings.length > 0 && settings.every(isSetting),
    )
  )
}

/** A setting names a file with a key or an environment variable, and a value unless it is a secret. */
function isSetting(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  const namesFile = isText(value["file"]) && isSettingKey(value["key"]) && value["env"] === undefined
  const namesVariable = isText(value["env"]) && value["file"] === undefined && value["key"] === undefined
  if (!namesFile && !namesVariable) return false
  if (value["secret"] === true) return value["value"] === undefined
  return value["secret"] === undefined && ["string", "number", "boolean"].includes(typeof value["value"])
}

function isSettingKey(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(isText)
}

function isTopologySection(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    ["columns", "zones", "nodes", "links"].every((field) => Array.isArray(value[field])) &&
    isPlainObject(value["types"])
  )
}
