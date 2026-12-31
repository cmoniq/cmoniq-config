/**
 * The service of a tool: how it starts, where its health is read and whether it needs a
 * configuration first.
 *
 * The three values are what the programs of the machine need to run a service of a Cmoniq tool
 * without knowing the tool: the command that starts it, the address that answers whether it is
 * healthy, and whether a configuration has to be there before it starts at all.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"

/** The protocols a health address of a service may use. */
const ALLOWED_HEALTH_PROTOCOLS = new Set(["http:", "https:"])

/** The fields a service holds; a field that is not one of them is a refusal. */
const SERVICE_FIELDS = ["command", "healthUrl", "needsConfig"] as const

/** The service of a tool, as the tools registry holds it. */
export interface CmoniqToolService {
  /** The command that starts the service, as the arguments of a program. */
  readonly command: readonly string[]
  /** The address that answers whether the service is healthy. */
  readonly healthUrl: string
  /** Whether the tool needs a configuration before the service can start. */
  readonly needsConfig: boolean
}

/**
 * Validate the service of a tool entry; an absent service names no service.
 *
 * A service that names no command, no health address or no answer about the configuration is a
 * refusal: a program that reads it cannot start the service or check it.
 */
export function validateToolService(raw: unknown, context: string): CmoniqToolService | undefined {
  if (raw === undefined) return undefined
  if (!isPlainObject(raw)) {
    throw new Error(serviceRefusal(context, `holds ${describeValue(raw)} instead of an object for "service"`))
  }
  const unknown = Object.keys(raw).filter((key) => !SERVICE_FIELDS.includes(key as (typeof SERVICE_FIELDS)[number]))
  if (unknown.length > 0) {
    throw new Error(
      serviceRefusal(context, `holds the unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")} in "service"`),
    )
  }

  const command = raw["command"]
  if (!Array.isArray(command) || command.length === 0) {
    throw new Error(serviceRefusal(context, `holds ${describeValue(command)} instead of a command for "service.command"`))
  }
  if (!command.every((part) => typeof part === "string" && part.trim().length > 0)) {
    throw new Error(serviceRefusal(context, `holds ${describeValue(command)} instead of a command of texts for "service.command"`))
  }

  const healthUrl = raw["healthUrl"]
  if (typeof healthUrl !== "string" || healthUrl.trim().length === 0) {
    throw new Error(serviceRefusal(context, `holds ${describeValue(healthUrl)} instead of a health address for "service.healthUrl"`))
  }
  const address = healthUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    throw new Error(serviceRefusal(context, `holds the unreadable health address "${address}" in "service.healthUrl"`))
  }
  if (!ALLOWED_HEALTH_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      serviceRefusal(context, `holds the health address "${address}" with the unsupported protocol "${parsed.protocol}" in "service.healthUrl"`),
    )
  }

  const needsConfig = raw["needsConfig"]
  if (typeof needsConfig !== "boolean") {
    throw new Error(serviceRefusal(context, `holds ${describeValue(needsConfig)} instead of a yes-or-no value for "service.needsConfig"`))
  }

  return { command: [...command], healthUrl: address, needsConfig }
}

/** Format a refusal naming the registry path, the tool name, the cause and the way out. */
function serviceRefusal(context: string, cause: string): string {
  return [
    `ERROR: ${context} ${cause}.`,
    `  Fix "service" to { "command": ["<program>", ...], "healthUrl": "http://<host>/<path>", "needsConfig": true | false }.`,
  ].join("\n")
}
