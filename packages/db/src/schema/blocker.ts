import { boolean, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"

import { user } from "./auth"

/** A hostname the Chrome extension blocks, subdomains included. Stored normalized. */
export const blockedSite = pgTable(
  "blocked_site",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    domain: text().notNull(),
    enabled: boolean().notNull().default(true),
    createdAt: timestamp().defaultNow().notNull(),
  },
  (t) => [unique().on(t.userId, t.domain)],
)

/** One row per user. A missing row means blocking is on and no extension has synced yet. */
export const blockerSettings = pgTable("blocker_settings", {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  enabled: boolean().notNull().default(true),
  lastSyncedAt: timestamp(),
})
