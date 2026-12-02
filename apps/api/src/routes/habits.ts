import { schema } from "@cockpit/db"
import { createRoute, z, type Hook } from "@hono/zod-openapi"
import { and, eq } from "drizzle-orm"
import { Effect } from "effect"

import { daysBetween, today } from "../lib/dates"
import { createRouter, type AppEnv } from "../lib/hono"
import { requireAuth } from "../lib/middleware"
import {
  errorResponse,
  ErrorSchema,
  IdParamSchema,
  IsoDateSchema,
  jsonContent,
  NotFoundError,
} from "../lib/openapi"
import { assertOwnedProject } from "../lib/project-ownership"
import {
  HabitCadenceSchema,
  HabitRecordSchema,
  HabitScheduleSchema,
  isPlausibleDay,
  normalizeHabitSchedule,
  TimeOfDaySchema,
  toHabitRecord,
} from "../lib/projects"
import { Db, runtime } from "../lib/services"
import { WEEKDAYS } from "../shared/projects"

const NameSchema = z.string().trim().min(1).max(80).openapi({ example: "Send one proposal" })
/** Days per week. Ignored (stored as 1) for daily habits. */
const TargetSchema = z.number().int().min(1).max(7)

const HabitInputSchema = HabitScheduleSchema.partial()
  .extend({
    projectId: z.uuid(),
    name: NameSchema,
    cadence: HabitCadenceSchema,
    target: TargetSchema.default(1),
  })
  .openapi("HabitInput")

const HabitUpdateSchema = HabitScheduleSchema.extend({
  name: NameSchema,
  cadence: HabitCadenceSchema,
  target: TargetSchema,
})
  .partial()
  .openapi("HabitUpdate")

const CheckinParamSchema = IdParamSchema.extend({ date: IsoDateSchema })
const CheckinQuerySchema = z.object({
  at: TimeOfDaySchema.optional().openapi({ description: "Local time of a live check-in (HH:MM)" }),
})

const InvalidRequestSchema = ErrorSchema.extend({ issues: z.array(z.unknown()) })
const invalidRequest = jsonContent(InvalidRequestSchema, "Invalid request")
const validateHabit: Hook<unknown, AppEnv, string, Response | undefined> = (result, c) => {
  if (!result.success) return c.json({ error: "Invalid request", issues: result.error.issues }, 400)
}

const notFound = errorResponse("Habit not found")

const createHabitRoute = createRoute({
  method: "post",
  path: "/habits",
  tags: ["Projects"],
  summary: "Add a habit to a project",
  description: "Something to do on set weekdays, or a number of days each week.",
  middleware: [requireAuth] as const,
  request: {
    body: { content: { "application/json": { schema: HabitInputSchema } }, required: true },
  },
  responses: {
    201: jsonContent(HabitRecordSchema, "The created habit"),
    400: invalidRequest,
    401: { description: "Not signed in" },
    404: errorResponse("Project not found"),
  },
})

const updateRoute = createRoute({
  method: "patch",
  path: "/habits/{id}",
  tags: ["Projects"],
  summary: "Update a habit",
  middleware: [requireAuth] as const,
  request: {
    params: IdParamSchema,
    body: { content: { "application/json": { schema: HabitUpdateSchema } }, required: true },
  },
  responses: {
    200: jsonContent(HabitRecordSchema, "The updated habit"),
    400: invalidRequest,
    401: { description: "Not signed in" },
    404: notFound,
  },
})

const deleteRoute = createRoute({
  method: "delete",
  path: "/habits/{id}",
  tags: ["Projects"],
  summary: "Delete a habit",
  description: "Deletes the habit and its check-in history.",
  middleware: [requireAuth] as const,
  request: { params: IdParamSchema },
  responses: {
    204: { description: "Deleted" },
    401: { description: "Not signed in" },
    404: notFound,
  },
})

const checkInRoute = createRoute({
  method: "put",
  path: "/habits/{id}/checkins/{date}",
  tags: ["Projects"],
  summary: "Mark a habit done for a day",
  description:
    "Send at=HH:MM for a live check-in on your local date. Omit it when filling in past days. " +
    "A repeated PUT for the same date keeps the first recorded time. Days after tomorrow are rejected.",
  middleware: [requireAuth] as const,
  request: { params: CheckinParamSchema, query: CheckinQuerySchema },
  responses: {
    204: { description: "Checked in" },
    400: invalidRequest,
    401: { description: "Not signed in" },
    404: notFound,
    422: errorResponse("Date is in the future"),
  },
})

const undoCheckInRoute = createRoute({
  method: "delete",
  path: "/habits/{id}/checkins/{date}",
  tags: ["Projects"],
  summary: "Unmark a habit for a day",
  description: "Idempotent.",
  middleware: [requireAuth] as const,
  request: { params: CheckinParamSchema },
  responses: {
    204: { description: "Check-in removed" },
    401: { description: "Not signed in" },
    404: notFound,
  },
})

const owned = (userId: string, id: string) =>
  and(eq(schema.habit.id, id), eq(schema.habit.userId, userId))

const assertOwnedHabit = (userId: string, id: string) =>
  Db.use((db) =>
    db.query((db) =>
      db.select({ id: schema.habit.id }).from(schema.habit).where(owned(userId, id)),
    ),
  ).pipe(
    Effect.flatMap(([row]) =>
      row ? Effect.void : Effect.fail(new NotFoundError({ entity: "habit" })),
    ),
  )

export const habitRoutes = createRouter()
  .openapi(
    createHabitRoute,
    (c) => {
      const user = c.get("user")
      const {
        name,
        projectId,
        cadence,
        target,
        days = [...WEEKDAYS],
        time = null,
        durationMinutes = null,
      } = c.req.valid("json")
      const schedule = normalizeHabitSchedule({ cadence, target, days, time, durationMinutes })

      const program = assertOwnedProject(user.id, projectId).pipe(
        Effect.andThen(
          Db.use((db) =>
            db.query((db) =>
              db
                .insert(schema.habit)
                .values({ ...schedule, name, projectId, userId: user.id })
                .returning(),
            ),
          ),
        ),
      )

      return runtime.runPromise(
        program.pipe(
          Effect.map(([row]) => c.json(toHabitRecord(row!), 201)),
          Effect.catchTag("NotFoundError", () =>
            Effect.succeed(c.json({ error: "Project not found" }, 404)),
          ),
        ),
      )
    },
    (result, c) => validateHabit(result, c),
  )
  .openapi(
    updateRoute,
    (c) => {
      const user = c.get("user")
      const { id } = c.req.valid("param")
      const input = c.req.valid("json")

      const program = Db.use((db) =>
        db.query((db) =>
          db.transaction(async (tx) => {
            // Normalize against the latest schedule, including concurrent partial updates.
            const [current] = await tx
              .select()
              .from(schema.habit)
              .where(owned(user.id, id))
              .for("update")
            if (!current) return []

            const schedule = normalizeHabitSchedule({ ...toHabitRecord(current), ...input })
            return tx
              .update(schema.habit)
              .set({ ...schedule, name: input.name })
              .where(owned(user.id, id))
              .returning()
          }),
        ),
      ).pipe(
        Effect.flatMap(([row]) =>
          row ? Effect.succeed(row) : Effect.fail(new NotFoundError({ entity: "habit" })),
        ),
      )

      return runtime.runPromise(
        program.pipe(
          Effect.map((row) => c.json(toHabitRecord(row), 200)),
          Effect.catchTag("NotFoundError", () =>
            Effect.succeed(c.json({ error: "Habit not found" }, 404)),
          ),
        ),
      )
    },
    (result, c) => validateHabit(result, c),
  )
  .openapi(deleteRoute, async (c) => {
    const user = c.get("user")
    const { id } = c.req.valid("param")
    const deleted = await runtime.runPromise(
      Db.use((db) =>
        db.query((db) =>
          db.delete(schema.habit).where(owned(user.id, id)).returning({ id: schema.habit.id }),
        ),
      ),
    )
    return deleted.length > 0 ? c.body(null, 204) : c.json({ error: "Habit not found" }, 404)
  })
  .openapi(
    checkInRoute,
    (c) => {
      const user = c.get("user")
      const { id, date } = c.req.valid("param")
      const { at } = c.req.valid("query")
      if (!isPlausibleDay(date)) {
        return c.json({ error: "You can't check in for a day that hasn't happened yet" }, 422)
      }

      // The client signals a live check-in with `at`. Either adjacent UTC date can be local today.
      const time = daysBetween(today(), date) >= -1 ? (at ?? null) : null
      const program = assertOwnedHabit(user.id, id).pipe(
        Effect.andThen(
          Db.use((db) =>
            db.query((db) =>
              db
                .insert(schema.habitCheckin)
                .values({ habitId: id, date, time })
                .onConflictDoNothing(),
            ),
          ),
        ),
      )

      return runtime.runPromise(
        program.pipe(
          Effect.map(() => c.body(null, 204)),
          Effect.catchTag("NotFoundError", () =>
            Effect.succeed(c.json({ error: "Habit not found" }, 404)),
          ),
        ),
      )
    },
    (result, c) => validateHabit(result, c),
  )
  .openapi(undoCheckInRoute, (c) => {
    const user = c.get("user")
    const { id, date } = c.req.valid("param")

    const program = assertOwnedHabit(user.id, id).pipe(
      Effect.andThen(
        Db.use((db) =>
          db.query((db) =>
            db
              .delete(schema.habitCheckin)
              .where(and(eq(schema.habitCheckin.habitId, id), eq(schema.habitCheckin.date, date))),
          ),
        ),
      ),
    )

    return runtime.runPromise(
      program.pipe(
        Effect.map(() => c.body(null, 204)),
        Effect.catchTag("NotFoundError", () =>
          Effect.succeed(c.json({ error: "Habit not found" }, 404)),
        ),
      ),
    )
  })
