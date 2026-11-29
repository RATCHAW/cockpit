import { schema } from "@cockpit/db"
import { createRoute, z } from "@hono/zod-openapi"
import { and, asc, eq } from "drizzle-orm"
import { Data, Effect } from "effect"

import { createRouter } from "../lib/hono"
import { requireAuth } from "../lib/middleware"
import { errorResponse, IdParamSchema, jsonContent, NotFoundError } from "../lib/openapi"
import { Db, runtime } from "../lib/services"
import { normalizeDomain, type BlockerPolicy } from "../shared/blocker"

class SiteTakenError extends Data.TaggedError("SiteTakenError")<{ domain: string }> {}

const DomainSchema = z
  .string()
  .max(2_048)
  .transform(normalizeDomain)
  .refine((domain): domain is string => domain !== null, {
    message: "Enter a domain like youtube.com",
  })
  .openapi({
    description: "A hostname or URL. Stored as the bare hostname, without www.",
    example: "https://www.youtube.com/watch?v=1",
  })

const EnabledSchema = z.object({ enabled: z.boolean() })
const SiteInputSchema = z.object({ domain: DomainSchema }).openapi("BlockedSiteInput")
const BlockedSiteSchema = z
  .object({
    id: z.uuid(),
    domain: z.string().openapi({ example: "youtube.com" }),
    enabled: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .openapi("BlockedSite")
const BlockerStateSchema = z
  .object({
    enabled: z.boolean(),
    lastSyncedAt: z.iso.datetime().nullable(),
    sites: z.array(BlockedSiteSchema),
  })
  .openapi("Blocker")
const BlockerPolicySchema = z
  .object({ domains: z.array(z.string()), syncedAt: z.iso.datetime() })
  .openapi("BlockerPolicy")

type SiteRow = typeof schema.blockedSite.$inferSelect

const toSite = (row: SiteRow) => ({
  id: row.id,
  domain: row.domain,
  enabled: row.enabled,
  createdAt: row.createdAt.toISOString(),
})

const ownedSite = (userId: string, id: string) =>
  and(eq(schema.blockedSite.userId, userId), eq(schema.blockedSite.id, id))

/** A missing settings row means blocking is on and the extension has never synced. */
const loadState = (userId: string) =>
  Db.use((db) =>
    db.query((db) =>
      Promise.all([
        db.select().from(schema.blockerSettings).where(eq(schema.blockerSettings.userId, userId)),
        db
          .select()
          .from(schema.blockedSite)
          .where(eq(schema.blockedSite.userId, userId))
          .orderBy(asc(schema.blockedSite.domain)),
      ]),
    ),
  ).pipe(
    Effect.map(([[settings], sites]) => ({
      enabled: settings?.enabled ?? true,
      lastSyncedAt: settings?.lastSyncedAt?.toISOString() ?? null,
      sites: sites.map(toSite),
    })),
  )

const siteNotFound = errorResponse("Site not found")

const getRoute = createRoute({
  method: "get",
  path: "/blocker",
  tags: ["Blocker"],
  summary: "Your blocked sites and blocker settings",
  description: "Sites are sorted by domain. `lastSyncedAt` is when the extension last checked in.",
  middleware: [requireAuth] as const,
  responses: {
    200: jsonContent(BlockerStateSchema, "Blocker settings and sites"),
    401: { description: "Not signed in" },
  },
})

const updateRoute = createRoute({
  method: "patch",
  path: "/blocker",
  tags: ["Blocker"],
  summary: "Turn blocking on or off",
  description: "Turning it off keeps your list but stops the extension blocking anything.",
  middleware: [requireAuth] as const,
  request: {
    body: {
      content: { "application/json": { schema: EnabledSchema.openapi("BlockerUpdate") } },
      required: true,
    },
  },
  responses: {
    200: jsonContent(BlockerStateSchema, "Updated blocker settings and sites"),
    401: { description: "Not signed in" },
  },
})

const addSiteRoute = createRoute({
  method: "post",
  path: "/blocker/sites",
  tags: ["Blocker"],
  summary: "Block a site",
  description:
    "Accepts a hostname or a full URL and stores the bare hostname, so `https://www.youtube.com/x` " +
    "becomes `youtube.com`. Blocking a domain also blocks its subdomains.",
  middleware: [requireAuth] as const,
  request: {
    body: { content: { "application/json": { schema: SiteInputSchema } }, required: true },
  },
  responses: {
    201: jsonContent(BlockedSiteSchema, "The blocked site"),
    401: { description: "Not signed in" },
    409: errorResponse("That domain is already on your list"),
  },
})

const updateSiteRoute = createRoute({
  method: "patch",
  path: "/blocker/sites/{id}",
  tags: ["Blocker"],
  summary: "Pause or resume blocking one site",
  middleware: [requireAuth] as const,
  request: {
    params: IdParamSchema,
    body: {
      content: { "application/json": { schema: EnabledSchema.openapi("BlockedSiteUpdate") } },
      required: true,
    },
  },
  responses: {
    200: jsonContent(BlockedSiteSchema, "The updated site"),
    401: { description: "Not signed in" },
    404: siteNotFound,
  },
})

const deleteSiteRoute = createRoute({
  method: "delete",
  path: "/blocker/sites/{id}",
  tags: ["Blocker"],
  summary: "Remove a site from your list",
  middleware: [requireAuth] as const,
  request: { params: IdParamSchema },
  responses: {
    204: { description: "Removed" },
    401: { description: "Not signed in" },
    404: siteNotFound,
  },
})

const syncRoute = createRoute({
  method: "post",
  path: "/blocker/sync",
  tags: ["Blocker"],
  summary: "Fetch the policy the extension enforces",
  description:
    "Called by the Chrome extension. Returns every enabled site, or nothing when blocking is " +
    "off, and records the sync time shown on the blocker page.",
  middleware: [requireAuth] as const,
  responses: {
    200: jsonContent(BlockerPolicySchema, "Domains to block right now"),
    401: { description: "Not signed in" },
  },
})

export const blockerRoutes = createRouter()
  .openapi(getRoute, async (c) => {
    return c.json(await runtime.runPromise(loadState(c.get("user").id)), 200)
  })
  .openapi(updateRoute, async (c) => {
    const userId = c.get("user").id
    const { enabled } = c.req.valid("json")
    const state = await runtime.runPromise(
      Db.use((db) =>
        db.query((db) =>
          db
            .insert(schema.blockerSettings)
            .values({ userId, enabled })
            .onConflictDoUpdate({ target: schema.blockerSettings.userId, set: { enabled } }),
        ),
      ).pipe(Effect.andThen(loadState(userId))),
    )
    return c.json(state, 200)
  })
  .openapi(addSiteRoute, (c) => {
    const userId = c.get("user").id
    const { domain } = c.req.valid("json")
    return runtime.runPromise(
      Db.use((db) =>
        db.query((db) =>
          db
            .insert(schema.blockedSite)
            .values({ userId, domain })
            .onConflictDoNothing()
            .returning(),
        ),
      ).pipe(
        Effect.flatMap(([row]) =>
          row ? Effect.succeed(row) : Effect.fail(new SiteTakenError({ domain })),
        ),
        Effect.map((row) => c.json(toSite(row), 201)),
        Effect.catchTag("SiteTakenError", (e) =>
          Effect.succeed(c.json({ error: `${e.domain} is already on your list.` }, 409)),
        ),
      ),
    )
  })
  .openapi(updateSiteRoute, (c) => {
    const userId = c.get("user").id
    const { id } = c.req.valid("param")
    const { enabled } = c.req.valid("json")
    return runtime.runPromise(
      Db.use((db) =>
        db.query((db) =>
          db.update(schema.blockedSite).set({ enabled }).where(ownedSite(userId, id)).returning(),
        ),
      ).pipe(
        Effect.flatMap(([row]) =>
          row ? Effect.succeed(row) : Effect.fail(new NotFoundError({ entity: "blocked site" })),
        ),
        Effect.map((row) => c.json(toSite(row), 200)),
        Effect.catchTag("NotFoundError", () =>
          Effect.succeed(c.json({ error: "Site not found" }, 404)),
        ),
      ),
    )
  })
  .openapi(deleteSiteRoute, async (c) => {
    const userId = c.get("user").id
    const { id } = c.req.valid("param")
    const deleted = await runtime.runPromise(
      Db.use((db) =>
        db.query((db) =>
          db
            .delete(schema.blockedSite)
            .where(ownedSite(userId, id))
            .returning({ id: schema.blockedSite.id }),
        ),
      ),
    )
    return deleted.length > 0 ? c.body(null, 204) : c.json({ error: "Site not found" }, 404)
  })
  .openapi(syncRoute, async (c) => {
    const userId = c.get("user").id
    const now = new Date()
    const policy: BlockerPolicy = await runtime.runPromise(
      Db.use((db) =>
        db.query(async (db) => {
          const [settings] = await db
            .insert(schema.blockerSettings)
            .values({ userId, lastSyncedAt: now })
            .onConflictDoUpdate({
              target: schema.blockerSettings.userId,
              set: { lastSyncedAt: now },
            })
            .returning({ enabled: schema.blockerSettings.enabled })
          const sites = settings?.enabled
            ? await db
                .select({ domain: schema.blockedSite.domain })
                .from(schema.blockedSite)
                .where(
                  and(eq(schema.blockedSite.userId, userId), eq(schema.blockedSite.enabled, true)),
                )
                .orderBy(asc(schema.blockedSite.domain))
            : []
          return { domains: sites.map((site) => site.domain), syncedAt: now.toISOString() }
        }),
      ),
    )
    return c.json(policy, 200)
  })
