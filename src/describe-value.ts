/**
 * The kind of a value, as a reader can act on it.
 *
 * A refusal that says only "the value is wrong" sends the reader after the wrong thing:
 * the kind of the value - an array, a string, an undefined - says what the file holds and
 * what a fix has to change.
 */
export function describeValue(value: unknown): string {
  if (value === null) return "null"
  if (value === undefined) return "undefined"
  if (Array.isArray(value)) return "an array"
  const kind = typeof value
  return kind === "object" ? "an object" : `a ${kind}`
}
