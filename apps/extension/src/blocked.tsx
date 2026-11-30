import { Button } from "@cockpit/ui/components/button"
import { createRoot } from "react-dom/client"

import { useSettings } from "./use-settings"
import "./styles.css"

const domain = new URLSearchParams(location.search).get("domain") || "This site"

function Blocked() {
  const snapshot = useSettings()

  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <section className="grid w-full max-w-lg justify-items-start gap-6 rounded-xl bg-card p-6 sm:p-12">
        <div className="grid gap-3">
          <h1 className="font-display text-display-md leading-tight break-all">{domain}</h1>
          <p className="text-body-lg text-body">is blocked by Cockpit.</p>
        </div>
        {snapshot.state === "ready" && (
          <Button asChild>
            <a href={`${snapshot.settings.cockpitUrl}/blocker`}>Manage in Cockpit</a>
          </Button>
        )}
        {snapshot.state === "error" && (
          <p className="text-body-sm text-negative-darkest" role="alert">
            {snapshot.message}
          </p>
        )}
      </section>
    </main>
  )
}

const root = document.getElementById("root")
if (root) createRoot(root).render(<Blocked />)
