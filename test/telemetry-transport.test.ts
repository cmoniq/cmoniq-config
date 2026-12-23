import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  buildDailyPulsePayload,
  buildFeedbackPayload,
  buildUninstallPulsePayload,
  MAX_FEEDBACK_SUMMARY_LEN,
  maybeSendDailyPulse,
  maybeSendUninstallPulse,
  PREVIEW_PLACEHOLDER_INSTALL_ID,
  readPulseState,
  runFeedbackCliCommand,
  runTelemetryCliCommand,
  sendFeedbackPayload,
  TelemetryRedactionError,
  type CmoniqToolsRegistry,
} from "../src/index.js"

const UUID_A = "9f3c7e1a-4b2c-4f88-9b10-2e6d8a0f1c34"
const UUID_B = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
const CLEAN_ENV: NodeJS.ProcessEnv = { HOME: "/home/alice" }

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-telemetry-tx-"))
}

const sampleActivity = {
  sessions: 4,
  runs: 38,
  errors: 1,
  refusals: 2,
  doctorOk: true,
  disabledEnvSeen: false,
  topProblemEvents: [
    { event: "rattorney.commit.refused", count: 2 },
    { event: "bad event name!", count: 99 },
    { event: "rizzstructions.service.unreachable", count: 1 },
  ],
}

test("buildDailyPulsePayload and maybeSendDailyPulse enforce strict allowlists, opt-in default OFF, once/day atomic stamp, and offline silence", async () => {
  const dir = scratch()
  try {
    const pulsePath = join(dir, "pulse-state.json")
    const calls: Array<{ url: string; body: unknown }> = []
    const mockFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) })
      return new Response(JSON.stringify({ ok: true, recorded: true }), { status: 201 })
    }

    // Default OFF -> zero network calls and no state file written
    const offRes = await maybeSendDailyPulse({
      registry: { version: 1, tools: {} },
      tools: { rattorney: "0.6.1" },
      ides: ["claude-code"],
      activity24h: sampleActivity,
      now: "2026-12-23T12:00:00.000Z",
      env: CLEAN_ENV,
      pulseStatePath: pulsePath,
      fetchImpl: mockFetch,
    })
    assert.equal(offRes.sent, false)
    assert.equal(offRes.reason, "disabled")
    assert.equal(calls.length, 0)

    // Suppressed via DO_NOT_TRACK=1 -> zero network calls
    const optedIn: CmoniqToolsRegistry = {
      version: 1,
      telemetry: { dailyPulse: true, checkIns: true, installId: UUID_A },
      tools: {},
    }
    const dntRes = await maybeSendDailyPulse({
      registry: optedIn,
      tools: { rattorney: "0.6.1" },
      ides: ["claude-code"],
      activity24h: sampleActivity,
      now: "2026-12-23T12:00:00.000Z",
      env: { ...CLEAN_ENV, DO_NOT_TRACK: "1" },
      pulseStatePath: pulsePath,
      fetchImpl: mockFetch,
    })
    assert.equal(dntRes.reason, "suppressed")
    assert.equal(calls.length, 0)

    // Opted in -> sends once per UTC day and drops non-allowlisted event names / tool versions
    const first = await maybeSendDailyPulse({
      registry: optedIn,
      tools: { rattorney: "0.6.1", "INVALID TOOL": "not-semver" },
      ides: ["claude-code", "unknown-ide", "claude-code"],
      activity24h: sampleActivity,
      now: "2026-12-23T12:00:00.000Z",
      env: CLEAN_ENV,
      pulseStatePath: pulsePath,
      fetchImpl: mockFetch,
    })
    assert.equal(first.sent, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.url, "https://cmoniq.eu/api/pulse")
    const body = calls[0]?.body as ReturnType<typeof buildDailyPulsePayload>
    assert.deepEqual(body.tools, { rattorney: "0.6.1" })
    assert.deepEqual(body.ides, ["claude-code", "other"])
    assert.deepEqual(body.activity24h.topProblemEvents, [
      { event: "rattorney.commit.refused", count: 2 },
      { event: "rizzstructions.service.unreachable", count: 1 },
    ])
    assert.equal(readPulseState(pulsePath).lastSentDate, "2026-12-23")

    // Second call same UTC day -> skipped
    const second = await maybeSendDailyPulse({
      registry: optedIn,
      tools: { rattorney: "0.6.1" },
      ides: ["claude-code"],
      activity24h: sampleActivity,
      now: "2026-12-23T23:59:00.000Z",
      env: CLEAN_ENV,
      pulseStatePath: pulsePath,
      fetchImpl: mockFetch,
    })
    assert.equal(second.sent, false)
    assert.equal(second.reason, "already_sent_today")
    assert.equal(calls.length, 1)

    // Next day with offline network error -> stamps date and stays silent (no throw)
    const offline = await maybeSendDailyPulse({
      registry: optedIn,
      tools: { rattorney: "0.6.1" },
      ides: ["claude-code"],
      activity24h: sampleActivity,
      now: "2026-12-24T08:00:00.000Z",
      env: CLEAN_ENV,
      pulseStatePath: pulsePath,
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED")
      },
    })
    assert.equal(offline.sent, false)
    assert.equal(offline.reason, "network_error")
    assert.equal(readPulseState(pulsePath).lastSentDate, "2026-12-24")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("maybeSendUninstallPulse fires only when opted in and produces valid allowlist JSON", async () => {
  const payload = buildUninstallPulsePayload({
    day: "2026-12-23",
    installId: UUID_A,
    tool: "rattorney",
    version: "0.6.1",
    daysInstalled: 12,
  })
  assert.deepEqual(payload, {
    schema: 1,
    event: "uninstall",
    day: "2026-12-23",
    installId: UUID_A,
    tool: "rattorney",
    version: "0.6.1",
    daysInstalled: 12,
  })

  let hits = 0
  const off = await maybeSendUninstallPulse({
    registry: { version: 1, tools: {} },
    tool: "rattorney",
    version: "0.6.1",
    daysInstalled: 5,
    env: CLEAN_ENV,
    fetchImpl: async () => {
      hits += 1
      return new Response("{}", { status: 201 })
    },
  })
  assert.equal(off.reason, "disabled")
  assert.equal(hits, 0)

  const on = await maybeSendUninstallPulse({
    registry: { version: 1, telemetry: { dailyPulse: true, installId: UUID_A }, tools: {} },
    tool: "rattorney",
    version: "0.6.1",
    daysInstalled: 5,
    now: "2026-12-23T12:00:00.000Z",
    env: CLEAN_ENV,
    fetchImpl: async () => {
      hits += 1
      return new Response("{}", { status: 201 })
    },
  })
  assert.equal(on.sent, true)
  assert.equal(hits, 1)
})

test("buildFeedbackPayload enforces human-only ratings, fail-closed redaction, path scrubbing, and 280-char cap", async () => {
  const fakeRedact = (text: string): string => text.replace(/sk-[a-zA-Z0-9]+/g, "[REDACTED]")

  // agent_assisted refuses rating
  assert.throws(
    () =>
      buildFeedbackPayload({
        origin: "agent_assisted",
        tool: "rattorney",
        category: "false_refusal",
        rating: 4,
        summary: "Test",
        redact: fakeRedact,
        env: CLEAN_ENV,
      }),
    /human-only/,
  )

  // Fail-closed when redactor throws
  assert.throws(
    () =>
      buildFeedbackPayload({
        origin: "human",
        tool: "rattorney",
        category: "cli_error",
        summary: "boom",
        redact: () => {
          throw new Error("broken rules")
        },
        env: CLEAN_ENV,
      }),
    TelemetryRedactionError,
  )

  // Scrubs secrets AND local home paths and caps at 280 chars
  const built = buildFeedbackPayload({
    origin: "agent_assisted",
    tool: "rattorney",
    version: "0.6.1",
    ide: "claude-code",
    os: "linux",
    category: "false_refusal",
    eventCode: "rattorney.commit.refused",
    summary: `Failed in /home/alice/secret-repo with key sk-abc123456789 ${"x".repeat(320)}`,
    redact: fakeRedact,
    env: CLEAN_ENV,
  })
  assert.equal(built.redacted, true)
  assert.equal(built.truncated, true)
  assert.equal(built.payload.rating, null)
  assert.ok(built.payload.summary.length <= MAX_FEEDBACK_SUMMARY_LEN)
  assert.doesNotMatch(built.payload.summary, /alice|sk-abc/)
  assert.match(built.payload.summary, /\[PATH\]/)
  assert.match(built.payload.summary, /\[REDACTED\]/)

  // sendFeedbackPayload fails loudly on HTTP 400 and succeeds on HTTP 201
  await assert.rejects(
    () =>
      sendFeedbackPayload(built.payload, {
        fetchImpl: async () => new Response(JSON.stringify({ error: "bad payload" }), { status: 400 }),
      }),
    /HTTP 400: bad payload/,
  )
  const ok = await sendFeedbackPayload(built.payload, {
    fetchImpl: async () => new Response(JSON.stringify({ ok: true, recorded: true }), { status: 201 }),
  })
  assert.deepEqual(ok, { ok: true, status: 201, recorded: true })
})

test("shared telemetry and feedback CLI runners handle all subcommands, dry-run default, and loud refusals", async () => {
  const dir = scratch()
  try {
    const env = { HOME: dir, XDG_CONFIG_HOME: join(dir, "cfg"), XDG_STATE_HOME: join(dir, "state") }
    const ctx = {
      tool: "rattorney",
      version: "0.6.1",
      env,
      now: "2026-12-23T12:00:00.000Z",
      generateId: () => UUID_A,
    }

    const previewBefore = runTelemetryCliCommand(["preview"], ctx)
    assert.equal((previewBefore.data as { installId: string }).installId, PREVIEW_PLACEHOLDER_INSTALL_ID)

    const enabled = runTelemetryCliCommand(["enable", "--json"], ctx)
    assert.equal(JSON.parse(enabled.text).installId, UUID_A)

    const status = runTelemetryCliCommand(["status", "--json"], ctx)
    assert.equal(JSON.parse(status.text).dailyPulse, true)

    const rotated = runTelemetryCliCommand(["reset-id", "--json"], { ...ctx, generateId: () => UUID_B })
    assert.equal(JSON.parse(rotated.text).installId, UUID_B)

    const muted = runTelemetryCliCommand(["mute", "--json"], ctx)
    assert.equal(JSON.parse(muted.text).checkIns, false)

    const disabled = runTelemetryCliCommand(["disable", "--json"], ctx)
    assert.equal(JSON.parse(disabled.text).installId, null)

    assert.throws(() => runTelemetryCliCommand(["bogus"], ctx), /unknown telemetry subcommand/)
    assert.throws(() => runTelemetryCliCommand(["status", "--nope"], ctx), /unknown argument/)

    // Feedback CLI defaults to dry-run (never sends without --send)
    let posted = 0
    const fbCtx = {
      tool: "rattorney",
      version: "0.6.1",
      redact: (t: string) => t,
      env,
      fetchImpl: async () => {
        posted += 1
        return new Response(JSON.stringify({ ok: true, recorded: true }), { status: 201 })
      },
    }
    const dry = await runFeedbackCliCommand(["--rating", "5", "--category", "praise", "--summary", "Clean gates"], fbCtx)
    assert.equal((dry.data as { dryRun: boolean }).dryRun, true)
    assert.equal(posted, 0)

    const sent = await runFeedbackCliCommand(
      ["--rating", "5", "--category", "praise", "--summary", "Clean gates", "--send", "--json"],
      fbCtx,
    )
    assert.equal(JSON.parse(sent.text).sent, true)
    assert.equal(posted, 1)

    await assert.rejects(
      () => runFeedbackCliCommand(["--origin", "agent_assisted", "--rating", "5", "--summary", "Nope"], fbCtx),
      /human-only/,
    )
    await assert.rejects(() => runFeedbackCliCommand(["--dry-run", "--send", "--summary", "x"], fbCtx), /cannot combine/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
