import { Button } from "@cockpit/ui/components/button"
import { Input } from "@cockpit/ui/components/input"
import { useEffect, useState, type FormEvent } from "react"
import { createRoot } from "react-dom/client"

import {
  errorMessage,
  parseCockpitOrigin,
  SYNC_NOW,
  type SyncReply,
  type SyncStatus,
} from "./settings"
import { useSettings } from "./use-settings"
import "./styles.css"

const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

function LastSync({ at }: { at: string }) {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])

  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000))
  let label = "just now"
  if (minutes >= 1440) label = relativeTime.format(-Math.floor(minutes / 1440), "day")
  else if (minutes >= 60) label = relativeTime.format(-Math.floor(minutes / 60), "hour")
  else if (minutes >= 1) label = relativeTime.format(-minutes, "minute")

  return <time dateTime={at}>{label}</time>
}

function Status({ status }: { status: SyncStatus }) {
  switch (status.state) {
    case "never":
      return <p className="font-semibold">Waiting for first sync</p>
    case "synced": {
      const count = status.domains.length
      return (
        <>
          <p className="font-semibold text-positive-deep">
            {count} {count === 1 ? "site" : "sites"} blocked
          </p>
          <p className="text-body-sm text-body">
            Synced <LastSync at={status.at} />
          </p>
        </>
      )
    }
    case "signed-out":
      return <p className="font-semibold">Signed out of Cockpit</p>
    case "unreachable":
      return (
        <>
          <p className="font-semibold text-negative-darkest">Sync failed</p>
          <p className="text-body-sm break-words text-body">{status.message}</p>
        </>
      )
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

function OriginForm({ cockpitUrl }: { cockpitUrl: string }) {
  const [input, setInput] = useState(cockpitUrl)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const origin = parseCockpitOrigin(input)
    if (!origin) {
      setError("Enter an HTTP or HTTPS origin without a path, query, or fragment.")
      return
    }

    setError("")
    setSaving(true)
    try {
      if (origin !== cockpitUrl) await chrome.storage.local.set({ cockpitUrl: origin })
      setInput(origin)
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="grid gap-2" onSubmit={save}>
      <label htmlFor="cockpit-url" className="text-body-sm font-semibold">
        Cockpit URL
      </label>
      <div className="flex gap-2">
        <Input
          id="cockpit-url"
          className="px-3 text-sm"
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
          disabled={saving}
          value={input}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "cockpit-url-error" : undefined}
          onChange={(event) => {
            setInput(event.target.value)
            setError("")
          }}
        />
        <Button type="submit" variant="outline" className="px-4" disabled={saving}>
          Save
        </Button>
      </div>
      {error && (
        <p className="text-caption text-negative-darkest" id="cockpit-url-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}

function Popup() {
  const snapshot = useSettings()
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState("")

  async function syncNow() {
    setSyncing(true)
    setSyncError("")
    try {
      const reply: SyncReply = await chrome.runtime.sendMessage(SYNC_NOW)
      if (!reply.ok) setSyncError(reply.message)
    } catch (error) {
      setSyncError(errorMessage(error))
    } finally {
      setSyncing(false)
    }
  }

  return (
    <main className="grid w-[360px] gap-4 p-4">
      <h1 className="px-2 font-display text-display-xs font-extrabold">Cockpit Blocker</h1>
      {snapshot.state === "loading" && <p className="px-2 text-body-sm">Loading settings…</p>}
      {snapshot.state === "error" && (
        <p className="px-2 text-body-sm text-negative-darkest" role="alert">
          {snapshot.message}
        </p>
      )}
      {snapshot.state === "ready" && (
        <div className="grid gap-5 rounded-xl bg-card p-6">
          <div role="status">
            <Status status={snapshot.settings.syncStatus} />
          </div>
          <div className="grid gap-2">
            {snapshot.settings.syncStatus.state === "signed-out" && (
              <Button asChild>
                <a href={snapshot.settings.cockpitUrl} target="_blank" rel="noreferrer">
                  Sign in to Cockpit
                </a>
              </Button>
            )}
            <Button
              type="button"
              variant={snapshot.settings.syncStatus.state === "signed-out" ? "outline" : "default"}
              disabled={syncing}
              onClick={syncNow}
            >
              {syncing ? "Syncing…" : "Sync now"}
            </Button>
            {syncError && (
              <p className="text-body-sm text-negative-darkest" role="alert">
                {syncError}
              </p>
            )}
          </div>
          <div className="grid gap-4 border-t pt-4">
            <OriginForm
              key={snapshot.settings.cockpitUrl}
              cockpitUrl={snapshot.settings.cockpitUrl}
            />
            <Button asChild size="sm" variant="link" className="justify-self-start px-0">
              <a href={`${snapshot.settings.cockpitUrl}/blocker`} target="_blank" rel="noreferrer">
                Manage block list
              </a>
            </Button>
          </div>
        </div>
      )}
    </main>
  )
}

const root = document.getElementById("root")
if (root) createRoot(root).render(<Popup />)
