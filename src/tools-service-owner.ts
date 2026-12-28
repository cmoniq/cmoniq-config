/**
 * The service owner of a tool: who starts, restarts and stops the service of the tool.
 *
 * Exactly one owner is responsible for a service. Every other program that wants the service to
 * run asks the owner, so two starters never compete for the port of the service.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"
import { readCmoniqToolEntry, upsertCmoniqToolEntry } from "./tools-registry.js"

/**
 * The fields of a tool entry that name a service owner: `serviceOwner` for the service of the
 * tool, `uiServiceOwner` for its web page when the page is a second service of its own.
 */
export const CMONIQ_SERVICE_OWNER_FIELDS = ["serviceOwner", "uiServiceOwner"] as const
export type CmoniqServiceOwnerField = (typeof CMONIQ_SERVICE_OWNER_FIELDS)[number]

/** The service owner stored under `tools.<tool>.serviceOwner` or `tools.<tool>.uiServiceOwner`. */
export type CmoniqServiceOwner =
  /** The tool starts its own service with its own service command. */
  | { readonly kind: "tool" }
  /** A unit of the systemd instance of the user runs the service. */
  | { readonly kind: "systemd-user"; readonly unit: string }

/** What a caller asks the owner of a service to do. */
export type CmoniqServiceVerb = "start" | "restart" | "stop"

/** The owner of a service that no supervisor was recorded for. */
const TOOL_OWNER: CmoniqServiceOwner = { kind: "tool" }

/** A systemd service unit name; the first character keeps it from being read as an option. */
const SERVICE_UNIT_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9:_.@\\-]*\.service$/

/** Validate an optional owner field on a tool entry; an absent field names the tool. */
export function validateServiceOwner(
  path: string,
  toolName: string,
  rawOwner: unknown,
  field: CmoniqServiceOwnerField = "serviceOwner",
): CmoniqServiceOwner {
  if (rawOwner === undefined) return TOOL_OWNER
  if (!isPlainObject(rawOwner)) {
    throw new Error(ownerRefusal(path, toolName, field, `holds ${describeValue(rawOwner)} instead of an object for "${field}"`))
  }
  const kind = rawOwner["kind"]
  if (kind === "tool") return rawOwner as unknown as CmoniqServiceOwner
  if (kind !== "systemd-user") {
    throw new Error(ownerRefusal(path, toolName, field, `holds ${JSON.stringify(kind)} for "${field}.kind"`))
  }
  const unit = rawOwner["unit"]
  if (typeof unit !== "string" || !SERVICE_UNIT_PATTERN.test(unit)) {
    throw new Error(ownerRefusal(path, toolName, field, `holds ${JSON.stringify(unit)} for "${field}.unit"`))
  }
  return rawOwner as unknown as CmoniqServiceOwner
}

/** Read the service owner of a tool; the tool owns its service until a supervisor is recorded. */
export function readCmoniqServiceOwner(
  path: string,
  toolName: string,
  field: CmoniqServiceOwnerField = "serviceOwner",
): CmoniqServiceOwner {
  return validateServiceOwner(path, toolName, readCmoniqToolEntry(path, toolName)?.[field], field)
}

/** Record the service owner of a tool without altering its other fields or other tools. */
export function setCmoniqServiceOwner(
  path: string,
  toolName: string,
  owner: CmoniqServiceOwner,
  field: CmoniqServiceOwnerField = "serviceOwner",
): string {
  const validated = validateServiceOwner(path, toolName, owner, field)
  return upsertCmoniqToolEntry(path, toolName, { ...readCmoniqToolEntry(path, toolName), [field]: validated })
}

/**
 * The command that asks a supervisor to act on the service, or `undefined` when the tool owns the
 * service and the caller uses the service command of the tool.
 */
export function supervisorCommand(owner: CmoniqServiceOwner, verb: CmoniqServiceVerb): readonly string[] | undefined {
  return owner.kind === "systemd-user" ? ["systemctl", "--user", verb, owner.unit] : undefined
}

/** Format a refusal naming the registry path, tool name, cause, and recovery action. */
function ownerRefusal(path: string, toolName: string, field: CmoniqServiceOwnerField, cause: string): string {
  return [
    `ERROR: the tools registry ${path} ${cause} for the tool "${toolName}".`,
    `  Fix "tools.${toolName}.${field}" in ${path} to { "kind": "tool" } or { "kind": "systemd-user", "unit": "<name>.service" }.`,
  ].join("\n")
}
