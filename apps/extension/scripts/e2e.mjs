import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { chromium } from "playwright"

const dist = fileURLToPath(new URL("../dist", import.meta.url))
const screenshotDir = resolve(
  process.env.BLOCKER_SCREENSHOT_DIR ?? join(tmpdir(), "cockpit-blocker"),
)
const profile = await mkdtemp(join(tmpdir(), "cockpit-chromium-"))
const syncRequests = []
let domains = ["blocked.test"]
let disconnectSync = false

const server = createServer((request, response) => {
  if (request.method === "GET" && request.url === "/login") {
    response.setHeader("Set-Cookie", "session=blocker-test; SameSite=Lax; HttpOnly; Path=/")
  }

  if (request.method === "POST" && request.url === "/api/blocker/sync") {
    const hasSession = request.headers.cookie?.split("; ").includes("session=blocker-test") ?? false
    syncRequests.push({ hasSession })
    if (disconnectSync) {
      request.socket.destroy()
      return
    }
    if (!hasSession) {
      response.writeHead(401).end()
      return
    }

    response.writeHead(200, { "Content-Type": "application/json" })
    response.end(JSON.stringify({ domains, syncedAt: new Date().toISOString() }))
    return
  }

  if (request.method === "POST" && request.url === "/api/blocker/sites") {
    response.writeHead(204).end()
    return
  }

  response.writeHead(200, { "Content-Type": "text/plain" })
  response.end("Site fixture")
})

let browser
try {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address()
  const site = (host) => `http://${host}:${port}`
  const cockpitUrl = site("cockpit.test")

  browser = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--load-extension=${dist}`,
      `--disable-extensions-except=${dist}`,
      "--host-resolver-rules=MAP *.test 127.0.0.1",
      "--no-proxy-server",
    ],
  })
  browser.setDefaultTimeout(5_000)

  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"))
  const extensionUrl = await worker.evaluate(() => globalThis.chrome.runtime.getURL("/"))
  await worker.evaluate(
    (cockpitUrl) => globalThis.chrome.storage.local.set({ cockpitUrl }),
    cockpitUrl,
  )

  const popup = await browser.newPage()
  await popup.setViewportSize({ width: 360, height: 420 })
  await popup.goto(`${extensionUrl}popup.html`)
  const status = popup.getByRole("status")
  await status.getByText("Signed out of Cockpit").waitFor()
  assert.deepEqual(syncRequests.at(-1), { hasSession: false })
  assert.equal(
    await popup.getByRole("link", { name: "Sign in to Cockpit" }).getAttribute("href"),
    cockpitUrl,
  )
  console.log("PASS signed-out sync reached Cockpit without a session")

  const originInput = popup.getByRole("textbox", { name: "Cockpit URL" })
  await originInput.fill(`${cockpitUrl}/login`)
  await popup.getByRole("button", { name: "Save", exact: true }).click()
  await popup
    .getByRole("alert")
    .getByText("Enter an HTTP or HTTPS origin", { exact: false })
    .waitFor()
  await originInput.fill(cockpitUrl)

  const cockpit = await browser.newPage()
  await cockpit.goto(`${cockpitUrl}/login`)
  const session = (await browser.cookies(cockpitUrl)).find(({ name }) => name === "session")
  assert.equal(session?.sameSite, "Lax")
  assert.equal(session?.httpOnly, true)
  const syncNow = popup.getByRole("button", { name: "Sync now", exact: true })
  const requestCountBeforeLogin = syncRequests.length
  await syncNow.click()
  await status.getByText("1 site blocked", { exact: true }).waitFor()
  assert.ok(syncRequests.slice(requestCountBeforeLogin).some(({ hasSession }) => hasSession))
  console.log("PASS popup sync sent the SameSite=Lax, HttpOnly session cookie")

  await mkdir(screenshotDir, { recursive: true })
  const popupScreenshot = join(screenshotDir, "popup.png")
  await popup.locator("main").screenshot({ path: popupScreenshot })

  const navigation = await browser.newPage()
  const blockedUrl = (domain) => `${extensionUrl}blocked.html?domain=${domain}`
  await navigation.goto(site("blocked.test"))
  assert.equal(navigation.url(), blockedUrl("blocked.test"))
  await navigation.getByRole("heading", { name: "blocked.test" }).waitFor()
  const manage = navigation.getByRole("link", { name: "Manage in Cockpit" })
  assert.equal(await manage.getAttribute("href"), `${cockpitUrl}/blocker`)
  const blockedScreenshot = join(screenshotDir, "blocked.png")
  await navigation.screenshot({ path: blockedScreenshot })

  await navigation.goto(site("sub.blocked.test"))
  assert.equal(navigation.url(), blockedUrl("blocked.test"))
  await navigation.goto(site("allowed.test"))
  assert.equal(navigation.url(), `${site("allowed.test")}/`)
  console.log("PASS DNR redirects the blocked domain and its subdomain and allows other sites")

  // Postpone the alarm so the mutation is the only possible sync trigger.
  const alarm = await worker.evaluate(async () => {
    const alarms = globalThis.chrome.alarms
    const alarm = await alarms.get("blocker-sync")
    await alarms.create("blocker-sync", { delayInMinutes: 60, periodInMinutes: 1 })
    return alarm
  })
  assert.equal(alarm?.periodInMinutes, 1)

  const openTab = await browser.newPage()
  await openTab.goto(site("fresh.test"))
  assert.equal(openTab.url(), `${site("fresh.test")}/`)
  domains = ["fresh.test", "cockpit.test"]
  const requestCountBeforeMutation = syncRequests.length
  assert.equal(
    await cockpit.evaluate(async () => {
      const response = await fetch("/api/blocker/sites", { method: "POST" })
      return response.status
    }),
    204,
  )
  await status.getByText("2 sites blocked", { exact: true }).waitFor()
  assert.ok(syncRequests.slice(requestCountBeforeMutation).some(({ hasSession }) => hasSession))
  await navigation.goto(site("fresh.test"))
  assert.equal(navigation.url(), blockedUrl("fresh.test"))
  await navigation.goto(site("blocked.test"))
  assert.equal(navigation.url(), `${site("blocked.test")}/`)
  console.log("PASS Cockpit's POST replaced the policy with the alarm postponed")

  await openTab.waitForURL(blockedUrl("fresh.test"))
  assert.equal(cockpit.url(), `${cockpitUrl}/login`)
  await navigation.goto(cockpitUrl)
  assert.equal(navigation.url(), `${cockpitUrl}/`)
  console.log("PASS the already-open tab redirected and Cockpit stayed reachable")

  await browser.clearCookies()
  await syncNow.click()
  await status.getByText("Signed out of Cockpit").waitFor()
  await navigation.goto(site("fresh.test"))
  assert.equal(navigation.url(), blockedUrl("fresh.test"))

  disconnectSync = true
  await syncNow.click()
  await status.getByText("Sync failed").waitFor()
  await navigation.goto(site("fresh.test"))
  assert.equal(navigation.url(), blockedUrl("fresh.test"))
  console.log("PASS HTTP 401 and a network failure preserved the active rules")

  disconnectSync = false
  await originInput.fill(site("fresh.test"))
  await popup.getByRole("button", { name: "Save", exact: true }).click()
  await status.getByText("Signed out of Cockpit").waitFor()
  await navigation.goto(site("fresh.test"))
  assert.equal(navigation.url(), `${site("fresh.test")}/`)
  await navigation.goto(cockpitUrl)
  assert.equal(navigation.url(), blockedUrl("cockpit.test"))
  console.log("PASS saving a new origin resynced and protected the new Cockpit host")

  console.log(`Blocked page: ${blockedScreenshot}`)
  console.log(`Popup: ${popupScreenshot}`)
} finally {
  try {
    await browser?.close()
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(profile, { force: true, recursive: true })
  }
}
