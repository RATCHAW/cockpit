import { useEffect, useState } from "react"

import { errorMessage, getSettings } from "./settings"

type SettingsState =
  | { state: "loading" }
  | { state: "ready"; settings: Awaited<ReturnType<typeof getSettings>> }
  | { state: "error"; message: string }

export function useSettings() {
  const [snapshot, setSnapshot] = useState<SettingsState>({ state: "loading" })

  useEffect(() => {
    let revision = 0

    function refresh() {
      const current = ++revision
      void getSettings().then(
        (settings) => {
          if (current === revision) setSnapshot({ state: "ready", settings })
        },
        (error: unknown) => {
          if (current === revision) setSnapshot({ state: "error", message: errorMessage(error) })
        },
      )
    }

    function onChange(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area === "local" && ("cockpitUrl" in changes || "syncStatus" in changes)) refresh()
    }

    chrome.storage.onChanged.addListener(onChange)
    refresh()
    return () => {
      revision++
      chrome.storage.onChanged.removeListener(onChange)
    }
  }, [])

  return snapshot
}
