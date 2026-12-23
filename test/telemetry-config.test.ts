import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  areCheckInsEnabled,
  CI_ENV,
  CMONIQ_DISABLED_ENV,
  CMONIQ_TELEMETRY_ENV,
  DEFAULT_TELEMETRY_BASE_URL,
  disableTelemetry,
  DO_NOT_TRACK_ENV,
  enableTelemetryDailyPulse,
  evaluateTelemetrySuppression,
  INSTALL_ID_UUID_V4_RE,
  isDailyPulseEnabled,
  muteTelemetryCheckIns,
  readCmoniqToolsRegistry,
  removeCmoniqToolEntry,
  resetTelemetryInstallId,
  resolveTelemetryConfig,
  upsertCmoniqToolEntry,
  writeCmoniqToolsRegistry,
  type CmoniqToolsRegistry,
} from "../src/index.js"

const UUID_A = "9f3c7e1a-4b2c-4f88-9b10-2e6d8a0f1c34"
const UUID_B = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-telemetry-cfg-"))
}

test("telemetry defaults to dailyPulse=false, checkIns=true, installId=null and survives round-trip with unknown fields", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const empty = readCmoniqToolsRegistry(path)
    assert.deepEqual(resolveTelemetryConfig(empty), {
      dailyPulse: false,
      checkIns: true,
      installId: null,
    })
    assert.equal(DEFAULT_TELEMETRY_BASE_URL, "https://cmoniq.eu")

    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        telemetry: {
          dailyPulse: true,
          checkIns: false,
          installId: UUID_A.toUpperCase(),
          customField: "preserved",
        },
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney", enabled: true },
        },
      }),
      "utf8",
    )

    const loaded = readCmoniqToolsRegistry(path)
    assert.deepEqual(loaded.telemetry, {
      dailyPulse: true,
      checkIns: false,
      installId: UUID_A,
      customField: "preserved",
    })
    assert.deepEqual(resolveTelemetryConfig(loaded), {
      dailyPulse: true,
      checkIns: false,
      installId: UUID_A,
    })

    upsertCmoniqToolEntry(path, "reqcoon", { package: "@cmoniq/cmoniq-reqcoon" })
    assert.deepEqual(readCmoniqToolsRegistry(path).telemetry, loaded.telemetry)

    assert.equal(removeCmoniqToolEntry(path, "reqcoon"), true)
    assert.deepEqual(readCmoniqToolsRegistry(path).telemetry, loaded.telemetry)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("malformed telemetry fields are refused loudly on read and write without modifying the file", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    const cases: Array<{ doc: unknown; pattern: RegExp }> = [
      { doc: { version: 1, telemetry: "on", tools: {} }, pattern: /instead of a "telemetry" object/ },
      { doc: { version: 1, telemetry: [], tools: {} }, pattern: /instead of a "telemetry" object/ },
      { doc: { version: 1, telemetry: { dailyPulse: "true" }, tools: {} }, pattern: /for "telemetry\.dailyPulse"/ },
      { doc: { version: 1, telemetry: { checkIns: 1 }, tools: {} }, pattern: /for "telemetry\.checkIns"/ },
      { doc: { version: 1, telemetry: { installId: "not-a-uuid" }, tools: {} }, pattern: /for "telemetry\.installId"/ },
      {
        doc: { version: 1, telemetry: { installId: "9f3c7e1a-4b2c-1f88-9b10-2e6d8a0f1c34" }, tools: {} },
        pattern: /for "telemetry\.installId"/,
      },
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
          telemetry: { dailyPulse: "yes" as unknown as boolean },
          tools: {},
        }),
      /for "telemetry\.dailyPulse"/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("enable, mute, reset-id, and disable manage installId and preserve existing tool entries", () => {
  const dir = scratch()
  try {
    const path = join(dir, "cmoniq-tools.json")
    upsertCmoniqToolEntry(path, "rattorney", { package: "@cmoniq/cmoniq-rattorney", enabled: true })

    // Resetting before enable is refused loudly
    assert.throws(() => resetTelemetryInstallId(path), /while dailyPulse is disabled/)

    // Enable mints a valid UUIDv4
    const enabled = enableTelemetryDailyPulse(path)
    assert.equal(enabled.dailyPulse, true)
    assert.equal(enabled.checkIns, true)
    assert.ok(enabled.installId && INSTALL_ID_UUID_V4_RE.test(enabled.installId))

    // Calling enable again keeps the existing installId
    const enabledAgain = enableTelemetryDailyPulse(path, { generateId: () => UUID_B })
    assert.equal(enabledAgain.installId, enabled.installId)

    // Mute flips checkIns=false without touching dailyPulse or installId
    const muted = muteTelemetryCheckIns(path)
    assert.equal(muted.dailyPulse, true)
    assert.equal(muted.checkIns, false)
    assert.equal(muted.installId, enabled.installId)

    // Reset replaces installId while keeping dailyPulse=true and checkIns=false
    const rotated = resetTelemetryInstallId(path, { generateId: () => UUID_B })
    assert.equal(rotated.dailyPulse, true)
    assert.equal(rotated.checkIns, false)
    assert.equal(rotated.installId, UUID_B)

    // Disable clears dailyPulse, checkIns, and installId
    const disabled = disableTelemetry(path)
    assert.deepEqual(disabled, { dailyPulse: false, checkIns: false, installId: null })

    // Tool entry remained untouched throughout
    const finalReg = readCmoniqToolsRegistry(path)
    assert.deepEqual(finalReg.tools["rattorney"], { package: "@cmoniq/cmoniq-rattorney", enabled: true })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("hard env overrides (DO_NOT_TRACK, CMONIQ_TELEMETRY, CMONIQ_DISABLED, CI) suppress both dailyPulse and checkIns", () => {
  const optedIn: CmoniqToolsRegistry = {
    version: 1,
    telemetry: { dailyPulse: true, checkIns: true, installId: UUID_A },
    tools: {},
  }
  const cleanEnv: NodeJS.ProcessEnv = {}
  assert.deepEqual(evaluateTelemetrySuppression(cleanEnv), { suppressed: false, reason: null })
  assert.equal(isDailyPulseEnabled(optedIn, cleanEnv), true)
  assert.equal(areCheckInsEnabled(optedIn, cleanEnv), true)

  const envCases: Array<{ env: NodeJS.ProcessEnv; reason: string }> = [
    { env: { [DO_NOT_TRACK_ENV]: "1" }, reason: "DO_NOT_TRACK" },
    { env: { [CMONIQ_TELEMETRY_ENV]: "0" }, reason: "CMONIQ_TELEMETRY" },
    { env: { [CMONIQ_DISABLED_ENV]: "1" }, reason: "CMONIQ_DISABLED" },
    { env: { [CI_ENV]: "true" }, reason: "CI" },
    { env: { [CI_ENV]: "1" }, reason: "CI" },
  ]
  for (const { env, reason } of envCases) {
    assert.deepEqual(evaluateTelemetrySuppression(env), { suppressed: true, reason })
    assert.equal(isDailyPulseEnabled(optedIn, env), false)
    assert.equal(areCheckInsEnabled(optedIn, env), false)
  }

  // Non-suppressing values stay inactive
  assert.equal(evaluateTelemetrySuppression({ DO_NOT_TRACK: "0", CMONIQ_TELEMETRY: "1", CI: "false" }).suppressed, false)
})
