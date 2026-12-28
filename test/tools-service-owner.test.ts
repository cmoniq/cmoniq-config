/**
 * The service owner of a tool in the tools registry — SRQ-RZL-014, SRQ-RZL-015.
 */
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import {
  readCmoniqServiceOwner,
  readCmoniqToolsRegistry,
  setCmoniqServiceOwner,
  supervisorCommand,
  writeCmoniqToolsRegistry,
  type CmoniqServiceOwner,
} from "../src/index.js"

const UNIT_OWNER: CmoniqServiceOwner = { kind: "systemd-user", unit: "squirrelevant.service" }

/** A registry file of its own that ends with the test. */
function registryFile(t: TestContext, tools: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "cmoniq-owner-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "cmoniq-tools.json")
  writeFileSync(path, JSON.stringify({ version: 1, tools }), "utf8")
  return path
}

test("TST-RZL-014: a tool owns its service until a supervisor is recorded, and a record replaces the owner", (t) => {
  const path = registryFile(t, { squirrelevant: { package: "p", later: { kept: true } }, other: { package: "o" } })
  assert.deepEqual(readCmoniqServiceOwner(path, "squirrelevant"), { kind: "tool" })
  assert.deepEqual(readCmoniqServiceOwner(path, "absent"), { kind: "tool" })

  setCmoniqServiceOwner(path, "squirrelevant", UNIT_OWNER)
  assert.deepEqual(readCmoniqServiceOwner(path, "squirrelevant"), UNIT_OWNER)
  assert.deepEqual(readCmoniqToolsRegistry(path).tools, {
    squirrelevant: { package: "p", later: { kept: true }, serviceOwner: UNIT_OWNER },
    other: { package: "o" },
  })

  setCmoniqServiceOwner(path, "squirrelevant", { kind: "tool" })
  assert.deepEqual(readCmoniqServiceOwner(path, "squirrelevant"), { kind: "tool" })
})

test("TST-RZL-014: a malformed owner is refused on read and on write, and the file stays as it is", (t) => {
  const malformed = [
    null, "tool", [], {}, { kind: "launchd" }, { kind: "systemd-user" }, { kind: "systemd-user", unit: "" },
    { kind: "systemd-user", unit: "squirrelevant" }, { kind: "systemd-user", unit: "--now.service" },
    { kind: "systemd-user", unit: "a b.service" },
  ]
  for (const serviceOwner of malformed) {
    const path = registryFile(t, { squirrelevant: { serviceOwner } })
    assert.throws(() => readCmoniqToolsRegistry(path), /serviceOwner/, JSON.stringify(serviceOwner))
    const good = registryFile(t, { squirrelevant: {} })
    const before = readFileSync(good, "utf8")
    assert.throws(() => setCmoniqServiceOwner(good, "squirrelevant", serviceOwner as never), /serviceOwner/)
    assert.throws(
      () => writeCmoniqToolsRegistry(good, { version: 1, tools: { squirrelevant: { serviceOwner: serviceOwner as never } } }),
      /serviceOwner/,
    )
    assert.equal(readFileSync(good, "utf8"), before)
  }
})

test("TST-RZL-015: a supervisor is asked for every verb, and a tool that owns its service names no supervisor", () => {
  for (const verb of ["start", "restart", "stop"] as const) {
    assert.deepEqual(supervisorCommand(UNIT_OWNER, verb), ["systemctl", "--user", verb, "squirrelevant.service"])
    assert.equal(supervisorCommand({ kind: "tool" }, verb), undefined)
  }
})
