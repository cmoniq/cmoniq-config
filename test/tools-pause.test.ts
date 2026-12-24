import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  clearCmoniqToolPause,
  isCmoniqToolEnabledForIde,
  isValidIso8601WithTimezone,
  readCmoniqToolPause,
  readCmoniqToolsRegistry,
  setCmoniqToolPause,
  upsertCmoniqToolEntry,
  writeCmoniqToolsRegistry,
  type CmoniqToolPause,
} from "../src/index.js"

/** A scratch folder per test so the machine registry is never touched. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-pause-"))
}

/** Escape regex metacharacters when checking full paths inside refusal messages. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

test("absent registry, absent tool entry, and absent paused field resolve to undefined", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    assert.equal(readCmoniqToolPause(path, "taskybara"), undefined)
    assert.equal(clearCmoniqToolPause(path, "taskybara"), false)
    assert.equal(existsSync(path), false)

    writeFileSync(
      path,
      JSON.stringify({ version: 1, tools: { other: { package: "@cmoniq/other" } } }),
      "utf8",
    )
    assert.equal(readCmoniqToolPause(path, "taskybara"), undefined)
    assert.equal(readCmoniqToolPause(path, "other"), undefined)
    assert.equal(readCmoniqToolPause(path, "toString"), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("setCmoniqToolPause and clearCmoniqToolPause preserve sibling fields, other tools, and unknown nested pause fields", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        enabled: true,
        ides: { opencode: { enabled: true } },
        tools: {
          taskybara: {
            package: "@cmoniq/cmoniq-taskybara",
            enabled: true,
            ides: { opencode: true },
            customSibling: "kept",
          },
          wotter: { package: "@cmoniq/cmoniq-wotter", custom: { keep: 1 } },
        },
      }),
      "utf8",
    )

    const pause: CmoniqToolPause = {
      reason: "working on board cutover",
      since: "2026-12-24T01:30:00Z",
      by: "simon",
      ticket: "OPS-42",
      extra: { nested: true },
    }
    setCmoniqToolPause(path, "taskybara", pause)

    const readBack = readCmoniqToolPause(path, "taskybara")
    assert.deepEqual(readBack, pause)

    // Round-trip through another tool's upsert preserves unknown fields inside paused.
    upsertCmoniqToolEntry(path, "rattorney", { package: "@cmoniq/cmoniq-rattorney" })
    const afterUpsert = readCmoniqToolsRegistry(path)
    assert.deepEqual(afterUpsert.tools["taskybara"]?.paused, pause)
    assert.equal(afterUpsert.tools["taskybara"]?.package, "@cmoniq/cmoniq-taskybara")
    assert.equal(afterUpsert.tools["taskybara"]?.["customSibling"], "kept")
    assert.deepEqual(afterUpsert.tools["wotter"], { package: "@cmoniq/cmoniq-wotter", custom: { keep: 1 } })

    assert.equal(clearCmoniqToolPause(path, "taskybara"), true)
    assert.equal(readCmoniqToolPause(path, "taskybara"), undefined)

    const afterClear = readCmoniqToolsRegistry(path)
    assert.equal(afterClear.tools["taskybara"]?.package, "@cmoniq/cmoniq-taskybara")
    assert.equal(afterClear.tools["taskybara"]?.enabled, true)
    assert.equal(afterClear.tools["taskybara"]?.["customSibling"], "kept")
    assert.equal(Object.hasOwn(afterClear.tools["taskybara"] ?? {}, "paused"), false)
    assert.deepEqual(afterClear.tools["wotter"], { package: "@cmoniq/cmoniq-wotter", custom: { keep: 1 } })

    // Second clear is an idempotent no-op.
    const snapshot = readFileSync(path, "utf8")
    assert.equal(clearCmoniqToolPause(path, "taskybara"), false)
    assert.equal(readFileSync(path, "utf8"), snapshot)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("ISO-8601 timestamp validation accepts UTC and explicit offsets and rejects timezone-less or impossible calendar dates", () => {
  const valid = [
    "2026-12-24T01:30:00Z",
    "2026-12-24T01:30:00.123Z",
    "2026-12-24T01:30:00.123456Z",
    "2026-12-24T02:30:00+01:00",
    "2026-12-24T02:30:00-05:30",
    "2026-12-24T02:30:00+0100",
    "2024-02-29T23:59:59Z",
  ]
  for (const value of valid) {
    assert.equal(isValidIso8601WithTimezone(value), true, `expected valid: ${value}`)
  }

  const invalid = [
    "",
    "   ",
    "2026-12-24",
    "2026-12-24T01:30:00",
    "2026-12-24T01:30:00.123",
    "2026-12-24 01:30:00Z",
    " 2026-12-24T01:30:00Z ",
    "2026-02-29T12:00:00Z",
    "2026-02-30T12:00:00Z",
    "2026-04-31T12:00:00Z",
    "2026-13-01T12:00:00Z",
    "2026-00-01T12:00:00Z",
    "2026-12-24T24:00:00Z",
    "2026-12-24T12:60:00Z",
    "2026-12-24T12:00:60Z",
    "2026-12-24T12:00:00+24:00",
    "2026-12-24T12:00:00+01:60",
    "not-a-timestamp",
  ]
  for (const value of invalid) {
    assert.equal(isValidIso8601WithTimezone(value), false, `expected invalid: ${value}`)
  }
})

test("malformed paused values are refused loudly on both read and write without modifying disk", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const cases: Array<{ label: string; paused: unknown; causePattern: RegExp }> = [
      { label: "null", paused: null, causePattern: /holds null instead of an object for "paused"/ },
      { label: "boolean", paused: true, causePattern: /holds a boolean instead of an object for "paused"/ },
      { label: "string", paused: "maintenance", causePattern: /holds a string instead of an object for "paused"/ },
      { label: "array", paused: ["maintenance"], causePattern: /holds an array instead of an object for "paused"/ },
      { label: "missing reason", paused: { since: "2026-12-24T01:00:00Z", by: "simon" }, causePattern: /missing required "paused\.reason"/ },
      { label: "non-string reason", paused: { reason: 42, since: "2026-12-24T01:00:00Z", by: "simon" }, causePattern: /instead of a string for "paused\.reason"/ },
      { label: "empty reason", paused: { reason: "", since: "2026-12-24T01:00:00Z", by: "simon" }, causePattern: /empty or whitespace-only string for "paused\.reason"/ },
      { label: "whitespace reason", paused: { reason: "   \t\n ", since: "2026-12-24T01:00:00Z", by: "simon" }, causePattern: /empty or whitespace-only string for "paused\.reason"/ },
      { label: "missing since", paused: { reason: "maintenance", by: "simon" }, causePattern: /missing required "paused\.since"/ },
      { label: "non-string since", paused: { reason: "maintenance", since: 1700000000, by: "simon" }, causePattern: /instead of an ISO-8601 timestamp string for "paused\.since"/ },
      { label: "empty since", paused: { reason: "maintenance", since: "   ", by: "simon" }, causePattern: /empty or whitespace-only string for "paused\.since"/ },
      { label: "timezone-less since", paused: { reason: "maintenance", since: "2026-12-24T01:00:00", by: "simon" }, causePattern: /timezone-less ISO-8601 timestamp/ },
      { label: "invalid calendar since", paused: { reason: "maintenance", since: "2026-02-30T01:00:00Z", by: "simon" }, causePattern: /invalid ISO-8601 timestamp/ },
      { label: "missing by", paused: { reason: "maintenance", since: "2026-12-24T01:00:00Z" }, causePattern: /missing required "paused\.by"/ },
      { label: "non-string by", paused: { reason: "maintenance", since: "2026-12-24T01:00:00Z", by: false }, causePattern: /instead of a string for "paused\.by"/ },
      { label: "empty by", paused: { reason: "maintenance", since: "2026-12-24T01:00:00Z", by: "  " }, causePattern: /empty or whitespace-only string for "paused\.by"/ },
    ]

    const escapedPath = escapeRegExp(path)
    const verifyRefusal = (fn: () => unknown, causePattern: RegExp, label: string): void => {
      assert.throws(
        fn,
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          assert.match(message, new RegExp(escapedPath), `${label}: must name registry path`)
          assert.match(message, /for the tool "taskybara"/, `${label}: must name tool`)
          assert.match(message, causePattern, `${label}: must name cause`)
          assert.match(message, /Fix "tools\.taskybara\.paused"/, `${label}: must name recovery action`)
          return true
        },
      )
    }

    for (const { label, paused, causePattern } of cases) {
      const content = JSON.stringify({ version: 1, tools: { taskybara: { paused } } })
      writeFileSync(path, content, "utf8")
      verifyRefusal(() => readCmoniqToolsRegistry(path), causePattern, `read (${label})`)
      verifyRefusal(() => readCmoniqToolPause(path, "taskybara"), causePattern, `readPause (${label})`)
      assert.equal(readFileSync(path, "utf8"), content, `read (${label}) must not modify disk`)

      const goodContent = JSON.stringify({ version: 1, tools: { taskybara: { enabled: true } } })
      writeFileSync(path, goodContent, "utf8")
      verifyRefusal(
        () =>
          writeCmoniqToolsRegistry(path, {
            version: 1,
            tools: { taskybara: { paused: paused as CmoniqToolPause } },
          }),
        causePattern,
        `write (${label})`,
      )
      verifyRefusal(
        () => setCmoniqToolPause(path, "taskybara", paused as CmoniqToolPause),
        causePattern,
        `setPause (${label})`,
      )
      assert.equal(readFileSync(path, "utf8"), goodContent, `write (${label}) must not modify disk`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("setCmoniqToolPause and clearCmoniqToolPause refuse unreadable existing registries without overwriting disk", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const broken = "{ broken json"
    writeFileSync(path, broken, "utf8")
    assert.throws(
      () =>
        setCmoniqToolPause(path, "taskybara", {
          reason: "maintenance",
          since: "2026-12-24T01:00:00Z",
          by: "simon",
        }),
      /is not readable JSON/,
    )
    assert.throws(() => clearCmoniqToolPause(path, "taskybara"), /is not readable JSON/)
    assert.equal(readFileSync(path, "utf8"), broken)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("paused metadata leaves enabled, ides, and CMONIQ_DISABLED evaluation completely unaffected", () => {
  const pausedRegistry = {
    version: 1,
    enabled: true,
    ides: { opencode: { enabled: true } },
    tools: {
      taskybara: {
        enabled: true,
        ides: { opencode: true },
        paused: {
          reason: "interactive release work",
          since: "2026-12-24T01:30:00Z",
          by: "simon",
        },
      },
      disabledAndPaused: {
        enabled: false,
        paused: {
          reason: "maintenance",
          since: "2026-12-24T01:30:00Z",
          by: "simon",
        },
      },
      ideDisabledAndPaused: {
        enabled: true,
        ides: { opencode: false },
        paused: {
          reason: "maintenance",
          since: "2026-12-24T01:30:00Z",
          by: "simon",
        },
      },
    },
  }

  assert.equal(isCmoniqToolEnabledForIde(pausedRegistry, { ide: "opencode", tool: "taskybara", env: {} }), true)
  assert.equal(isCmoniqToolEnabledForIde(pausedRegistry, { tool: "taskybara", env: {} }), true)
  assert.equal(
    isCmoniqToolEnabledForIde(pausedRegistry, { ide: "opencode", tool: "taskybara", env: { CMONIQ_DISABLED: "1" } }),
    false,
  )
  assert.equal(
    isCmoniqToolEnabledForIde(pausedRegistry, { ide: "opencode", tool: "disabledAndPaused", env: {} }),
    false,
  )
  assert.equal(
    isCmoniqToolEnabledForIde(pausedRegistry, { ide: "opencode", tool: "ideDisabledAndPaused", env: {} }),
    false,
  )
  assert.equal(
    isCmoniqToolEnabledForIde(pausedRegistry, { ide: "claude-code", tool: "ideDisabledAndPaused", env: {} }),
    true,
  )
})
