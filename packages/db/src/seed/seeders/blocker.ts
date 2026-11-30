import { eq } from "drizzle-orm"
import { seed } from "drizzle-seed"

import { blockedSite } from "../../schema"
import type { Database } from "../../index"
import type { Seeder } from "../types"

const seedSites = (db: Database, userId: string, domains: string[], enabled: boolean, n: number) =>
  seed(db, { blockedSite }, { seed: n }).refine((f) => ({
    blockedSite: {
      count: domains.length,
      columns: {
        // drizzle-seed's own UUIDs skip the RFC variant bits, so the API's z.uuid() rejects them.
        id: f.valuesFromArray({
          values: domains.map(() => crypto.randomUUID()),
          isUnique: true,
        }),
        userId: f.default({ defaultValue: userId }),
        domain: f.valuesFromArray({ values: domains, isUnique: true }),
        enabled: f.default({ defaultValue: enabled }),
        createdAt: f.default({ defaultValue: new Date() }),
      },
    },
  }))

export const blockerSeeder: Seeder = {
  name: "blocker",
  run: async ({ db, admin }) => {
    const [existing] = await db
      .select({ id: blockedSite.id })
      .from(blockedSite)
      .where(eq(blockedSite.userId, admin.id))
      .limit(1)
    if (existing) return

    await seedSites(db, admin.id, ["youtube.com", "reddit.com"], true, 42)
    await seedSites(db, admin.id, ["x.com"], false, 43)
  },
}
