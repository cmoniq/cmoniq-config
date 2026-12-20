/**
 * Tells whether a value is a plain object.
 *
 * The configs of the cmoniq tools are JSON objects: a reader that accepts an array or a
 * number as a config reads a file of another kind and calls it a config.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
