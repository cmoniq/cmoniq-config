/**
 * What this machine knows about the connections of the Cmoniq tools.
 *
 * `@cmoniq/cmoniq-map` judges the connections but opens no file and no network connection. This
 * module reads the machine for it: a tool passes the answer of `readConnectionData` on.
 */
import { accessSync, constants, readFileSync, statSync } from "node:fs"
import { networkInterfaces } from "node:os"
import { delimiter, join, resolve } from "node:path"
import { readMapExtension, type MapExtension } from "./map-extension.js"
import { resolveWindowsExecutable } from "./spawn-command.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry } from "./tools-registry.js"
import { homeDir, xdgConfigHome } from "./xdg-paths.js"

/** The answer to one request for a file: its text, or why there is none. */
export type ConnectionFile =
  | { readonly state: "read"; readonly text: string }
  | { readonly state: "missing" }
  | { readonly state: "folder-missing" }
  | { readonly state: "unreadable" }

/** What cmoniq-config knows about the machine, for the check of the connections. */
export interface ConnectionData {
  /** The tools that the registry names, that are not switched off and whose executable is on `PATH`. */
  readonly installedTools: readonly string[]
  /** The addresses of the network interfaces of the machine. */
  readonly machineAddresses: readonly string[]
  /** The environment variables that the caller sees. */
  readonly env: Readonly<Record<string, string | undefined>>
  /** The personal extension of the map with its state. */
  readonly extension: MapExtension
  /** Read a file below `folder`. Without `folder`, a relative path starts at the config root of the user. */
  readonly readFile: (path: string, folder?: string) => ConnectionFile
}

/** Read the connection data of this machine. A malformed tools registry throws, as for every reader of it. */
export function readConnectionData(env: NodeJS.ProcessEnv = process.env): ConnectionData {
  return {
    installedTools: listInstalledTools(env),
    machineAddresses: listMachineAddresses(),
    env: { ...env },
    extension: readMapExtension(env),
    readFile: (path, folder) => readConnectionFile(path, folder, env),
  }
}

function listInstalledTools(env: NodeJS.ProcessEnv): string[] {
  const { tools } = readCmoniqToolsRegistry(cmoniqToolsPath(env))
  return Object.entries(tools)
    .filter(([name, entry]) => entry.enabled !== false && isOnPath(name, env))
    .map(([name]) => name)
}

function isOnPath(executable: string, env: NodeJS.ProcessEnv): boolean {
  if (process.platform === "win32") return resolveWindowsExecutable(executable, env) !== undefined
  const folders = (env["PATH"] ?? "").split(delimiter).filter((folder) => folder.length > 0)
  return folders.some((folder) => isExecutableFile(join(folder, executable)))
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function listMachineAddresses(): string[] {
  const addresses = Object.values(networkInterfaces()).flatMap((entries) =>
    (entries ?? []).map((entry) => entry.address),
  )
  return [...new Set(addresses)]
}

/** Only a named folder can be `folder-missing`: without a config root, no settings file exists. */
function readConnectionFile(path: string, folder: string | undefined, env: NodeJS.ProcessEnv): ConnectionFile {
  const base = folder === undefined ? xdgConfigHome(env) : expandHome(folder, env)
  if (folder !== undefined && !isFolder(base)) return { state: "folder-missing" }
  try {
    return { state: "read", text: readFileSync(resolve(base, expandHome(path, env)), "utf8") }
  } catch (cause) {
    return { state: isMissingFile(cause) ? "missing" : "unreadable" }
  }
}

/**
 * Replace a leading `~` with the home that `env` names. `expandTilde` cannot take `env`: callers
 * pass it to `map`, which would hand over the index as the second argument.
 */
function expandHome(path: string, env: NodeJS.ProcessEnv): string {
  return path === "~" || path.startsWith("~/") ? join(homeDir(env), path.slice(1)) : path
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** `ENOTDIR` is a path that goes through a file, so the file it names does not exist either. */
function isMissingFile(cause: unknown): boolean {
  const code = (cause as NodeJS.ErrnoException).code
  return code === "ENOENT" || code === "ENOTDIR"
}
