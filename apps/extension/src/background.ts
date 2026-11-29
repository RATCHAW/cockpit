import { BLOCKER_API_PREFIX, normalizeDomain, type BlockerPolicy } from "@cockpit/api/blocker"
import { z } from "zod"

import { errorMessage, getSettings, SYNC_NOW, type SyncReply, type SyncStatus } from "./settings"

const SYNC_ALARM = "blocker-sync"
const policySchema = z.object({
  domains: z.array(z.string().refine((domain) => normalizeDomain(domain) === domain)),
  syncedAt: z.iso.datetime({ offset: true }),
}) satisfies z.ZodType<BlockerPolicy>

let syncQueue = Promise.resolve()

function sync() {
  const pending = syncQueue.then(syncPolicy)
  syncQueue = pending.catch((error: unknown) => console.error("Cockpit sync failed", error))
  return pending
}

async function syncPolicy() {
  const { cockpitUrl } = await getSettings()
  const cockpitHost = new URL(cockpitUrl).hostname.replace(/\.$/, "")
  let syncStatus: SyncStatus

  try {
    const rules = await chrome.declarativeNetRequest.getDynamicRules()
    // Keep the new Cockpit host accessible even if its first sync fails.
    if (rules.some(({ condition }) => condition.excludedRequestDomains?.[0] !== cockpitHost)) {
      await replaceRules(
        rules,
        rules.map((rule) => ({
          ...rule,
          condition: { ...rule.condition, excludedRequestDomains: [cockpitHost] },
        })),
      )
    }

    const response = await fetch(`${cockpitUrl}${BLOCKER_API_PREFIX}/sync`, {
      method: "POST",
      credentials: "include",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    })

    if (response.status === 401) {
      syncStatus = { state: "signed-out", at: new Date().toISOString() }
    } else {
      if (response.status !== 200) throw new Error(`Cockpit returned HTTP ${response.status}.`)

      const policy = policySchema.safeParse(await response.json())
      if (!policy.success) throw new Error("Cockpit returned an invalid blocker policy.")
      if ((await getSettings()).cockpitUrl !== cockpitUrl) return

      const domains = [...new Set(policy.data.domains)].sort((a, b) => b.length - a.length)
      await replaceRules(
        rules,
        domains.map((domain, index) => ({
          id: index + 1,
          priority: domains.length - index,
          action: {
            type: chrome.declarativeNetRequest.RuleActionType.REDIRECT,
            redirect: { extensionPath: blockedPath(domain) },
          },
          condition: {
            requestDomains: [domain],
            excludedRequestDomains: [cockpitHost],
            resourceTypes: [chrome.declarativeNetRequest.ResourceType.MAIN_FRAME],
          },
        })),
      )
      await redirectOpenTabs(domains, cockpitHost)
      syncStatus = { state: "synced", at: policy.data.syncedAt, domains }
    }
  } catch (error) {
    syncStatus = {
      state: "unreachable",
      at: new Date().toISOString(),
      message: errorMessage(error),
    }
  }

  if ((await getSettings()).cockpitUrl === cockpitUrl) {
    await chrome.storage.local.set({ syncStatus })
  }
}

async function replaceRules(
  oldRules: chrome.declarativeNetRequest.Rule[],
  newRules: chrome.declarativeNetRequest.Rule[],
) {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: oldRules.map(({ id }) => id),
    addRules: newRules,
  })
}

function blockedPath(domain: string) {
  return `/blocked.html?domain=${encodeURIComponent(domain)}`
}

function matchesDomain(hostname: string, domain: string) {
  return hostname === domain || hostname.endsWith(`.${domain}`)
}

async function redirectOpenTabs(domains: string[], cockpitHost: string) {
  if (domains.length === 0) return

  const tabs = await chrome.tabs.query({})
  await Promise.allSettled(
    tabs.map(async ({ id, url, pendingUrl }) => {
      const target = URL.parse(pendingUrl ?? url ?? "")
      if (id === undefined || !target || !["http:", "https:"].includes(target.protocol)) return

      const hostname = target.hostname.replace(/\.$/, "")
      if (matchesDomain(hostname, cockpitHost)) return

      const domain = domains.find((domain) => matchesDomain(hostname, domain))
      if (domain) await chrome.tabs.update(id, { url: chrome.runtime.getURL(blockedPath(domain)) })
    }),
  )
}

function start() {
  void chrome.alarms
    .create(SYNC_ALARM, { periodInMinutes: 1 })
    .catch((error: unknown) => console.error("Cockpit could not schedule sync", error))
  void sync()
}

chrome.runtime.onInstalled.addListener(start)
chrome.runtime.onStartup.addListener(start)

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === SYNC_ALARM) void sync()
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "cockpitUrl" in changes) void sync()
})

chrome.runtime.onMessage.addListener(
  (message: unknown, _sender, sendResponse: (reply: SyncReply) => void) => {
    if (message !== SYNC_NOW) return
    void sync().then(
      () => sendResponse({ ok: true }),
      (error: unknown) => sendResponse({ ok: false, message: errorMessage(error) }),
    )
    return true
  },
)

chrome.webRequest.onCompleted.addListener(
  ({ tabId, method, statusCode, url }) => {
    if (tabId < 0 || method === "GET" || statusCode >= 400) return

    const { origin, pathname } = new URL(url)
    if (pathname !== BLOCKER_API_PREFIX && !pathname.startsWith(`${BLOCKER_API_PREFIX}/`)) return

    void getSettings()
      .then(({ cockpitUrl }) => {
        if (origin === cockpitUrl) void sync()
      })
      .catch((error: unknown) => console.error("Cockpit could not check the request origin", error))
  },
  { urls: [`*://*${BLOCKER_API_PREFIX}*`] },
)
