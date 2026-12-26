/**
 * The neutral vocabulary of the permissions of an agent.
 *
 * One vocabulary for every IDE: a permission says what an agent may do with a command, with an
 * MCP server or with a path, and every IDE translates the permission into its own format. The
 * vocabulary knows no IDE and names no person - it is the part of the agent settings that every
 * tool and every developer can read.
 */
import { describeValue } from "./describe-value.js"
import { isPlainObject } from "./is-plain-object.js"

/** What an agent may do with a tool: always, only after a question, or never. */
export type AgentPermissionEffect = "allow" | "ask" | "deny"

/** The effects of the vocabulary, in the order a reader of them meets them. */
export const AGENT_PERMISSION_EFFECTS: readonly AgentPermissionEffect[] = ["allow", "ask", "deny"]

/** What an agent may do with a tool: a command, an MCP server, a path it may read, or a sub-agent. */
export type AgentPermissionKind = "command" | "mcp" | "readPath" | "subagent"

/** The kinds of the vocabulary, in the order a reader of them meets them. */
export const AGENT_PERMISSION_KINDS: readonly AgentPermissionKind[] = ["command", "mcp", "readPath", "subagent"]

/** One permission of an agent: what it may do, with which resource and with which effect. */
export interface AgentPermission {
  /** What the permission holds: a command, an MCP server or a path. */
  readonly kind: AgentPermissionKind
  /** The resource the permission holds: the command, the glob of the server or the path. */
  readonly resource: string
  /** The effect the permission has. */
  readonly effect: AgentPermissionEffect
}

/** The permissions of an agent: the neutral vocabulary, one permission after the other. */
export type AgentPermissions = readonly AgentPermission[]

/**
 * Read the permissions of a value, or refuse the value.
 *
 * The source names the place the value was looked up - the tool of a registry, or the file of
 * a developer - so that a refusal names the file and the tool the permissions came from. A
 * value that is not there is no permissions at all.
 */
export function readAgentPermissions(value: unknown, source: string): AgentPermissions {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(permissionsListRefusal(source, value))
  return value.map((permission, index) => {
    if (!isPlainObject(permission)) throw new Error(permissionObjectRefusal(source, index, permission))
    const kind = permission["kind"]
    if (!isAgentPermissionKind(kind)) throw new Error(permissionKindRefusal(source, index, kind))
    const resource = permission["resource"]
    if (typeof resource !== "string") throw new Error(permissionResourceRefusal(source, index, resource))
    if (resource.length === 0) throw new Error(permissionResourceRefusal(source, index, resource))
    const effect = permission["effect"]
    if (!isAgentPermissionEffect(effect)) throw new Error(permissionEffectRefusal(source, index, effect))
    return { kind, resource, effect }
  })
}

/** Whether a value is one of the effects of the vocabulary. */
function isAgentPermissionEffect(value: unknown): value is AgentPermissionEffect {
  return value === "allow" || value === "ask" || value === "deny"
}

/** Whether a value is one of the kinds of the vocabulary. */
function isAgentPermissionKind(value: unknown): value is AgentPermissionKind {
  return value === "command" || value === "mcp" || value === "readPath" || value === "subagent"
}

/** The refusal of a value that is not a list of permissions. */
function permissionsListRefusal(source: string, value: unknown): string {
  return [
    `ERROR: the permissions of ${source} are ${describeValue(value)} instead of a list of permissions.`,
    `  Fix the permissions of ${source}, or point the caller at a value that holds a list of permissions.`,
  ].join("\n")
}

/** The refusal of a permission that is not an object. */
function permissionObjectRefusal(source: string, index: number, permission: unknown): string {
  return [
    `ERROR: the permission ${index + 1} of ${source} is ${describeValue(permission)} instead of an object of a permission.`,
    `  Fix the permissions of ${source}, or point the caller at permissions that hold an object with a kind, a resource and an effect.`,
  ].join("\n")
}

/** The refusal of a permission whose kind the vocabulary does not know. */
function permissionKindRefusal(source: string, index: number, kind: unknown): string {
  return [
    `ERROR: the permission ${index + 1} of ${source} holds the kind ${JSON.stringify(kind)}; the kinds are ${AGENT_PERMISSION_KINDS.join(", ")}.`,
    `  Fix the kind of the permission ${index + 1} of ${source}, or remove the permission.`,
  ].join("\n")
}

/** The refusal of a permission whose resource is not a text. */
function permissionResourceRefusal(source: string, index: number, resource: unknown): string {
  const actual =
    typeof resource === "string" ? "an empty resource" : `${describeValue(resource)} instead of the resource of the permission`
  return [
    `ERROR: the permission ${index + 1} of ${source} holds ${actual}.`,
    `  Fix the resource of the permission ${index + 1} of ${source}, or remove the permission.`,
  ].join("\n")
}

/** The refusal of a permission whose effect the vocabulary does not know. */
function permissionEffectRefusal(source: string, index: number, effect: unknown): string {
  return [
    `ERROR: the permission ${index + 1} of ${source} holds the effect ${JSON.stringify(effect)}; the effects are ${AGENT_PERMISSION_EFFECTS.join(", ")}.`,
    `  Fix the effect of the permission ${index + 1} of ${source}, or remove the permission.`,
  ].join("\n")
}
