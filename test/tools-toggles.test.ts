import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  CMONIQ_DISABLED_ENV,
  isCmoniqToolEnabledForIde,
  readCmoniqToolsRegistry,
  removeCmoniqToolEntry,
  upsertCmoniqToolEntry,
  writeCmoniqToolsRegistry,
  type CmoniqToolsRegistry,
} from "../src/index.js"

/** A scratch folder per test so the machine registry is never touched. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-toggles-"))
}

test("top-level enabled, ides, and per-tool ides survive read, write, upsert, and remove", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        enabled: false,
        ides: {
          opencode: { enabled: false, customNote: "kept" },
          "claude-code": { enabled: true },
        },
        tools: {
          rizzstructions: {
            package: "@cmoniq/cmoniq-rizzstructions",
            enabled: true,
            ides: { opencode: false, "claude-code": true },
          },
        },
      }),
      "utf8",
    )

    const initial = readCmoniqToolsRegistry(path)
    assert.equal(initial.enabled, false)
    assert.deepEqual(initial.ides, {
      opencode: { enabled: false, customNote: "kept" },
      "claude-code": { enabled: true },
    })
    assert.deepEqual(initial.tools["rizzstructions"]?.ides, { opencode: false, "claude-code": true })

    upsertCmoniqToolEntry(path, "squirrelevant", { package: "@cmoniq/cmoniq-squirrelevant", enabled: true })
    const afterUpsert = readCmoniqToolsRegistry(path)
    assert.equal(afterUpsert.enabled, false)
    assert.deepEqual(afterUpsert.ides, {
      opencode: { enabled: false, customNote: "kept" },
      "claude-code": { enabled: true },
    })
    assert.deepEqual(afterUpsert.tools["rizzstructions"]?.ides, { opencode: false, "claude-code": true })

    assert.equal(removeCmoniqToolEntry(path, "squirrelevant"), true)
    const afterRemove = readCmoniqToolsRegistry(path)
    assert.equal(afterRemove.enabled, false)
    assert.deepEqual(afterRemove.ides, {
      opencode: { enabled: false, customNote: "kept" },
      "claude-code": { enabled: true },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("malformed enabled, ides, and per-tool toggle fields are refused loudly", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const cases: Array<{ doc: unknown; pattern: RegExp }> = [
      { doc: { version: 1, enabled: "false", tools: {} }, pattern: /instead of a boolean for "enabled"/ },
      { doc: { version: 1, ides: [], tools: {} }, pattern: /instead of an "ides" map/ },
      { doc: { version: 1, ides: { opencode: "off" }, tools: {} }, pattern: /instead of an object for the IDE "opencode"/ },
      { doc: { version: 1, ides: { opencode: { enabled: 0 } }, tools: {} }, pattern: /instead of a boolean for "enabled" of the IDE "opencode"/ },
      { doc: { version: 1, tools: { a: { enabled: "no" } } }, pattern: /instead of a boolean for "enabled" of the tool "a"/ },
      { doc: { version: 1, tools: { a: { ides: ["opencode"] } } }, pattern: /instead of an "ides" map for the tool "a"/ },
      { doc: { version: 1, tools: { a: { ides: { opencode: "false" } } } }, pattern: /instead of a boolean for IDE "opencode" of the tool "a"/ },
    ]
    for (const { doc, pattern } of cases) {
      const content = JSON.stringify(doc)
      writeFileSync(path, content, "utf8")
      assert.throws(() => readCmoniqToolsRegistry(path), pattern)
      assert.equal(readFileSync(path, "utf8"), content)
    }

    assert.throws(
      () =>
        writeCmoniqToolsRegistry(path, {
          version: 1,
          enabled: "yes" as unknown as boolean,
          tools: {},
        }),
      /instead of a boolean for "enabled"/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("isCmoniqToolEnabledForIde honors CMONIQ_DISABLED=1, global, per-IDE, per-tool, and per-tool-per-IDE toggles", () => {
  const cleanEnv: NodeJS.ProcessEnv = {}
  const empty: CmoniqToolsRegistry = { version: 1, tools: {} }

  assert.equal(CMONIQ_DISABLED_ENV, "CMONIQ_DISABLED")
  assert.equal(isCmoniqToolEnabledForIde(empty, { env: cleanEnv }), true)
  assert.equal(isCmoniqToolEnabledForIde(empty, { ide: "opencode", tool: "lifecycle-events-logging", env: cleanEnv }), true)

  const allTrue: CmoniqToolsRegistry = {
    version: 1,
    enabled: true,
    ides: { opencode: { enabled: true } },
    tools: { rizzstructions: { enabled: true, ides: { opencode: true } } },
  }
  assert.equal(isCmoniqToolEnabledForIde(allTrue, { ide: "opencode", tool: "rizzstructions", env: { CMONIQ_DISABLED: "1" } }), false)
  assert.equal(isCmoniqToolEnabledForIde(allTrue, { ide: "opencode", tool: "rizzstructions", env: { CMONIQ_DISABLED: " 1 " } }), false)
  assert.equal(isCmoniqToolEnabledForIde(allTrue, { ide: "opencode", tool: "rizzstructions", env: { CMONIQ_DISABLED: "0" } }), true)
  assert.equal(isCmoniqToolEnabledForIde(allTrue, { ide: "opencode", tool: "rizzstructions", env: { CMONIQ_DISABLED: "false" } }), true)
  assert.equal(isCmoniqToolEnabledForIde(allTrue, { ide: "opencode", tool: "rizzstructions", env: { CMONIQ_DISABLED: "" } }), true)

  const globalOff: CmoniqToolsRegistry = {
    version: 1,
    enabled: false,
    ides: { opencode: { enabled: true } },
    tools: {
      rizzstructions: { enabled: true, ides: { opencode: true } },
      squirrelevant: { enabled: true },
    },
  }
  assert.equal(isCmoniqToolEnabledForIde(globalOff, { env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(globalOff, { ide: "opencode", tool: "rizzstructions", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(globalOff, { ide: "opencode", tool: "lifecycle-events-logging", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(globalOff, { tool: "squirrelevant", env: cleanEnv }), false)

  const ideOff: CmoniqToolsRegistry = {
    version: 1,
    ides: { opencode: { enabled: false }, "claude-code": { enabled: true } },
    tools: { rizzstructions: { enabled: true, ides: { opencode: true } } },
  }
  assert.equal(isCmoniqToolEnabledForIde(ideOff, { ide: "opencode", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(ideOff, { ide: "opencode", tool: "rizzstructions", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(ideOff, { ide: "opencode", tool: "lifecycle-events-logging", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(ideOff, { ide: "claude-code", tool: "rizzstructions", env: cleanEnv }), true)
  assert.equal(isCmoniqToolEnabledForIde(ideOff, { tool: "rizzstructions", env: cleanEnv }), true)

  const toolOff: CmoniqToolsRegistry = {
    version: 1,
    tools: {
      rizzstructions: { enabled: false, ides: { opencode: true } },
      squirrelevant: { enabled: false },
    },
  }
  assert.equal(isCmoniqToolEnabledForIde(toolOff, { ide: "opencode", tool: "rizzstructions", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(toolOff, { ide: "claude-code", tool: "rizzstructions", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(toolOff, { tool: "squirrelevant", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(toolOff, { ide: "opencode", tool: "rattorney", env: cleanEnv }), true)

  const toolPerIdeOff: CmoniqToolsRegistry = {
    version: 1,
    tools: {
      rizzstructions: { enabled: true, ides: { opencode: false, "claude-code": true } },
      "lifecycle-events-logging": { ides: { antigravity: false } },
    },
  }
  assert.equal(isCmoniqToolEnabledForIde(toolPerIdeOff, { ide: "opencode", tool: "rizzstructions", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(toolPerIdeOff, { ide: "claude-code", tool: "rizzstructions", env: cleanEnv }), true)
  assert.equal(isCmoniqToolEnabledForIde(toolPerIdeOff, { ide: "antigravity", tool: "rizzstructions", env: cleanEnv }), true)
  assert.equal(isCmoniqToolEnabledForIde(toolPerIdeOff, { ide: "antigravity", tool: "lifecycle-events-logging", env: cleanEnv }), false)
  assert.equal(isCmoniqToolEnabledForIde(toolPerIdeOff, { ide: "opencode", tool: "lifecycle-events-logging", env: cleanEnv }), true)

  assert.equal(isCmoniqToolEnabledForIde(toolPerIdeOff, { ide: "toString", tool: "toString", env: cleanEnv }), true)
})
