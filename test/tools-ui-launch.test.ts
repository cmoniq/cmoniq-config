import assert from "node:assert/strict"
import { createServer, type Server } from "node:http"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  findRunningToolUi,
  openBrowserUrl,
  readCmoniqToolsRegistry,
  registerRunningToolUi,
  setCmoniqToolUi,
} from "../src/index.js"

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "cmoniq-ui-launch-"))
}

async function startHealthStub(service: string, path = "/healthz"): Promise<{ readonly port: number; readonly url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (req.url === path) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
      res.end(JSON.stringify({ ok: true, service }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const { port } = server.address() as { port: number }
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}

test("findRunningToolUi reuses matching healthy instance and refuses foreign service on same port", async () => {
  const dir = scratch()
  const registryPath = join(dir, "cmoniq-tools.json")
  const rattorney = await startHealthStub("rattorney", "/healthz")
  const foreign = await startHealthStub("other-service", "/healthz")

  try {
    // Explicit port 0 always starts fresh (never reuses).
    setCmoniqToolUi(registryPath, "rattorney", { uiUrl: rattorney.url, uiHealthPath: "/healthz" })
    const explicitZero = await findRunningToolUi({
      tool: "rattorney",
      expectedService: "rattorney",
      host: "127.0.0.1",
      port: 0,
      explicitPort: true,
      healthPath: "/healthz",
      registryPath,
    })
    assert.deepEqual(explicitZero, { running: false })

    // Default invocation discovers registered running service.
    const foundRegistered = await findRunningToolUi({
      tool: "rattorney",
      expectedService: "rattorney",
      host: "127.0.0.1",
      port: 0,
      explicitPort: false,
      defaultPort: rattorney.port,
      healthPath: "/healthz",
      registryPath,
    })
    assert.deepEqual(foundRegistered, { running: true, url: `${rattorney.url}/` })

    // Foreign service on an explicitly requested port is NOT mistaken for rattorney (fail-closed).
    const foreignCheck = await findRunningToolUi({
      tool: "rattorney",
      expectedService: "rattorney",
      host: "127.0.0.1",
      port: foreign.port,
      explicitPort: true,
      healthPath: "/healthz",
      registryPath,
    })
    assert.deepEqual(foreignCheck, { running: false })
  } finally {
    await rattorney.close()
    await foreign.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("registerRunningToolUi protects healthy persistent registration and cleans up ephemeral ports on close", async () => {
  const dir = scratch()
  const registryPath = join(dir, "cmoniq-tools.json")
  const persistent = await startHealthStub("reqcoon", "/healthz")

  try {
    // Register persistent default instance.
    const reg1 = await registerRunningToolUi({
      tool: "reqcoon",
      url: persistent.url,
      label: "Reqcoon Cockpit",
      healthPath: "/healthz",
      expectedService: "reqcoon",
      ephemeral: false,
      registryPath,
    })
    assert.equal(reg1.registered, true)
    assert.equal(readCmoniqToolsRegistry(registryPath).tools["reqcoon"]?.uiUrl, persistent.url)

    // Starting a second preview on another port must NOT overwrite the healthy persistent registration.
    const regPreview = await registerRunningToolUi({
      tool: "reqcoon",
      url: "http://127.0.0.1:4999",
      label: "Reqcoon Cockpit",
      healthPath: "/healthz",
      expectedService: "reqcoon",
      ephemeral: true,
      registryPath,
    })
    assert.equal(regPreview.registered, false)
    assert.equal(readCmoniqToolsRegistry(registryPath).tools["reqcoon"]?.uiUrl, persistent.url)

    // When no healthy instance is registered yet, an ephemeral run registers and cleans up on shutdown.
    const regTemp = await registerRunningToolUi({
      tool: "rizzstructions",
      url: "http://127.0.0.1:4988",
      label: "Rizzstructions Studio",
      healthPath: "/healthz",
      expectedService: "rizzstructions",
      ephemeral: true,
      registryPath,
    })
    assert.equal(regTemp.registered, true)
    assert.equal(readCmoniqToolsRegistry(registryPath).tools["rizzstructions"]?.uiUrl, "http://127.0.0.1:4988")
    regTemp.cleanup()
    assert.equal(readCmoniqToolsRegistry(registryPath).tools["rizzstructions"]?.uiUrl, undefined)
  } finally {
    await persistent.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("openBrowserUrl tries platform openers in order on error", () => {
  const calls: Array<{ bin: string; args: readonly string[] }> = []
  openBrowserUrl("http://127.0.0.1:4175/", {
    platform: "linux",
    spawnImpl: ((bin: string, args: readonly string[]) => {
      calls.push({ bin, args })
      const handlers: Record<string, () => void> = {}
      const fake = {
        on(evt: string, fn: () => void) {
          handlers[evt] = fn
          if (evt === "error" && bin !== "xdg-open") queueMicrotask(fn)
          return fake
        },
        unref() {},
      }
      return fake as unknown as ReturnType<typeof import("node:child_process").spawn>
    }) as unknown as typeof import("node:child_process").spawn,
  })
  return new Promise<void>((resolve) => {
    setTimeout(() => {
      assert.deepEqual(
        calls.map((c) => c.bin),
        ["wslview", "cmd.exe", "xdg-open"],
      )
      assert.deepEqual(calls[2]?.args, ["http://127.0.0.1:4175/"])
      resolve()
    }, 20)
  })
})
