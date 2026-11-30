import assert from "node:assert/strict"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { createDb, schema } from "@cockpit/db"
import { ensureOwner } from "@cockpit/db/owner"
import { eq, inArray } from "drizzle-orm"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { hc, parseResponse } from "hono/client"

import type { AppType } from "../app"

const testUrl = process.env.BLOCKER_TEST_DATABASE_URL
const migrationsFolder = fileURLToPath(new URL("../../../../packages/db/drizzle", import.meta.url))
const emails = ["blocker-test@example.com", "blocker-other@example.com"]

test(
  "Blocker API stores normalized sites and serves the extension policy",
  { skip: !testUrl },
  async (t) => {
    assert.ok(testUrl)
    process.env.DATABASE_URL = testUrl
    process.env.BETTER_AUTH_SECRET = "blocker-test-secret-for-disposable-database-only"
    process.env.BETTER_AUTH_URL = "http://localhost:3000"
    process.env.WEB_URL = "http://localhost:5173"
    const db = createDb(testUrl)
    const { app } = await import("../app")
    const { db: serviceDb, runtime } = await import("../lib/services")
    const dispatch: typeof fetch = async (input, init) => app.request(new Request(input, init))

    try {
      await migrate(db, { migrationsFolder })
      await db.delete(schema.user).where(inArray(schema.user.email, emails))
      const owner = await ensureOwner(db, {
        email: emails[0]!,
        password: "disposable-test-password",
        name: "Blocker test",
      })
      const other = await ensureOwner(db, {
        email: emails[1]!,
        password: "disposable-test-password",
        name: "Other test",
      })
      const login = await app.request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          "x-real-ip": "127.0.0.44",
        },
        body: JSON.stringify({ email: owner.email, password: "disposable-test-password" }),
      })
      assert.equal(login.status, 200)
      const cookie = login.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ")
      assert.ok(cookie)
      const client = hc<AppType>("http://localhost:3000", {
        headers: { Cookie: cookie },
        fetch: dispatch,
      }).api
      const anonymous = hc<AppType>("http://localhost:3000", { fetch: dispatch }).api
      const [foreign] = await db
        .insert(schema.blockedSite)
        .values({ userId: other.id, domain: "youtube.com" })
        .returning()
      assert.ok(foreign)

      await t.test("requires authentication, including for the extension's sync", async () => {
        assert.equal((await anonymous.blocker.$get()).status, 401)
        assert.equal((await anonymous.blocker.sync.$post()).status, 401)
        assert.equal(
          (await anonymous.blocker.sites.$post({ json: { domain: "reddit.com" } })).status,
          401,
        )
      })

      await t.test("starts enabled and never synced when no settings exist", async () => {
        const state = await parseResponse(client.blocker.$get())
        assert.deepEqual(state, { enabled: true, lastSyncedAt: null, sites: [] })
      })

      await t.test("rejects input that is not a domain", async () => {
        for (const domain of ["", "   ", "not a domain", "localhost", "http://"]) {
          assert.equal((await client.blocker.sites.$post({ json: { domain } })).status, 422)
        }
      })

      const youtube = await parseResponse(
        client.blocker.sites.$post({ json: { domain: "  https://www.YouTube.com/watch?v=1 " } }),
      )

      await t.test("stores the normalized hostname", async () => {
        assert.equal(youtube.domain, "youtube.com")
        assert.equal(youtube.enabled, true)
        const [stored] = await db
          .select()
          .from(schema.blockedSite)
          .where(eq(schema.blockedSite.id, youtube.id))
        assert.equal(stored?.domain, "youtube.com")
        assert.equal(stored?.userId, owner.id)
      })

      await t.test(
        "rejects a duplicate once both inputs normalize to the same domain",
        async () => {
          const res = await client.blocker.sites.$post({ json: { domain: "youtube.com" } })
          assert.equal(res.status, 409)
          assert.deepEqual(await res.json(), { error: "youtube.com is already on your list." })
          const rows = await db
            .select()
            .from(schema.blockedSite)
            .where(eq(schema.blockedSite.userId, owner.id))
          assert.equal(rows.length, 1)
        },
      )

      const reddit = await parseResponse(
        client.blocker.sites.$post({ json: { domain: "old.reddit.com" } }),
      )
      const example = await parseResponse(
        client.blocker.sites.$post({ json: { domain: "example.org" } }),
      )

      await t.test("lists only the owner's sites, sorted by domain", async () => {
        const state = await parseResponse(client.blocker.$get())
        assert.deepEqual(
          state.sites.map((site) => site.domain),
          ["example.org", "old.reddit.com", "youtube.com"],
        )
        assert.ok(!state.sites.some((site) => site.id === foreign.id))
      })

      await t.test("cannot toggle or delete another owner's site", async () => {
        for (const id of [foreign.id, crypto.randomUUID()]) {
          const toggled = await client.blocker.sites[":id"].$patch({
            param: { id },
            json: { enabled: false },
          })
          assert.equal(toggled.status, 404)
          assert.equal((await client.blocker.sites[":id"].$delete({ param: { id } })).status, 404)
        }
        const [stored] = await db
          .select()
          .from(schema.blockedSite)
          .where(eq(schema.blockedSite.id, foreign.id))
        assert.equal(stored?.enabled, true)
      })

      await t.test("sync omits disabled sites and records the sync time", async () => {
        const paused = await parseResponse(
          client.blocker.sites[":id"].$patch({
            param: { id: reddit.id },
            json: { enabled: false },
          }),
        )
        assert.equal(paused.enabled, false)
        const policy = await parseResponse(client.blocker.sync.$post())
        assert.deepEqual(policy.domains, ["example.org", "youtube.com"])
        const state = await parseResponse(client.blocker.$get())
        assert.equal(state.lastSyncedAt, policy.syncedAt)
        assert.equal(state.sites.find((site) => site.id === reddit.id)?.enabled, false)
      })

      await t.test("sync returns nothing while blocking is off, and keeps it off", async () => {
        const before = await parseResponse(client.blocker.$get())
        const off = await parseResponse(client.blocker.$patch({ json: { enabled: false } }))
        assert.equal(off.enabled, false)
        assert.equal(off.lastSyncedAt, before.lastSyncedAt)
        const policy = await parseResponse(client.blocker.sync.$post())
        assert.deepEqual(policy.domains, [])
        const state = await parseResponse(client.blocker.$get())
        assert.equal(state.enabled, false)
        assert.equal(state.lastSyncedAt, policy.syncedAt)

        await parseResponse(client.blocker.$patch({ json: { enabled: true } }))
        const resumed = await parseResponse(client.blocker.sync.$post())
        assert.deepEqual(resumed.domains, ["example.org", "youtube.com"])
      })

      await t.test("deletes a site so the extension stops blocking it", async () => {
        assert.equal(
          (await client.blocker.sites[":id"].$delete({ param: { id: example.id } })).status,
          204,
        )
        assert.equal(
          (await client.blocker.sites[":id"].$delete({ param: { id: example.id } })).status,
          404,
        )
        const policy = await parseResponse(client.blocker.sync.$post())
        assert.deepEqual(policy.domains, ["youtube.com"])
      })
    } finally {
      await db.delete(schema.user).where(inArray(schema.user.email, emails))
      await runtime.dispose()
      await serviceDb.$client.end()
      await db.$client.end()
    }
  },
)
