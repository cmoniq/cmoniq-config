import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  closurePreIdleProbability,
  createInitialUsageState,
  markCheckInEngaged,
  readCmoniqToolsRegistry,
  readUsageState,
  reconcileUnengagedCheckIn,
  recordClosureAndEvaluateCheckIn,
  recordCommandEnd,
  recordCommandStart,
  recordSessionEnd,
  recordUsageActivity,
  recordUserPromptReturn,
  summarizeUsageWindow,
  telemetryUsageStatePath,
  writeUsageState,
  type CmoniqToolsRegistry,
  type TelemetryUsageState,
} from "../src/index.js"

const BASE_REGISTRY: CmoniqToolsRegistry = { version: 1, tools: {} }
const CLEAN_ENV: NodeJS.ProcessEnv = {}

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-usage-state-"))
}

test("usage-state.json path follows XDG_STATE_HOME, prunes to 3 UTC days, and refuses corrupt schema loudly", () => {
  const dir = scratch()
  try {
    assert.equal(
      telemetryUsageStatePath({ XDG_STATE_HOME: "/tmp/state-root" }),
      "/tmp/state-root/cmoniq/usage-state.json",
    )

    const file = join(dir, "usage-state.json")
    let state = readUsageState(file)
    assert.equal(closurePreIdleProbability(state.closures.close_task), 0.75)
    assert.equal(closurePreIdleProbability(state.closures.pr_create), 0.75)

    state = recordUsageActivity(state, { at: "2026-12-19T10:00:00.000Z", sessions: 5, runs: 20 })
    state = recordUsageActivity(state, { at: "2026-12-21T10:00:00.000Z", sessions: 4, runs: 30 })
    state = recordUsageActivity(state, { at: "2026-12-22T10:00:00.000Z", sessions: 6, runs: 40 })
    state = recordUsageActivity(state, { at: "2026-12-23T10:00:00.000Z", sessions: 2, runs: 15 })
    writeUsageState(file, state)

    const reloaded = readUsageState(file)
    assert.deepEqual(Object.keys(reloaded.days).sort(), ["2026-12-21", "2026-12-22", "2026-12-23"])
    assert.equal(summarizeUsageWindow(reloaded).sessions, 12)

    writeFileSync(file, JSON.stringify({ schema: 99 }), "utf8")
    assert.throws(() => readUsageState(file), /instead of schema 1/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("Trigger B fires on sustained 3-day high usage, enforces depth filter, 14-day cooldown, and headless exclusion", () => {
  let state = createInitialUsageState()
  state = recordUsageActivity(state, { at: "2026-12-22T09:00:00.000Z", sessions: 6, runs: 40, errors: 1 })
  state = recordUsageActivity(state, { at: "2026-12-23T09:00:00.000Z", sessions: 5, runs: 40, errors: 1, toolCalls: 2 })

  // Shallow work block (< 4 tool calls and < 3 min) is skipped
  const shallow = recordClosureAndEvaluateCheckIn(state, {
    event: "close_task",
    at: "2026-12-23T09:01:00.000Z",
    sessionId: "s1",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(shallow.shouldCheckIn, false)
  assert.equal(shallow.skipReason, "shallow_work_block")

  // Headless program origin never fires even when block is deep
  state = recordUsageActivity(state, { at: "2026-12-23T09:05:00.000Z", toolCalls: 3 })
  const headless = recordClosureAndEvaluateCheckIn(state, {
    event: "close_task",
    at: "2026-12-23T09:06:00.000Z",
    sessionId: "s1",
    origin: "program",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(headless.shouldCheckIn, false)
  assert.equal(headless.skipReason, "headless_origin")

  // Human closure fires Trigger B and stamps 14-day cooldown immediately
  const fired = recordClosureAndEvaluateCheckIn(state, {
    event: "close_task",
    at: "2026-12-23T09:06:00.000Z",
    sessionId: "s1",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(fired.shouldCheckIn, true)
  assert.equal(fired.trigger, "high_usage")
  assert.match(fired.advisoryLine ?? "", /rattorney telemetry preview/)

  // Back-to-back pr_create 20 seconds later never double-fires (cooldown_active)
  const second = recordClosureAndEvaluateCheckIn(fired.state, {
    event: "pr_create",
    at: "2026-12-23T09:06:20.000Z",
    sessionId: "s1",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(second.shouldCheckIn, false)
  assert.equal(second.skipReason, "cooldown_active")

  // High error rate (>= 15%) blocks Trigger B
  let noisy = createInitialUsageState()
  noisy = recordUsageActivity(noisy, { at: "2026-12-22T09:00:00.000Z", sessions: 6, runs: 20, errors: 4 })
  noisy = recordUsageActivity(noisy, { at: "2026-12-23T09:00:00.000Z", sessions: 6, runs: 20, errors: 4, toolCalls: 5 })
  const noisyRes = recordClosureAndEvaluateCheckIn(noisy, {
    event: "close_task",
    at: "2026-12-23T09:05:00.000Z",
    sessionId: "s2",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(noisyRes.shouldCheckIn, false)
  assert.equal(noisyRes.skipReason, "no_trigger_met")
})

test("Trigger A detects refusal loop, hard error burst, and sudden off-switch, and deduplicates per tool@version:kind", () => {
  // Normal 2 refusals do NOT fire
  let s = createInitialUsageState()
  s = recordUsageActivity(s, { at: "2026-12-23T10:00:00.000Z", refusals: 1, refusalEventCode: "rattorney.commit.refused", sessionId: "s1", toolCalls: 4 })
  s = recordUsageActivity(s, { at: "2026-12-23T10:01:00.000Z", refusals: 1, refusalEventCode: "rattorney.commit.refused", sessionId: "s1" })
  const calm = recordClosureAndEvaluateCheckIn(s, {
    event: "close_task",
    at: "2026-12-23T10:05:00.000Z",
    sessionId: "s1",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(calm.shouldCheckIn, false)

  // 3rd identical refusal within 10 min triggers refusal_loop
  s = recordUsageActivity(s, { at: "2026-12-23T10:02:00.000Z", refusals: 1, refusalEventCode: "rattorney.commit.refused", sessionId: "s1" })
  const loop = recordClosureAndEvaluateCheckIn(s, {
    event: "close_task",
    at: "2026-12-23T10:06:00.000Z",
    sessionId: "s1",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(loop.shouldCheckIn, true)
  assert.equal(loop.trigger, "friction")
  assert.equal(loop.frictionKind, "refusal_loop")
  assert.match(loop.advisoryLine ?? "", /--origin agent_assisted --dry-run/)

  // Same friction 15 days later on same tool@version is deduplicated
  let afterCooldown: TelemetryUsageState = { ...loop.state, lastCheckInAt: "2026-12-01T10:00:00.000Z" }
  afterCooldown = recordUsageActivity(afterCooldown, { at: "2026-12-23T10:07:00.000Z", toolCalls: 4 })
  const dup = recordClosureAndEvaluateCheckIn(afterCooldown, {
    event: "close_task",
    at: "2026-12-23T10:08:00.000Z",
    sessionId: "s1",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(dup.shouldCheckIn, false)
  assert.equal(dup.skipReason, "friction_already_reported")

  // Sudden off-switch after >= 2 prior active days triggers sudden_off_switch
  let off = createInitialUsageState()
  off = recordUsageActivity(off, { at: "2026-12-21T10:00:00.000Z", sessions: 2, runs: 10 })
  off = recordUsageActivity(off, { at: "2026-12-22T10:00:00.000Z", sessions: 2, runs: 10 })
  off = recordUsageActivity(off, { at: "2026-12-23T10:00:00.000Z", disabledSwitch: true, tool: "reqcoon", version: "0.5.2", toolCalls: 4 })
  const offRes = recordClosureAndEvaluateCheckIn(off, {
    event: "pr_create",
    at: "2026-12-23T10:05:00.000Z",
    sessionId: "s3",
    origin: "user",
    tool: "reqcoon",
    version: "0.5.2",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  })
  assert.equal(offRes.shouldCheckIn, true)
  assert.equal(offRes.frictionKind, "sudden_off_switch")
})

test("1A self-calibration demotes non-final same-block closure and guards against long in-flight commands", () => {
  let state = createInitialUsageState()
  // Repeat 3 tasks where pr_create happens 20s before close_task, then session ends cleanly 1 min later
  for (let i = 0; i < 3; i += 1) {
    const day = `2026-12-2${i + 1}`
    state = recordClosureAndEvaluateCheckIn(state, {
      event: "pr_create",
      at: `${day}T10:00:00.000Z`,
      sessionId: `s${i}`,
      origin: "user",
      tool: "rattorney",
      version: "0.6.1",
      registry: BASE_REGISTRY,
      env: CLEAN_ENV,
    }).state
    state = recordClosureAndEvaluateCheckIn(state, {
      event: "close_task",
      at: `${day}T10:00:20.000Z`,
      sessionId: `s${i}`,
      origin: "user",
      tool: "rattorney",
      version: "0.6.1",
      registry: BASE_REGISTRY,
      env: CLEAN_ENV,
    }).state
    state = recordSessionEnd(state, { at: `${day}T10:01:00.000Z` })
  }

  // pr_create fell from 3/4 (0.75) to 3/7 (0.428) < 0.55; close_task rose to 6/7 (0.857)
  assert.ok(closurePreIdleProbability(state.closures.pr_create) < 0.55)
  assert.ok(closurePreIdleProbability(state.closures.close_task) > 0.8)

  // Negative idle guard: a 12-minute in-flight build after close_task must NOT credit idleHits
  const beforeIdleHits = state.closures.close_task.idleHits
  const beforeTotalHits = state.closures.close_task.totalHits
  state = recordClosureAndEvaluateCheckIn(state, {
    event: "close_task",
    at: "2026-12-23T12:00:00.000Z",
    sessionId: "s-build",
    origin: "user",
    tool: "rattorney",
    version: "0.6.1",
    registry: BASE_REGISTRY,
    env: CLEAN_ENV,
  }).state
  state = recordCommandStart(state, "2026-12-23T12:00:10.000Z")
  state = recordCommandEnd(state, "2026-12-23T12:12:10.000Z")
  state = recordUserPromptReturn(state, { at: "2026-12-23T12:13:00.000Z", origin: "user" })
  assert.equal(state.closures.close_task.idleHits, beforeIdleHits)
  assert.equal(state.closures.close_task.totalHits, beforeTotalHits + 1)
})

test("2 unengaged check-ins permanently auto-mute telemetry.checkIns in cmoniq-tools.json", () => {
  const dir = scratch()
  try {
    const regPath = join(dir, "cmoniq-tools.json")
    let state = { ...createInitialUsageState(), pendingCheckInAt: "2026-12-01T10:00:00.000Z" }
    const first = reconcileUnengagedCheckIn(state, regPath)
    assert.equal(first.autoMuted, false)
    assert.equal(first.state.ignoredCount, 1)

    // User engages -> resets ignoredCount
    const engaged = markCheckInEngaged({ ...first.state, pendingCheckInAt: "2026-12-15T10:00:00.000Z" })
    assert.equal(engaged.ignoredCount, 0)
    assert.equal(engaged.pendingCheckInAt, null)

    // Two consecutive unengaged check-ins auto-mute registry checkIns=false
    const miss1 = reconcileUnengagedCheckIn({ ...engaged, pendingCheckInAt: "2026-12-01T10:00:00.000Z" }, regPath)
    assert.equal(miss1.autoMuted, false)
    const miss2 = reconcileUnengagedCheckIn({ ...miss1.state, pendingCheckInAt: "2026-12-20T10:00:00.000Z" }, regPath)
    assert.equal(miss2.autoMuted, true)
    assert.equal(readCmoniqToolsRegistry(regPath).telemetry?.checkIns, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
