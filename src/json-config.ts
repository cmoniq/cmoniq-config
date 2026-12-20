/**
 * The reading and the writing of the plain JSON config files of the cmoniq tools.
 *
 * Every config of the tools is JSON, and every config is written in one step: the new file
 * is written beside the old one and moved onto it with a single rename, so a reader of the
 * config never reads a half-written file. A file that cannot be read is a refusal and not an
 * empty config — a tool that acts on a config it does not understand acts on the wrong thing.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import { readJsonFile } from "./json-file.js"

export { JsonConfigError, type JsonConfigRefusalKind } from "./json-file.js"

/** Read a JSON config file that has to hold an object. */
export function readJsonConfig(path: string): Record<string, unknown> {
  return withoutProtoKeys(readJsonFile(path)) as Record<string, unknown>
}

/**
 * The value of a config file, without the key that would change the prototype of a reader.
 *
 * A `__proto__` key of a JSON file is an ordinary key for the parser and a trap for the
 * reader: it would change the prototype of the object the reader holds. The key is omitted at
 * every depth, because a nested key travels into a merged config unchanged and would still
 * change the prototype of a reader of that config.
 */
function withoutProtoKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => withoutProtoKeys(item))
  if (!isPlainObject(value)) return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__") continue
    result[key] = withoutProtoKeys(item)
  }
  return result
}

/**
 * Read several JSON config files and merge them into one.
 *
 * The merge is key by key and recurses into nested plain objects, with the later file winning:
 * a machine keeps the defaults of a tool in one object and the changes of the user in another,
 * so a partial section overrides only the keys it names while keeping sibling defaults intact.
 * Arrays, primitives, and null replace the earlier value outright. A file that cannot be read
 * is a refusal, exactly as it is for one file alone.
 */
export function readMergedJsonConfigs(
  paths: readonly string[],
  defaults?: Record<string, unknown>,
): Record<string, unknown> {
  // The defaults are the first layer of the merge, so a `__proto__` key of the defaults is
  // omitted like a `__proto__` key of a file.
  let merged: Record<string, unknown> =
    defaults === undefined ? {} : (withoutProtoKeys(defaults) as Record<string, unknown>)
  for (const path of paths) {
    merged = mergePlainObjects(merged, readJsonConfig(path))
  }
  return merged
}

/** Merge two plain objects recursively; nested plain objects merge key by key, everything else replaces. */
function mergePlainObjects(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    // An assignment to `__proto__` would change the prototype of the result instead of adding
    // a key to it, so the key never becomes a property of the result.
    if (key === "__proto__") continue
    const existing = result[key]
    result[key] =
      isPlainObject(existing) && isPlainObject(value)
        ? mergePlainObjects(existing, value)
        : value
  }
  return result
}

/**
 * Write a JSON config file in one step.
 *
 * The new file is written beside the old one and moved onto it with a single rename, so a
 * reader of the config never reads a half-written file. The path of the file that was
 * written is the answer.
 */
export function writeJsonConfigAtomic(path: string, data: unknown): string {
  const text = serializeConfig(path, data)
  const folder = dirname(path)

  try {
    mkdirSync(folder, { recursive: true })
  } catch (cause) {
    throw new Error(
      `ERROR: the folder ${folder} of the config file ${path} cannot be created: ${detailOf(cause)}\n` +
        `  Create the folder, or point the caller at a folder that exists.`,
      { cause },
    )
  }

  const temporary = `${path}.tmp-${process.pid}`
  try {
    writeFileSync(temporary, text, "utf8")
    renameSync(temporary, path)
  } catch (cause) {
    rmSync(temporary, { force: true })
    throw new Error(
      `ERROR: the config file ${path} cannot be written: ${detailOf(cause)}\n` +
        `  Make the folder writable, or point the caller at a file that can be written.`,
      { cause },
    )
  }
  return path
}

/** The text of a config file, or the refusal of a value that JSON cannot hold. */
function serializeConfig(path: string, data: unknown): string {
  let serialised: string | undefined
  try {
    serialised = JSON.stringify(data, undefined, 2)
  } catch (cause) {
    throw new Error(
      `ERROR: the config file ${path} cannot hold the given value as JSON: ${detailOf(cause)}\n` +
        `  Give a value that JSON can hold (no cycles, no functions).`,
      { cause },
    )
  }
  if (serialised === undefined) {
    throw new Error(
      `ERROR: the config file ${path} cannot hold the given value as JSON: the value is ${describeValue(data)}.\n` +
        `  Give a value that JSON can hold.`,
    )
  }
  return `${serialised}\n`
}

/** The reason of a failure, as a reader can act on it. */
function detailOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
