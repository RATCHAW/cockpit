import assert from "node:assert/strict"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { createDb, schema } from "@cockpit/db"
import { ensureOwner } from "@cockpit/db/owner"
import { eq } from "drizzle-orm"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { hc, parseResponse } from "hono/client"

import type { AppType } from "../app"
import { addDays, today } from "../lib/dates"
import { WEEKDAYS } from "../shared/projects"

const testUrl = process.env.HABITS_TEST_DATABASE_URL
const migrationsFolder = fileURLToPath(new URL("../../../../packages/db/drizzle", import.meta.url))
const email = "habits-test@example.com"
const password = "disposable-test-password"

const weekday = (date: string) => WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!

test("Habit schedules and timed check-ins", { skip: !testUrl }, async (t) => {
  assert.ok(testUrl)
  process.env.DATABASE_URL = testUrl
  process.env.BETTER_AUTH_SECRET = "habits-test-secret-for-disposable-database-only"
  process.env.BETTER_AUTH_URL = "http://localhost:3000"
  process.env.WEB_URL = "http://localhost:5173"
  const db = createDb(testUrl)
  const { app } = await import("../app")
  const { db: serviceDb, runtime } = await import("../lib/services")
  const dispatch: typeof fetch = async (input, init) => app.request(new Request(input, init))

  try {
    await migrate(db, { migrationsFolder })
    const owner = await ensureOwner(db, { email, password, name: "Habits test" })
    const login = await app.request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        "x-real-ip": "127.0.0.45",
      },
      body: JSON.stringify({ email: owner.email, password }),
    })
    assert.equal(login.status, 200)
    const cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ")
    const client = hc<AppType>("http://localhost:3000", {
      headers: { Cookie: cookie },
      fetch: dispatch,
    }).api

    const project = await parseResponse(
      client.projects.$post({ json: { name: "Run a marathon", emoji: "🏃" } }),
    )
    const now = today()
    const previous = addDays(now, -2)
    const days = [weekday(now), weekday(previous)].sort((a, b) => a - b)
    const base = { projectId: project.id, name: "Training run", cadence: "daily" } as const
    type HabitInput = Parameters<typeof client.habits.$post>[0]["json"]

    await t.test(
      "rejects empty days, duplicate days, invalid times, and invalid durations",
      async () => {
        const invalidSchedules: Partial<HabitInput>[] = [
          { days: [] },
          { days: [3, 3] },
          { time: "25:00" },
          { durationMinutes: 3 },
        ]
        for (const invalid of invalidSchedules) {
          const response = await client.habits.$post({ json: { ...base, ...invalid } })
          assert.equal(response.status, 422)
        }
      },
    )

    const habit = await parseResponse(
      client.habits.$post({
        json: { ...base, target: 3, days: [...days].reverse(), time: "06:30", durationMinutes: 45 },
      }),
    )

    await t.test(
      "creates a daily habit with sorted weekdays, wall-clock time, and target one",
      async () => {
        assert.deepEqual(
          {
            days: habit.days,
            time: habit.time,
            durationMinutes: habit.durationMinutes,
            target: habit.target,
          },
          { days, time: "06:30", durationMinutes: 45, target: 1 },
        )
        const [stored] = await db.select().from(schema.habit).where(eq(schema.habit.id, habit.id))
        assert.deepEqual(stored?.days, days)
      },
    )

    const checkin = client.habits[":id"].checkins[":date"]
    const readHabit = async () => {
      const list = await parseResponse(client.projects.$get({ query: { today: now } }))
      const result = list.items
        .find((item) => item.id === project.id)
        ?.habits.find((h) => h.id === habit.id)
      assert.ok(result)
      return result
    }

    await t.test(
      "keeps the first live check-in time and leaves backfilled check-ins untimed",
      async () => {
        const param = { id: habit.id, date: now }
        assert.equal((await checkin.$put({ param, query: { at: "06:50:00" } })).status, 422)
        assert.equal((await checkin.$put({ param, query: { at: "06:50" } })).status, 204)
        assert.equal((await checkin.$put({ param, query: { at: "10:00" } })).status, 204)
        assert.equal(
          (await checkin.$put({ param: { ...param, date: previous }, query: {} })).status,
          204,
        )
        const older = addDays(now, -4)
        assert.equal(
          (await checkin.$put({ param: { ...param, date: older }, query: { at: "06:30" } })).status,
          204,
        )

        const rows = await db
          .select()
          .from(schema.habitCheckin)
          .where(eq(schema.habitCheckin.habitId, habit.id))
        assert.deepEqual(Object.fromEntries(rows.map(({ date, time }) => [date, time])), {
          [now]: "06:50:00",
          [previous]: null,
          [older]: null,
        })
      },
    )

    await t.test(
      "lists the schedule, the on-time result, and a streak across an unscheduled day",
      async () => {
        const result = await readHabit()
        assert.deepEqual(
          { days: result.days, time: result.time, durationMinutes: result.durationMinutes },
          { days, time: "06:30", durationMinutes: 45 },
        )
        assert.deepEqual(result.checkins, [addDays(now, -4), previous, now])
        assert.deepEqual(result.onTime, { hits: 1, of: 1 })
        assert.equal(result.streak, 2)
      },
    )

    await t.test("partial updates normalize against the stored cadence and time", async () => {
      const patch = (json: Parameters<(typeof client.habits)[":id"]["$patch"]>[0]["json"]) =>
        parseResponse(client.habits[":id"].$patch({ param: { id: habit.id }, json }))

      assert.equal((await patch({ target: 3 })).target, 1)
      assert.deepEqual((await patch({ cadence: "weekly", target: 3 })).days, WEEKDAYS)
      assert.deepEqual((await patch({ days: [3] })).days, WEEKDAYS)
      assert.equal((await patch({ time: null })).durationMinutes, null)
      assert.equal((await patch({ durationMinutes: 60 })).durationMinutes, null)
      assert.equal((await readHabit()).onTime, null)
    })

    await t.test("defaults to every day and anytime when the schedule is omitted", async () => {
      const anytime = await parseResponse(client.habits.$post({ json: base }))
      assert.deepEqual(anytime.days, WEEKDAYS)
      assert.equal(anytime.time, null)
      assert.equal(anytime.durationMinutes, null)
    })
  } finally {
    await db.delete(schema.user).where(eq(schema.user.email, email))
    await runtime.dispose()
    await serviceDb.$client.end()
    await db.$client.end()
  }
})
