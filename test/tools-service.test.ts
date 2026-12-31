/**
 * The service of a tool in the tools registry — SRQ-RZL-013.
 */
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import {
  readCmoniqToolsRegistry,
  validateToolService,
  writeCmoniqToolsRegistry,
  type CmoniqToolService,
} from "../src/index.js"

const SERVICE: CmoniqToolService = {
  command: ["node", "dist/src/cli.js", "serve"],
  healthUrl: "http://127.0.0.1:8787/health",
  needsConfig: true,
}

/** A registry file of its own that ends with the test. */
function registryFile(t: TestContext, tools: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "cmoniq-service-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "cmoniq-tools.json")
  writeFileSync(path, JSON.stringify({ version: 1, tools }), "utf8")
  return path
}

test("TST-RZL-013: a service of a tool survives the round trip of the registry and keeps its three values", (t) => {
  const path = registryFile(t, { demo: { package: "p" } })
  assert.deepEqual(validateToolService(undefined, "the service"), undefined)

  writeCmoniqToolsRegistry(path, { version: 1, tools: { demo: { package: "p", service: SERVICE } } })
  assert.deepEqual(readCmoniqToolsRegistry(path).tools["demo"]?.service, SERVICE)
})

test("TST-RZL-013: a malformed service is refused on read and on write, and the file stays as it is", (t) => {
  const malformed = [
    null,
    "service",
    [],
    {},
    { command: [], healthUrl: "http://127.0.0.1:8787/health", needsConfig: true },
    { command: ["node", 7], healthUrl: "http://127.0.0.1:8787/health", needsConfig: true },
    { command: ["node"], healthUrl: "", needsConfig: true },
    { command: ["node"], healthUrl: "not an address", needsConfig: true },
    { command: ["node"], healthUrl: "ftp://127.0.0.1:8787/health", needsConfig: true },
    { command: ["node"], healthUrl: "http://127.0.0.1:8787/health" },
    { command: ["node"], healthUrl: "http://127.0.0.1:8787/health", needsConfig: "yes" },
    { command: ["node"], healthUrl: "http://127.0.0.1:8787/health", needsConfig: true, unit: "demo.service" },
  ]
  for (const service of malformed) {
    const path = registryFile(t, { demo: { service } })
    assert.throws(() => readCmoniqToolsRegistry(path), /service/, JSON.stringify(service))
    const good = registryFile(t, { demo: {} })
    const before = readFileSync(good, "utf8")
    assert.throws(
      () => writeCmoniqToolsRegistry(good, { version: 1, tools: { demo: { service: service as never } } }),
      /service/,
    )
    assert.equal(readFileSync(good, "utf8"), before)
  }
})
