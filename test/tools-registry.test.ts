import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  clearCmoniqToolPause,
  cmoniqToolsPath,
  enableTelemetryDailyPulse,
  readCmoniqToolEntry,
  readCmoniqToolsRegistry,
  removeCmoniqToolEntry,
  setCmoniqToolPause,
  upsertCmoniqToolEntry,
  writeCmoniqToolsRegistry,
} from "../src/index.js"

/** A folder of its own for a test: the registry of the machine is never touched. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-registry-"))
}

test("the path of the registry follows CMONIQ_TOOLS_FILE and XDG_CONFIG_HOME", () => {
  assert.equal(cmoniqToolsPath({ CMONIQ_TOOLS_FILE: "/tmp/tools.json" }), "/tmp/tools.json")
  assert.equal(cmoniqToolsPath({ XDG_CONFIG_HOME: "/tmp/xdg" }), "/tmp/xdg/cmoniq/cmoniq-tools.json")
})

test("a registry that is not there is an empty registry", () => {
  const dir = scratch()
  try {
    const registry = readCmoniqToolsRegistry(join(dir, "cmoniq-tools.json"))
    assert.deepEqual(registry, { version: 1, tools: {} })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the registry is read with its version and the entry of every tool", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        tools: {
          rizzstructions: {
            package: "@cmoniq/cmoniq-rizzstructions",
            enabled: true,
            playbook: "/home/alice/playbook",
            ideHooks: [{ id: "rizzstructions", entry: "/opt/rizzstructions.js", create: "createTool" }],
            governedBy: "self",
            rizzdeck: "/opt/rizzdeck",
            configFiles: ["/opt/config.json"],
            nativeSkills: ["/opt/skills/a"],
            rizzplay: "/opt/rizzplays/a.json",
          },
          other: { package: "@cmoniq/other" },
        },
      }),
      "utf8",
    )
    const registry = readCmoniqToolsRegistry(path)
    assert.equal(registry.version, 2)
    assert.equal(registry.tools["rizzstructions"]?.package, "@cmoniq/cmoniq-rizzstructions")
    assert.equal(registry.tools["rizzstructions"]?.governedBy, "self")
    assert.deepEqual(registry.tools["rizzstructions"]?.configFiles, ["/opt/config.json"])
    assert.deepEqual(registry.tools["rizzstructions"]?.ideHooks, [
      { id: "rizzstructions", entry: "/opt/rizzstructions.js", create: "createTool" },
    ])
    assert.equal(registry.tools["other"]?.package, "@cmoniq/other")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a registry that is not readable JSON is a refusal and not an empty registry", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(path, "{ not json", "utf8")
    assert.throws(() => readCmoniqToolsRegistry(path), /is not readable JSON/)

    writeFileSync(path, JSON.stringify({ version: 1 }), "utf8")
    assert.throws(() => readCmoniqToolsRegistry(path), /holds no tools map/)

    writeFileSync(path, JSON.stringify({ version: 1, tools: ["a"] }), "utf8")
    assert.throws(() => readCmoniqToolsRegistry(path), /holds an array instead of a tools map/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a registry that holds no numeric version is a refusal and the registry is left as it is", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const content = JSON.stringify({ tools: { good: { package: "@cmoniq/good" } } })
    writeFileSync(path, content, "utf8")
    assert.throws(() => readCmoniqToolsRegistry(path), /holds no version/)
    assert.throws(() => upsertCmoniqToolEntry(path, "new", { package: "@cmoniq/new" }), /holds no version/)
    assert.equal(readFileSync(path, "utf8"), content)

    writeFileSync(path, JSON.stringify({ version: "1", tools: {} }), "utf8")
    assert.throws(() => readCmoniqToolsRegistry(path), /holds a string instead of a numeric version/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the write refuses a registry that the read would refuse, and leaves the file as it is", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const content = JSON.stringify({ version: 1, tools: { a: { package: "@cmoniq/a" } } })
    writeFileSync(path, content, "utf8")

    assert.throws(
      () => writeCmoniqToolsRegistry(path, { version: "1" as unknown as number, tools: {} }),
      /holds a string instead of a numeric version/,
    )
    assert.throws(
      () =>
        writeCmoniqToolsRegistry(path, {
          version: 1,
          tools: undefined as unknown as Record<string, never>,
        }),
      /holds no tools map/,
    )
    assert.equal(readFileSync(path, "utf8"), content)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the refusal of a malformed registry names the file, the cause and the way out", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(path, JSON.stringify({ version: "1", tools: {} }), "utf8")
    assert.throws(
      () => readCmoniqToolsRegistry(path),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        // The verdict, the file, the cause and the way out.
        assert.match(message, /^ERROR: the tools registry /)
        assert.match(message, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        assert.match(message, /holds a string instead of a numeric version/)
        assert.match(message, /Fix the content of /)
        return true
      },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a tool entry that is not an object is a refusal and the registry is left as it is", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const content = JSON.stringify({
      version: 1,
      tools: { good: { package: "@cmoniq/good" }, broken: "not-an-object" },
    })
    writeFileSync(path, content, "utf8")
    assert.throws(
      () => readCmoniqToolsRegistry(path),
      /holds a string instead of an object for the tool "broken"/,
    )
    assert.throws(
      () => upsertCmoniqToolEntry(path, "new", { package: "@cmoniq/new" }),
      /holds a string instead of an object for the tool "broken"/,
    )
    assert.equal(readFileSync(path, "utf8"), content)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a tool named __proto__ stays a tool of the registry", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(path, '{"version":1,"tools":{"__proto__":{"package":"@cmoniq/a"}}}', "utf8")
    const registry = readCmoniqToolsRegistry(path)
    assert.equal(Object.hasOwn(registry.tools, "__proto__"), true)
    assert.equal(registry.tools["__proto__"]?.package, "@cmoniq/a")

    upsertCmoniqToolEntry(path, "b", { package: "@cmoniq/b" })
    const written = JSON.parse(readFileSync(path, "utf8")) as { tools: Record<string, { package: string }> }
    assert.equal(written.tools["__proto__"]?.package, "@cmoniq/a")
    assert.equal(written.tools["b"]?.package, "@cmoniq/b")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a tool that registers itself touches only its own entry", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        tools: { other: { package: "@cmoniq/other", custom: "kept" } },
      }),
      "utf8",
    )
    upsertCmoniqToolEntry(path, "rizzstructions", {
      package: "@cmoniq/cmoniq-rizzstructions",
      enabled: true,
      playbook: "/home/alice/playbook",
    })
    const registry = readCmoniqToolsRegistry(path)
    assert.equal(registry.tools["rizzstructions"]?.package, "@cmoniq/cmoniq-rizzstructions")
    assert.deepEqual(registry.tools["other"], { package: "@cmoniq/other", custom: "kept" })

    assert.equal(removeCmoniqToolEntry(path, "rizzstructions"), true)
    assert.equal(removeCmoniqToolEntry(path, "rizzstructions"), false)
    const after = readCmoniqToolsRegistry(path)
    assert.equal(after.tools["rizzstructions"], undefined)
    assert.deepEqual(after.tools["other"], { package: "@cmoniq/other", custom: "kept" })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the registry is written as a JSON file a person can read", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeCmoniqToolsRegistry(path, { version: 1, tools: { a: { package: "@cmoniq/a" } } })
    assert.equal(readFileSync(path, "utf8"), '{\n  "version": 1,\n  "tools": {\n    "a": {\n      "package": "@cmoniq/a"\n    }\n  }\n}\n')
    assert.equal(readCmoniqToolEntry(path, "a")?.package, "@cmoniq/a")
    assert.equal(readCmoniqToolEntry(path, "b"), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the registry answers for a present entry, an absent entry and a missing registry", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    // A missing registry holds no entry of any Cmoniq tool.
    assert.equal(readCmoniqToolEntry(path, "rattorney"), undefined)
    assert.deepEqual(readCmoniqToolsRegistry(path), { version: 1, tools: {} })

    writeFileSync(
      path,
      JSON.stringify({ version: 1, tools: { rattorney: { package: "@cmoniq/cmoniq-rattorney" } } }),
      "utf8",
    )
    // An existing registry holds the entry of the named Cmoniq tool, and no entry of the others.
    assert.equal(readCmoniqToolEntry(path, "rattorney")?.package, "@cmoniq/cmoniq-rattorney")
    assert.equal(readCmoniqToolEntry(path, "rizzstructions"), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("an unknown field of a tool entry survives the round trip at every depth", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        tools: { other: { package: "@cmoniq/other", custom: { nested: { kept: true } } } },
      }),
      "utf8",
    )
    upsertCmoniqToolEntry(path, "rizzstructions", { package: "@cmoniq/cmoniq-rizzstructions" })
    const written = JSON.parse(readFileSync(path, "utf8")) as {
      tools: Record<string, { package?: string; custom?: { nested?: { kept?: boolean } } }>
    }
    assert.equal(written.tools["rizzstructions"]?.package, "@cmoniq/cmoniq-rizzstructions")
    assert.deepEqual(written.tools["other"]?.custom, { nested: { kept: true } })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the permissions of a tool survive the round trip", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const permissions = [
      { kind: "command" as const, resource: "rattorney", effect: "allow" as const },
      { kind: "mcp" as const, resource: "rattorney/*", effect: "ask" as const },
    ]
    upsertCmoniqToolEntry(path, "rattorney", {
      package: "@cmoniq/cmoniq-rattorney",
      agentPermissions: permissions,
    })
    const registry = readCmoniqToolsRegistry(path)
    assert.deepEqual(registry.tools["rattorney"]?.agentPermissions, permissions)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("permissions that are not the vocabulary are a refusal and the registry is left as it is", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const content = JSON.stringify({
      version: 1,
      tools: { broken: { package: "@cmoniq/broken", agentPermissions: [{ kind: "tools" }] } },
    })
    writeFileSync(path, content, "utf8")
    assert.throws(
      () => readCmoniqToolsRegistry(path),
      /holds the kind "tools"; the kinds are command, mcp, readPath, subagent\./,
    )
    assert.throws(
      () => upsertCmoniqToolEntry(path, "new", { package: "@cmoniq/new" }),
      /holds the kind "tools"; the kinds are command, mcp, readPath, subagent\./,
    )
    assert.equal(readFileSync(path, "utf8"), content)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a valid paused field survives registry read and write round-trips", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const paused = {
      reason: "manual deployment window",
      since: "2026-12-24T01:30:00+01:00",
      by: "simon",
      note: "keep-nested",
    }
    upsertCmoniqToolEntry(path, "taskybara", {
      package: "@cmoniq/cmoniq-taskybara",
      paused,
    })
    const registry = readCmoniqToolsRegistry(path)
    assert.deepEqual(registry.tools["taskybara"]?.paused, paused)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unknown top-level registry fields survive read, write, upsert, pause, telemetry, and remove round trips", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const schemaMeta = { cmoniqConfigVersion: "0.9.0", rootFields: ["version", "schemaMeta", "tools"] }
    const futureFlags = ["alpha", "beta"]
    writeFileSync(path, JSON.stringify({ version: 1, schemaMeta, futureFlags, policyFile: null, tools: { existing: { package: "@cmoniq/existing" } } }), "utf8")
    const initial = readCmoniqToolsRegistry(path)
    assert.deepEqual(initial["schemaMeta"], schemaMeta)
    assert.deepEqual(initial["futureFlags"], futureFlags)
    assert.equal(initial["policyFile"], null)
    upsertCmoniqToolEntry(path, "rattorney", { package: "@cmoniq/cmoniq-rattorney" })
    setCmoniqToolPause(path, "rattorney", { reason: "test pause", since: "2026-12-27T17:00:00Z", by: "simon" })
    clearCmoniqToolPause(path, "rattorney")
    enableTelemetryDailyPulse(path, { generateId: () => "11111111-1111-4111-8111-111111111111" })
    removeCmoniqToolEntry(path, "rattorney")
    const onDisk = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
    assert.deepEqual(onDisk["schemaMeta"], schemaMeta)
    assert.deepEqual(onDisk["futureFlags"], futureFlags)
    assert.equal(onDisk["policyFile"], null)
    assert.deepEqual((onDisk["tools"] as Record<string, unknown>)["existing"], { package: "@cmoniq/existing" })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a top-level __proto__ key is omitted while keeping unknown top-level keys and a tool named __proto__", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(path, '{"version":1,"__proto__":{"polluted":true},"schemaMeta":{"rev":2},"tools":{"__proto__":{"package":"@cmoniq/a"}}}', "utf8")
    const registry = readCmoniqToolsRegistry(path)
    assert.equal(Object.hasOwn(registry, "__proto__"), false)
    assert.deepEqual(registry["schemaMeta"], { rev: 2 })
    assert.equal(Object.hasOwn(registry.tools, "__proto__"), true)
    upsertCmoniqToolEntry(path, "b", { package: "@cmoniq/b" })
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
    assert.equal(Object.hasOwn(parsed, "__proto__"), false)
    assert.deepEqual(parsed["schemaMeta"], { rev: 2 })
    assert.equal(Object.hasOwn(parsed["tools"] as Record<string, unknown>, "__proto__"), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
