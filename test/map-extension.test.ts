import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { cmoniqMapPath, readMapExtension } from "../src/index.js"

const PRIVATE_TEXT = "secret-shop"

/** Run a test with a folder of its own: the personal extension of the machine is never read. */
function withFolder(run: (folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), "cmoniq-map-extension-"))
  try {
    run(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

function readExtensionText(folder: string, text: string): ReturnType<typeof readMapExtension> {
  const path = join(folder, "map.json")
  writeFileSync(path, text)
  return readMapExtension({ CMONIQ_MAP_FILE: path })
}

function readConnection(folder: string, fields: Record<string, unknown>): ReturnType<typeof readMapExtension> {
  const connection = { from: "a", to: PRIVATE_TEXT, type: "http", ...fields }
  return readExtensionText(folder, JSON.stringify({ tools: { interfaces: [connection] } }))
}

test("the path of the personal extension follows CMONIQ_MAP_FILE, the config root and the home", () => {
  assert.equal(cmoniqMapPath({ CMONIQ_MAP_FILE: " /tmp/own.json " }), "/tmp/own.json")
  assert.equal(cmoniqMapPath({ CMONIQ_MAP_FILE: " ", XDG_CONFIG_HOME: "/tmp/xdg" }), "/tmp/xdg/cmoniq/map.json")
  assert.equal(cmoniqMapPath({}), join(homedir(), ".config", "cmoniq", "map.json"))
})

test("a personal extension that is not there is absent", () => {
  withFolder((folder) => {
    assert.deepEqual(readMapExtension({ XDG_CONFIG_HOME: folder }), { state: "absent", map: null })
  })
})

test("a valid personal extension is loaded with every field", () => {
  withFolder((folder) => {
    const map = {
      roots: { shop: "~/shop" },
      tools: {
        components: [{ id: PRIVATE_TEXT }],
        libraries: { shared: { usedBy: [PRIVATE_TEXT] } },
        interfaces: [
          { from: "a", to: PRIVATE_TEXT, type: "http", src: ["shop:config.json", "shop:start.sh"], proof: "8080" },
          { from: "a", to: "b", type: "http", settings: [{ file: "a/config.json", key: ["b", "url"], value: 1 }] },
          { from: "a", to: "c", type: "http", src: "shop:unit", settings: [{ env: "A_TOKEN", "secret": true }] },
        ],
      },
    }
    assert.deepEqual(readExtensionText(folder, JSON.stringify(map)), { state: "loaded", map })
    assert.deepEqual(readExtensionText(folder, "{}"), { state: "loaded", map: {} })
  })
})

test("a path that cannot be read as a file is invalid with read_error", () => {
  withFolder((folder) => {
    const asFolder = join(folder, "folder.json")
    mkdirSync(asFolder)
    const expected = { state: "invalid", map: null, reason: "read_error" }
    assert.deepEqual(readMapExtension({ CMONIQ_MAP_FILE: asFolder }), expected)
  })
})

test(
  "a link whose target is gone is invalid, because the user has set up an extension",
  { skip: process.platform === "win32" ? "a link needs extra rights on Windows" : false },
  () => {
    withFolder((folder) => {
      const link = join(folder, "map.json")
      symlinkSync(join(folder, "gone.json"), link)
      const expected = { state: "invalid", map: null, reason: "read_error" }
      assert.deepEqual(readMapExtension({ CMONIQ_MAP_FILE: link }), expected)
    })
  },
)

test("invalid JSON gives the reason and no text of the file", () => {
  withFolder((folder) => {
    const extension = readExtensionText(folder, `{ "name": "${PRIVATE_TEXT}", `)
    assert.deepEqual(extension, { state: "invalid", map: null, reason: "invalid_json" })
    assert.ok(!JSON.stringify(extension).includes(PRIVATE_TEXT))
  })
})

test("a document without the format of the map is invalid with invalid_shape", () => {
  const documents: readonly unknown[] = [
    [],
    "text",
    null,
    { readOn: 1 },
    { docsBase: {} },
    { roots: [] },
    { roots: { shop: 1 } },
    { roots: { shop: " " } },
    { tools: [] },
    { tools: { zones: {} } },
    { tools: { libraries: [] } },
    { tools: { libraries: { shared: {} } } },
    { tools: { libraries: { shared: { usedBy: [1] } } } },
    { tools: { components: [{}] } },
    { tools: { components: [{ id: " " }] } },
    { tools: { components: [{ id: PRIVATE_TEXT, name: 1 }] } },
    { tools: { components: [{ id: PRIVATE_TEXT, scope: "other" }] } },
    { tools: { interfaces: {} } },
    { tools: { interfaces: [{ from: "a", to: "b" }] } },
    { topology: {} },
  ]
  withFolder((folder) => {
    for (const document of documents) {
      const text = JSON.stringify(document)
      const extension = readExtensionText(folder, text)
      assert.deepEqual(extension, { state: "invalid", map: null, reason: "invalid_shape" }, text)
    }
  })
})

test("a connection with a source, a proof or a setting in a wrong form is invalid", () => {
  const fileSetting = { file: "a/config.json", key: ["url"], value: "x" }
  const wrongFields: readonly Record<string, unknown>[] = [
    { src: 1 },
    { src: ["shop:a", ""] },
    { proof: "" },
    { proof: 8080 },
    { settings: [] },
    { settings: fileSetting },
    { settings: [{}] },
    { settings: [{ ...fileSetting, key: "url" }] },
    { settings: [{ ...fileSetting, key: [] }] },
    { settings: [{ ...fileSetting, env: "A_URL" }] },
    { settings: [{ ...fileSetting, value: undefined }] },
    { settings: [{ ...fileSetting, value: { nested: true } }] },
    { settings: [{ ...fileSetting, "secret": true }] },
    { settings: [{ ...fileSetting, "secret": "yes" }] },
    { settings: [{ env: "A_URL", key: ["url"], value: "x" }] },
    { settings: [{ env: "A_URL" }] },
  ]
  withFolder((folder) => {
    assert.equal(readConnection(folder, { settings: [fileSetting] }).state, "loaded")
    for (const fields of wrongFields) {
      const extension = readConnection(folder, fields)
      const expected = { state: "invalid", map: null, reason: "invalid_shape" }
      assert.deepEqual(extension, expected, JSON.stringify(fields))
    }
  })
})
