import assert from "node:assert/strict"
import { createServer, type Server } from "node:http"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  createCmoniqUiDiscoveryCache,
  discoverAvailableCmoniqUis,
  probeToolUiHealth,
  setCmoniqToolUi,
} from "../src/index.js"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-ui-discovery-"))
}

async function startStubServer(
  handler: (url: string, method: string) => { status: number; body?: unknown },
): Promise<{ readonly url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const out = handler(req.url ?? "/", req.method ?? "GET")
    const json = out.body !== undefined ? JSON.stringify(out.body) : ""
    res.writeHead(out.status, { "Content-Type": "application/json; charset=utf-8" })
    res.end(req.method === "HEAD" ? "" : json)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const addr = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}

test("discoverAvailableCmoniqUis dynamically expands when UIs start and shrinks when they stop", async () => {
  const dir = scratch()
  const registryPath = join(dir, "cmoniq-tools.json")
  const alpha = await startStubServer((url) =>
    url === "/healthz" ? { status: 200, body: { ok: true, service: "reqcoon" } } : { status: 404 },
  )
  const beta = await startStubServer((url) =>
    url === "/api/health" ? { status: 200, body: { ok: true, service: "tracehound-ui" } } : { status: 404 },
  )
  const dead = await startStubServer(() => ({ status: 200 }))
  const deadUrl = dead.url
  await dead.close()

  try {
    setCmoniqToolUi(registryPath, "reqcoon", {
      uiUrl: alpha.url,
      uiLabel: "Reqcoon Cockpit",
      uiHealthPath: "/healthz",
    })
    setCmoniqToolUi(registryPath, "tracehound-pro", {
      uiUrl: beta.url,
      uiLabel: "tracehound Pro",
      uiHealthPath: "/api/health",
    })
    setCmoniqToolUi(registryPath, "stopped-tool", {
      uiUrl: deadUrl,
      uiLabel: "Stopped Tool",
      uiHealthPath: "/healthz",
    })
    setCmoniqToolUi(registryPath, "self-ui", {
      uiUrl: alpha.url,
      uiLabel: "Self UI",
      uiHealthPath: "/healthz",
    })

    // Initial scan: both running UIs appear, dead tool and excludeTool are absent.
    const first = await discoverAvailableCmoniqUis({ excludeTool: "self-ui", registryPath })
    assert.deepEqual(
      first.available.map((item) => item.tool),
      ["reqcoon", "tracehound-pro"],
    )
    assert.equal(first.available[0]?.label, "Reqcoon Cockpit")
    assert.equal(first.available[1]?.label, "tracehound Pro")

    // Shrink: stopping beta immediately removes it on the next scan.
    await beta.close()
    const afterShrink = await discoverAvailableCmoniqUis({ excludeTool: "self-ui", registryPath })
    assert.deepEqual(
      afterShrink.available.map((item) => item.tool),
      ["reqcoon"],
    )

    // Expand: starting a new UI and registering it immediately adds it without restarting callers.
    const gamma = await startStubServer((url, method) =>
      url === "/" && method === "HEAD" ? { status: 200 } : { status: 404 },
    )
    try {
      setCmoniqToolUi(registryPath, "gamma", {
        uiUrl: gamma.url,
        uiLabel: "Gamma Workbench",
      })
      const afterExpand = await discoverAvailableCmoniqUis({ excludeTool: "self-ui", registryPath })
      assert.deepEqual(
        afterExpand.available.map((item) => item.tool),
        ["gamma", "reqcoon"],
      )
    } finally {
      await gamma.close()
    }
  } finally {
    await alpha.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("probeToolUiHealth enforces expectedService fail-closed and discovery cache honors TTL + force", async () => {
  const dir = scratch()
  const registryPath = join(dir, "cmoniq-tools.json")
  const stub = await startStubServer((url) =>
    url === "/healthz" ? { status: 200, body: { ok: true, service: "rattorney" } } : { status: 404 },
  )

  try {
    const match = await probeToolUiHealth(stub.url, { healthPath: "/healthz", expectedService: "rattorney" })
    assert.equal(match.ok, true)
    assert.equal(match.service, "rattorney")

    const mismatch = await probeToolUiHealth(stub.url, { healthPath: "/healthz", expectedService: "reqcoon" })
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.service, "rattorney")

    setCmoniqToolUi(registryPath, "rattorney", {
      uiUrl: stub.url,
      uiLabel: "Rattorney",
      uiHealthPath: "/healthz",
    })

    let nowMs = 1_000
    let probeCalls = 0
    const cache = createCmoniqUiDiscoveryCache({
      registryPath,
      ttlMs: 2_000,
      now: () => nowMs,
      fetchImpl: async (input, init) => {
        probeCalls += 1
        return fetch(input, init)
      },
    })

    const r1 = await cache.discover(false)
    assert.equal(r1.available.length, 1)
    assert.equal(probeCalls, 1)

    // Within TTL: served from cache.
    nowMs += 500
    const r2 = await cache.discover(false)
    assert.equal(r2.available.length, 1)
    assert.equal(probeCalls, 1)

    // Force refresh bypasses cache.
    const r3 = await cache.discover(true)
    assert.equal(r3.available.length, 1)
    assert.equal(probeCalls, 2)

    // Unreadable registry fails open to empty list in discoverAvailableCmoniqUis.
    writeFileSync(registryPath, "{ malformed", "utf8")
    const rBroken = await discoverAvailableCmoniqUis({ registryPath })
    assert.deepEqual(rBroken.available, [])
  } finally {
    await stub.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
