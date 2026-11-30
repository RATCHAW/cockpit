import { schema } from "@cockpit/db"
import { createRoute, z } from "@hono/zod-openapi"
import { and, asc, eq } from "drizzle-orm"
import { Effect } from "effect"

import { today } from "../lib/dates"
import {
  AccountIdSchema,
  AmountSchema,
  CategorySchema,
  checkAccount,
  convert,
  CurrencySchema,
  DescriptionSchema,
  DisplayCurrencyQuery,
  KindSchema,
  RATES_UNAVAILABLE,
  ratesUnavailable,
  resolveDisplayCurrency,
  round,
  UNKNOWN_ACCOUNT,
  unknownAccount,
} from "../lib/finance"
import { createRouter } from "../lib/hono"
import { requireAuth } from "../lib/middleware"
import {
  errorResponse,
  IdParamSchema,
  IsoDateSchema,
  jsonContent,
  NotFoundError,
} from "../lib/openapi"
import { Db, ExchangeRates, runtime } from "../lib/services"
import type { Currency } from "../shared/finance"

const PlanFields = {
  kind: KindSchema,
  amount: AmountSchema,
  currency: CurrencySchema,
  description: DescriptionSchema,
  category: CategorySchema,
  /** When you expect it. */
  date: IsoDateSchema,
}

const PlanInputSchema = z
  .object({ ...PlanFields, accountId: AccountIdSchema.optional() })
  .openapi("PlannedTransactionInput")

const PlanSchema = z
  .object({ ...PlanFields, id: z.uuid(), accountId: AccountIdSchema })
  .openapi("PlannedTransaction")

const ConvertedPlanSchema = PlanSchema.extend({
  /** `amount` in the display currency at today's rate. */
  converted: z.number(),
}).openapi("ConvertedPlannedTransaction")

const PlanListSchema = z
  .object({
    currency: CurrencySchema,
    /** Soonest first. */
    items: z.array(ConvertedPlanSchema),
    /** `expense` is held back from what's free to spend. */
    totals: z.object({ expense: z.number(), income: z.number() }),
  })
  .openapi("PlannedTransactionList")

/** What actually happened. Anything left out is taken from the plan; `date` defaults to today. */
const BookInputSchema = z
  .object({
    amount: AmountSchema,
    currency: CurrencySchema,
    description: DescriptionSchema,
    category: CategorySchema,
    date: IsoDateSchema,
    accountId: AccountIdSchema,
  })
  .partial()
  .openapi("BookPlannedTransactionInput")

const BookedSchema = z.object({ transactionId: z.uuid() }).openapi("BookedPlannedTransaction")

type Row = typeof schema.plannedTransaction.$inferSelect

const toDto = (row: Row) => ({
  id: row.id,
  kind: row.kind,
  amount: row.amount,
  currency: row.currency as Currency,
  description: row.description,
  category: row.category,
  accountId: row.accountId,
  date: row.date,
})

const notFound = errorResponse("Plan not found")
const NOT_FOUND = { error: "Plan not found" }

const listRoute = createRoute({
  method: "get",
  path: "/finance/planned",
  tags: ["Finance"],
  summary: "List planned expenses and income",
  description:
    "One-off expenses and income you expect but haven't booked yet (a trip, a repair, an " +
    "overspend carried into next month), soonest first. Planned expenses are held back from " +
    "what's free to spend until they're booked or dropped.",
  middleware: [requireAuth] as const,
  request: { query: DisplayCurrencyQuery },
  responses: {
    200: jsonContent(PlanListSchema, "Plans"),
    401: { description: "Not signed in" },
    502: ratesUnavailable,
  },
})

const createPlanRoute = createRoute({
  method: "post",
  path: "/finance/planned",
  tags: ["Finance"],
  summary: "Plan an expense or income",
  middleware: [requireAuth] as const,
  request: {
    body: { content: { "application/json": { schema: PlanInputSchema } }, required: true },
  },
  responses: {
    201: jsonContent(PlanSchema, "The created plan"),
    401: { description: "Not signed in" },
    422: unknownAccount,
  },
})

const updateRoute = createRoute({
  method: "patch",
  path: "/finance/planned/{id}",
  tags: ["Finance"],
  summary: "Update a plan",
  middleware: [requireAuth] as const,
  request: {
    params: IdParamSchema,
    body: {
      content: { "application/json": { schema: PlanInputSchema.partial() } },
      required: true,
    },
  },
  responses: {
    200: jsonContent(PlanSchema, "The updated plan"),
    401: { description: "Not signed in" },
    404: notFound,
    422: unknownAccount,
  },
})

const bookRoute = createRoute({
  method: "post",
  path: "/finance/planned/{id}/book",
  tags: ["Finance"],
  summary: "Book a plan as a transaction",
  description:
    "It happened: logs the transaction (with what it actually cost, if that differs) and " +
    "removes the plan, so the money is no longer held back.",
  middleware: [requireAuth] as const,
  request: {
    params: IdParamSchema,
    body: { content: { "application/json": { schema: BookInputSchema } }, required: true },
  },
  responses: {
    201: jsonContent(BookedSchema, "The transaction it was booked as"),
    401: { description: "Not signed in" },
    404: notFound,
    422: unknownAccount,
  },
})

const deleteRoute = createRoute({
  method: "delete",
  path: "/finance/planned/{id}",
  tags: ["Finance"],
  summary: "Drop a plan",
  description: "It's not happening, or you've logged its spending already. Releases the money.",
  middleware: [requireAuth] as const,
  request: { params: IdParamSchema },
  responses: {
    204: { description: "Deleted" },
    401: { description: "Not signed in" },
    404: notFound,
  },
})

const owned = (userId: string, id: string) =>
  and(eq(schema.plannedTransaction.id, id), eq(schema.plannedTransaction.userId, userId))

/** Every plan converted to `currency` at today's rate, soonest first, with totals per kind. */
export const convertedPlans = (userId: string, currency: Currency) =>
  Effect.gen(function* () {
    const rows = yield* Db.use((db) =>
      db.query((db) =>
        db
          .select()
          .from(schema.plannedTransaction)
          .where(eq(schema.plannedTransaction.userId, userId))
          .orderBy(asc(schema.plannedTransaction.date), asc(schema.plannedTransaction.createdAt)),
      ),
    )
    const now = today()
    const rates = (yield* ExchangeRates.use((fx) => fx.forDates([now]))).get(now)!
    const totals = { expense: 0, income: 0 }
    const items = rows.map((row) => {
      const converted = convert(row.amount, row.currency, currency, rates)
      totals[row.kind] += converted
      return { ...toDto(row), converted: round(converted) }
    })
    return { items, totals: { expense: round(totals.expense), income: round(totals.income) } }
  })

export const plannedRoutes = createRouter()
  .openapi(listRoute, (c) => {
    const user = c.get("user")
    const { currency: requested } = c.req.valid("query")

    const program = Effect.gen(function* () {
      const currency = yield* resolveDisplayCurrency(user.id, requested)
      return { currency, ...(yield* convertedPlans(user.id, currency)) }
    })

    return runtime.runPromise(
      program.pipe(
        Effect.map((body) => c.json(body, 200)),
        Effect.catchTag("RatesError", () => Effect.succeed(c.json(RATES_UNAVAILABLE, 502))),
      ),
    )
  })
  .openapi(createPlanRoute, (c) => {
    const user = c.get("user")
    const input = c.req.valid("json")

    const program = checkAccount(user.id, input.accountId).pipe(
      Effect.andThen(
        Db.use((db) =>
          db.query((db) =>
            db
              .insert(schema.plannedTransaction)
              .values({ ...input, userId: user.id })
              .returning(),
          ),
        ),
      ),
    )

    return runtime.runPromise(
      program.pipe(
        Effect.map(([row]) => c.json(toDto(row!), 201)),
        Effect.catchTag("UnknownAccountError", () => Effect.succeed(c.json(UNKNOWN_ACCOUNT, 422))),
      ),
    )
  })
  .openapi(updateRoute, (c) => {
    const user = c.get("user")
    const { id } = c.req.valid("param")
    const input = c.req.valid("json")

    const program = checkAccount(user.id, input.accountId).pipe(
      Effect.andThen(
        Db.use((db) =>
          db.query((db) =>
            db.update(schema.plannedTransaction).set(input).where(owned(user.id, id)).returning(),
          ),
        ),
      ),
      Effect.flatMap(([row]) =>
        row ? Effect.succeed(row) : Effect.fail(new NotFoundError({ entity: "plan" })),
      ),
    )

    return runtime.runPromise(
      program.pipe(
        Effect.map((row) => c.json(toDto(row), 200)),
        Effect.catchTag("NotFoundError", () => Effect.succeed(c.json(NOT_FOUND, 404))),
        Effect.catchTag("UnknownAccountError", () => Effect.succeed(c.json(UNKNOWN_ACCOUNT, 422))),
      ),
    )
  })
  .openapi(bookRoute, (c) => {
    const user = c.get("user")
    const { id } = c.req.valid("param")
    const input = c.req.valid("json")

    const program = Effect.gen(function* () {
      yield* checkAccount(user.id, input.accountId)
      const booked = yield* Db.use((db) =>
        db.query((db) =>
          db.transaction(async (tx) => {
            // Deleting first means two concurrent bookings can't both log it.
            const [plan] = await tx
              .delete(schema.plannedTransaction)
              .where(owned(user.id, id))
              .returning()
            if (!plan) return null
            const [row] = await tx
              .insert(schema.transaction)
              .values({
                userId: user.id,
                kind: plan.kind,
                amount: input.amount ?? plan.amount,
                currency: input.currency ?? plan.currency,
                description: input.description ?? plan.description,
                category: input.category ?? plan.category,
                accountId: input.accountId !== undefined ? input.accountId : plan.accountId,
                date: input.date ?? today(),
              })
              .returning({ id: schema.transaction.id })
            return row!
          }),
        ),
      )
      if (!booked) return yield* Effect.fail(new NotFoundError({ entity: "plan" }))
      return { transactionId: booked.id }
    })

    return runtime.runPromise(
      program.pipe(
        Effect.map((body) => c.json(body, 201)),
        Effect.catchTag("NotFoundError", () => Effect.succeed(c.json(NOT_FOUND, 404))),
        Effect.catchTag("UnknownAccountError", () => Effect.succeed(c.json(UNKNOWN_ACCOUNT, 422))),
      ),
    )
  })
  .openapi(deleteRoute, async (c) => {
    const user = c.get("user")
    const { id } = c.req.valid("param")
    const deleted = await runtime.runPromise(
      Db.use((db) =>
        db.query((db) =>
          db
            .delete(schema.plannedTransaction)
            .where(owned(user.id, id))
            .returning({ id: schema.plannedTransaction.id }),
        ),
      ),
    )
    return deleted.length > 0 ? c.body(null, 204) : c.json(NOT_FOUND, 404)
  })
