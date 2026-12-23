/**
 * The places of the machine that the XDG convention names.
 *
 * Every config of the cmoniq tools is a plain JSON file under one of the three roots of the
 * convention: the config the user edits, the state the tools keep, and the cache they fill.
 * A tool that names a root itself keeps working on a machine whose roots live elsewhere.
 */
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * The home of the user: `$HOME`, else the home of the process.
 *
 * The convention of the XDG roots is built on `$HOME`, and a tool that is handed the
 * environment of another machine must see the home of that machine.
 */
export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  const named = env["HOME"]?.trim()
  return named !== undefined && named.length > 0 ? named : homedir()
}

/** The root of the config of the user: `$XDG_CONFIG_HOME`, else `$HOME/.config`. */
export function xdgConfigHome(env: NodeJS.ProcessEnv = process.env): string {
  const named = env["XDG_CONFIG_HOME"]?.trim()
  return named !== undefined && named.length > 0 ? named : join(homeDir(env), ".config")
}

/** The root of the state of the user: `$XDG_STATE_HOME`, else `$HOME/.local/state`. */
export function xdgStateHome(env: NodeJS.ProcessEnv = process.env): string {
  const named = env["XDG_STATE_HOME"]?.trim()
  return named !== undefined && named.length > 0 ? named : join(homeDir(env), ".local", "state")
}

/** The root of the cache of the user: `$XDG_CACHE_HOME`, else `$HOME/.cache`. */
export function xdgCacheHome(env: NodeJS.ProcessEnv = process.env): string {
  const named = env["XDG_CACHE_HOME"]?.trim()
  return named !== undefined && named.length > 0 ? named : join(homeDir(env), ".cache")
}

/** The root of the data of the user: `$XDG_DATA_HOME`, else `$HOME/.local/share`. */
export function xdgDataHome(env: NodeJS.ProcessEnv = process.env): string {
  const named = env["XDG_DATA_HOME"]?.trim()
  return named !== undefined && named.length > 0 ? named : join(homeDir(env), ".local", "share")
}

/**
 * Replace the leading `~` of a path with the home of the user.
 *
 * A config file names a path the way a person writes it (`~/.config/cmoniq/playbook`), and
 * the reader of the config has to reach the file the person meant. The home is the home that
 * every root of this module resolves, so that the module names the home of the user in one
 * place only.
 */
export function expandTilde(path: string): string {
  const home = homeDir()
  if (path === "~") return home
  if (path.startsWith("~/")) return join(home, path.slice(2))
  return path
}
