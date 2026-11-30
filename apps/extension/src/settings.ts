import { z } from "zod"

const at = z.iso.datetime({ offset: true })
const syncStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("never") }),
  z.object({ state: z.literal("synced"), at, domains: z.array(z.string()) }),
  z.object({ state: z.literal("signed-out"), at }),
  z.object({ state: z.literal("unreachable"), at, message: z.string() }),
])

export type SyncStatus = z.infer<typeof syncStatusSchema>

const defaultCockpitUrl =
  parseCockpitOrigin(import.meta.env.VITE_COCKPIT_URL ?? "http://localhost:5173") ??
  "http://localhost:5173"

export const SYNC_NOW = "sync-now"

export type SyncReply = { ok: true } | { ok: false; message: string }

export function parseCockpitOrigin(input: unknown): string | null {
  if (typeof input !== "string") return null

  const value = input.trim()
  if (!/^https?:\/\/[^/?#\\\s]+\/?$/i.test(value)) return null

  const url = URL.parse(value)
  return url && url.href === url.origin + "/" ? url.origin : null
}

export async function getSettings(): Promise<{ cockpitUrl: string; syncStatus: SyncStatus }> {
  const { cockpitUrl, syncStatus } = await chrome.storage.local.get(["cockpitUrl", "syncStatus"])
  return {
    cockpitUrl: parseCockpitOrigin(cockpitUrl) ?? defaultCockpitUrl,
    syncStatus: syncStatusSchema.safeParse(syncStatus).data ?? { state: "never" },
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
