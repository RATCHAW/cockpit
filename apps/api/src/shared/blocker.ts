/**
 * Turns user input ("https://www.YouTube.com/watch?v=1", "reddit.com") into the hostname the
 * extension matches, subdomains included. Returns null when the input is not a hostname.
 */
export function normalizeDomain(input: string): string | null {
  const trimmed = input.trim().toLowerCase()
  if (!trimmed) return null
  let hostname: string
  try {
    hostname = new URL(trimmed.includes("://") ? trimmed : `http://${trimmed}`).hostname
  } catch {
    return null
  }
  hostname = hostname.replace(/^www\./, "").replace(/\.$/, "")
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(hostname)) return null
  return hostname
}

/** What `POST /api/blocker/sync` returns: the domains the extension should block right now. */
export type BlockerPolicy = {
  /** Already filtered: empty when blocking is off, otherwise every enabled site. */
  domains: string[]
  syncedAt: string
}

/**
 * Every mutating blocker route lives under this path. The extension watches the Cockpit tab's
 * requests to it and resyncs at once instead of waiting for its next poll.
 */
export const BLOCKER_API_PREFIX = "/api/blocker"
