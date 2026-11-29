import { queryOptions } from "@tanstack/react-query"
import { parseResponse, type InferResponseType } from "hono/client"

import { api } from "./api"

export type Blocker = InferResponseType<typeof api.blocker.$get, 200>
export type BlockedSite = Blocker["sites"][number]

export const blockerQueryOptions = queryOptions({
  queryKey: ["blocker"],
  queryFn: () => parseResponse(api.blocker.$get()),
  // Keeps the extension status line current while the page is open.
  refetchInterval: 30_000,
})

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })

const units = [
  { unit: "day", ms: 86_400_000 },
  { unit: "hour", ms: 3_600_000 },
  { unit: "minute", ms: 60_000 },
] as const

export function syncedAgo(iso: string, now: number) {
  const elapsed = now - new Date(iso).getTime()
  const match = units.find(({ ms }) => elapsed >= ms)
  return match ? relative.format(-Math.floor(elapsed / match.ms), match.unit) : "just now"
}
