/**
 * The plain JSON object of a JSON file, as the parser reads it.
 *
 * The read of a file is a thing of its own: the reader of a config omits the `__proto__`
 * keys of the file, because such a key would change the prototype of the object the reader
 * holds, while the registry of the tools keeps them, because the name of a tool is data and
 * not a key of a config.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"

/** The causes of the refusal of a JSON file, in a word each. */
export type JsonConfigRefusalKind = "missing" | "unreadable" | "not-json" | "not-object"

/**
 * The refusal of a JSON file that cannot be used.
 *
 * The kind names the cause in a word, so that a tool that reads the file can build its own
 * message — the tool knows the name of its own config and the way out of it, and the
 * library does not.
 */
export class JsonConfigError extends Error {
  constructor(
    /** The file that was refused. */
    readonly path: string,
    /** The cause of the refusal, in a word. */
    readonly kind: JsonConfigRefusalKind,
    /** The message of the refusal — the verdict, the cause and the way out. */
    message: string,
    /** The value that was read, when the file holds no object. */
    readonly value?: unknown,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = "JsonConfigError"
  }
}

/** Read a JSON file that has to hold an object, as the parser reads it. */
export function readJsonFile(path: string): Record<string, unknown> {
  if (!existsSync(path)) throw new JsonConfigError(path, "missing", missingFileMessage(path))

  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch (cause) {
    throw new JsonConfigError(path, "unreadable", unreadableFileMessage(path, cause), undefined, { cause })
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    throw new JsonConfigError(path, "not-json", notJsonMessage(path, raw, cause), undefined, { cause })
  }

  if (!isPlainObject(parsed)) {
    throw new JsonConfigError(path, "not-object", notObjectMessage(path, parsed), parsed)
  }
  return parsed
}

/** The refusal of a config file that is not there. */
function missingFileMessage(path: string): string {
  const folder = dirname(path)
  const nearest = nearestJsonFiles(folder)
  return [
    `ERROR: the config file ${path} does not exist.`,
    nearest.length > 0
      ? `  The nearest files are: ${nearest.join(", ")}.`
      : `  The folder ${folder} holds no JSON file.`,
    `  Create the file, or point the caller at a file that exists.`,
  ].join("\n")
}

/** The refusal of a config file that cannot be read. */
function unreadableFileMessage(path: string, cause: unknown): string {
  return [
    `ERROR: the config file ${path} cannot be read: ${detailOf(cause)}`,
    `  Make the file readable, or point the caller at a file that can be read.`,
  ].join("\n")
}

/** The refusal of a config file that holds no JSON. */
function notJsonMessage(path: string, raw: string, cause: unknown): string {
  const detail = detailOf(cause)
  return [
    `ERROR: the config file ${path} is not readable JSON: ${detail}`,
    `  ${excerptNear(raw, detail)}`,
    `  Fix the JSON in ${path}, or point the caller at a file that holds a JSON object.`,
  ].join("\n")
}

/** The refusal of a config file that holds no object. */
function notObjectMessage(path: string, value: unknown): string {
  return [
    `ERROR: the config file ${path} holds ${describeValue(value)} instead of a JSON object.`,
    `  Fix the content of ${path}, or point the caller at a file that holds a JSON object.`,
  ].join("\n")
}

/** The JSON files of a folder, the nearest match of a file that is not there. */
function nearestJsonFiles(folder: string): string[] {
  if (!existsSync(folder)) return []
  try {
    return readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .slice(0, 5)
      .map((name) => join(folder, name))
  } catch {
    return []
  }
}

/** The reason of a failure, as a reader can act on it. */
function detailOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * The content of the file around the place the parser refused, as a reader can act on it.
 *
 * The parser names the place it stopped at; the reader of the refusal has to see what is
 * there. The excerpt is the one line of the file that holds the place, so a typo shows
 * itself without opening the file.
 */
function excerptNear(raw: string, detail: string): string {
  const position = /position (\d+)/.exec(detail)?.[1]
  const offset = position === undefined ? 0 : Number(position)
  const line = lineAt(raw, offset).trim()
  const text = line.length > 80 ? `${line.slice(0, 77)}...` : line
  const where = position === undefined ? "" : " near the error"
  return `The file holds${where}: ${text.length > 0 ? text : "(no text)"}`
}

/** The line of the file that holds the given place. */
function lineAt(raw: string, offset: number): string {
  const start = raw.lastIndexOf("\n", Math.max(0, offset - 1)) + 1
  const end = raw.indexOf("\n", start)
  return raw.slice(start, end === -1 ? raw.length : end)
}
