import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  clearInstallIdIfLastToolPurged,
  cmoniqToolsPath,
  enableTelemetryDailyPulse,
  maybeDispatchToolDailyPulse,
  maybeDispatchToolUninstallPulse,
  readCmoniqToolsRegistry,
  readTelemetryDoctorStatus,
  readUsageState,
  recordToolUsageActivity,
  resolveTelemetryConfig,
  telemetryUsageStatePath,
  upsertCmoniqToolEntry,
  type TelemetryFetch,
} from "../src/index.js"

test("shared telemetry-lifecycle helpers honor default-off, opt-in daily/uninstall pulses, usage recording, and last-tool purge", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cmoniq-cfg-lifecycle-"))
  const env: NodeJS.ProcessEnv = {
    HOME: dir,
    XDG_CONFIG_HOME: join(dir, ".config"),
    XDG_STATE_HOME: join(dir, ".local", "state"),
  }
  try {
    assert.deepEqual(readTelemetryDoctorStatus(env), { dailyPulse: false, checkIns: true })

    let calls = 0
    const fetchImpl: TelemetryFetch = async () => {
      calls += 1
      return new Response(JSON.stringify({ ok: true, recorded: true }), { status: 201 })
    }
    const id = {
      tool: "reqcoon",
      version: "0.5.2",
      configFilePath: (e: NodeJS.ProcessEnv) => join(e.XDG_CONFIG_HOME!, "reqcoon", "config.json"),
    }

    // Default off -> zero network
    assert.equal((await maybeDispatchToolDailyPulse(id, { env, fetchImpl })).sent, false)
    assert.equal((await maybeDispatchToolUninstallPulse(id, { env, fetchImpl })).sent, false)
    assert.equal(calls, 0)

    // Usage recording writes local usage-state.json
    recordToolUsageActivity({ tool: "reqcoon", version: "0.5.2", env, runs: 2, errors: 1, now: "2026-12-23T12:00:00Z" })
    const usage = readUsageState(telemetryUsageStatePath(env))
    assert.equal(usage.days["2026-12-23"]?.runs, 2)
    assert.equal(usage.days["2026-12-23"]?.errors, 1)

    // Opt in -> daily pulse once/day + uninstall pulse once
    const regPath = cmoniqToolsPath(env)
    upsertCmoniqToolEntry(regPath, "reqcoon", { package: "@cmoniq/cmoniq-reqcoon", enabled: true })
    enableTelemetryDailyPulse(regPath)
    assert.deepEqual(readTelemetryDoctorStatus(env), { dailyPulse: true, checkIns: true })

    const cfgDir = join(env.XDG_CONFIG_HOME!, "reqcoon")
    mkdirSync(cfgDir, { recursive: true })
    writeFileSync(join(cfgDir, "config.json"), "{}\n")

    const daily = await maybeDispatchToolDailyPulse(id, { env, now: "2026-12-23T12:00:00Z", fetchImpl })
    assert.equal(daily.sent, true)
    assert.equal(calls, 1)
    const dup = await maybeDispatchToolDailyPulse(id, { env, now: "2026-12-23T13:00:00Z", fetchImpl })
    assert.equal(dup.sent, false)
    assert.equal(calls, 1)

    const uninst = await maybeDispatchToolUninstallPulse(id, { env, now: "2026-12-23T14:00:00Z", fetchImpl })
    assert.equal(uninst.sent, true)
    assert.equal(calls, 2)

    // Still 1 tool registered -> installId stays; once empty -> cleared
    clearInstallIdIfLastToolPurged(env)
    assert.notEqual(resolveTelemetryConfig(readCmoniqToolsRegistry(regPath)).installId, null)

    writeFileSync(regPath, JSON.stringify({ ...readCmoniqToolsRegistry(regPath), tools: {} }, null, 2))
    clearInstallIdIfLastToolPurged(env)
    assert.equal(resolveTelemetryConfig(readCmoniqToolsRegistry(regPath)).installId, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
