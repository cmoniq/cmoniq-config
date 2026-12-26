import assert from "node:assert/strict"
import { test } from "node:test"
import { readAgentPermissions, type AgentPermissions } from "../src/index.js"

/** The place the permissions of the tests were looked up: a refusal has to name it. */
const source = 'the tool "rattorney" of /home/alice/.config/cmoniq/cmoniq-tools.json'

test("a value that holds no permissions is no permissions at all", () => {
  assert.deepEqual(readAgentPermissions(undefined, source), [])
})

test("the permissions of a value are read as the neutral vocabulary", () => {
  const permissions: AgentPermissions = readAgentPermissions(
    [
      { kind: "command", resource: "rattorney", effect: "allow" },
      { kind: "mcp", resource: "rattorney/*", effect: "ask" },
      { kind: "readPath", resource: "~/.local/state/rattorney", effect: "deny" },
      { kind: "subagent", resource: "*", effect: "deny" },
      { kind: "subagent", resource: "image-generator", effect: "allow" },
    ],
    source,
  )
  assert.deepEqual(permissions, [
    { kind: "command", resource: "rattorney", effect: "allow" },
    { kind: "mcp", resource: "rattorney/*", effect: "ask" },
    { kind: "readPath", resource: "~/.local/state/rattorney", effect: "deny" },
    { kind: "subagent", resource: "*", effect: "deny" },
    { kind: "subagent", resource: "image-generator", effect: "allow" },
  ])
})

test("a value that is not a list of permissions is refused", () => {
  assert.throws(() => readAgentPermissions({ kind: "command" }, source), (error: Error) => {
    assert.match(
      error.message,
      /ERROR: the permissions of the tool "rattorney" of .* are an object instead of a list of permissions\./,
    )
    assert.match(error.message, /point the caller at a value that holds a list of permissions/)
    return true
  })
})

test("a permission that is not an object is refused", () => {
  assert.throws(() => readAgentPermissions(["rattorney"], source), (error: Error) => {
    assert.match(error.message, /ERROR: the permission 1 of the tool "rattorney" of .* is a string/)
    assert.match(error.message, /instead of an object of a permission\./)
    return true
  })
})

test("a kind the vocabulary does not know is refused", () => {
  assert.throws(
    () => readAgentPermissions([{ kind: "tools", resource: "rattorney", effect: "allow" }], source),
    (error: Error) => {
      assert.match(error.message, /ERROR: the permission 1 of the tool "rattorney" of .* holds the kind "tools"/)
      assert.match(error.message, /the kinds are command, mcp, readPath, subagent\./)
      return true
    },
  )
})

test("a resource that is not a text is refused", () => {
  assert.throws(
    () => readAgentPermissions([{ kind: "command", resource: 42, effect: "allow" }], source),
    (error: Error) => {
      assert.match(error.message, /ERROR: the permission 1 of the tool "rattorney" of .* holds a number/)
      assert.match(error.message, /instead of the resource of the permission\./)
      return true
    },
  )
})

test("an empty resource is refused", () => {
  assert.throws(
    () => readAgentPermissions([{ kind: "command", resource: "", effect: "allow" }], source),
    (error: Error) => {
      assert.match(error.message, /ERROR: the permission 1 of the tool "rattorney" of .* holds an empty resource\./)
      return true
    },
  )
})

test("an effect the vocabulary does not know is refused", () => {
  assert.throws(
    () => readAgentPermissions([{ kind: "command", resource: "rattorney", effect: "maybe" }], source),
    (error: Error) => {
      assert.match(error.message, /ERROR: the permission 1 of the tool "rattorney" of .* holds the effect "maybe"/)
      assert.match(error.message, /the effects are allow, ask, deny\./)
      return true
    },
  )
})
