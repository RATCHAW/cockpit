import { schema } from "@cockpit/db"
import { createRoute, z } from "@hono/zod-openapi"
import { and, eq, gte, isNotNull, lte, min } from "drizzle-orm"
import { Effect } from "effect"

import {
  addDays,
  addMonths,
  daysBetween,
  endOfMonth,
  monthOf,
  occurrencesBetween,
  today,
} from "../lib/dates"
import {
  bookDueOccurrences,
  convert,
  CurrencySchema,
  DisplayCurrencyQuery,
  KindSchema,
  RATES_UNAVAILABLE,
  ratesUnavailable,
  resolveDisplayCurrency,
  round,
} from "../lib/finance"
import { createRouter } from "../lib/hono"
import { requireAuth } from "../lib/middleware"
import { IsoDateSchema, jsonContent } from "../lib/openapi"
import { Db, ExchangeRates, runtime } from "../lib/services"
import { CURRENCIES, DEFAULT_CURRENCY } from "../shared/finance"

/** Ranges up to this many days are bucketed by day; longer ones by month. */
const DAILY_MAX_DAYS = 31

const TotalsSchema = z.object({ income: z.number(), expense: z.number(), net: z.number() })

const SummarySchema = z
  .object({
    currency: CurrencySchema,
    from: IsoDateSchema,
    to: IsoDateSchema,
    granularity: z.enum(["day", "month"]),
    totals: TotalsSchema.extend({ count: z.number().int() }),
    /** One bucket per day or month in the range, including empty ones. */
    series: z.array(TotalsSchema.extend({ period: z.string().openapi({ example: "2026-09" }) })),
    /** Spending per category, largest first. */
    categories: z.array(z.object({ category: z.string(), amount: z.number() })),
    /**
     * Money that hasn't moved yet but is expected by `until`, the end of the month `to` falls
     * in: plans dated in the period (including past-due ones) and scheduled occurrences still
     * to come. Converted at today's rate. Not part of `totals`.
     */
    expected: z.object({
      until: IsoDateSchema,
      income: z.number(),
      expense: z.number(),
      /** Soonest first. */
      items: z.array(
        z.object({
          source: z.enum(["plan", "schedule"]),
          /** The plan's or the schedule's id. */
          id: z.uuid(),
          kind: KindSchema,
          description: z.string(),
          category: z.string(),
          date: IsoDateSchema,
          converted: z.number(),
        }),
      ),
    }),
  })
  .openapi("FinanceSummary")

const RatesSchema = z
  .object({
    base: CurrencySchema,
    date: IsoDateSchema,
    rates: z.record(z.string(), z.number()).openapi({ example: { EUR: 0.089, USD: 0.1 } }),
  })
  .openapi("ExchangeRates")

const summaryRoute = createRoute({
  method: "get",
  path: "/finance/summary",
  tags: ["Finance"],
  summary: "Income and spending over a period",
  description:
    "Totals, a per-day or per-month series and a category breakdown, all converted to the " +
    "display currency at each transaction's own exchange rate. Omit `from` to start at your " +
    "first transaction; `to` defaults to today. `expected` lists plans and scheduled " +
    "occurrences still to come by the end of the month `to` falls in.",
  middleware: [requireAuth] as const,
  request: {
    query: DisplayCurrencyQuery.extend({
      from: IsoDateSchema.optional(),
      to: IsoDateSchema.optional(),
    }),
  },
  responses: {
    200: jsonContent(SummarySchema, "Summary for the period"),
    401: { description: "Not signed in" },
    502: ratesUnavailable,
  },
})

const ratesRoute = createRoute({
  method: "get",
  path: "/finance/rates",
  tags: ["Finance"],
  summary: "Exchange rates",
  description: "Units of each supported currency per 1 `base`, on `date` (default: today).",
  middleware: [requireAuth] as const,
  request: {
    query: z.object({
      base: CurrencySchema.default(DEFAULT_CURRENCY),
      date: IsoDateSchema.optional(),
    }),
  },
  responses: {
    200: jsonContent(RatesSchema, "Exchange rates"),
    401: { description: "Not signed in" },
    502: ratesUnavailable,
  },
})

function buckets(from: string, to: string, granularity: "day" | "month") {
  const periods: string[] = []
  if (granularity === "day") {
    for (let d = from; d <= to; d = addDays(d, 1)) periods.push(d)
  } else {
    const last = monthOf(to)
    for (let d = `${monthOf(from)}-01`; monthOf(d) <= last; d = addMonths(d, 1)) {
      periods.push(monthOf(d))
    }
  }
  return periods
}

export const financeRoutes = createRouter()
  .openapi(summaryRoute, (c) => {
    const user = c.get("user")
    const query = c.req.valid("query")

    const program = Effect.gen(function* () {
      yield* bookDueOccurrences(user.id)
      const currency = yield* resolveDisplayCurrency(user.id, query.currency)
      const db = yield* Db
      const owner = eq(schema.transaction.userId, user.id)

      const to = query.to ?? today()
      let from = query.from
      if (!from) {
        const [first] = yield* db.query((db) =>
          db
            .select({ date: min(schema.transaction.date) })
            .from(schema.transaction)
            .where(owner),
        )
        from = first?.date ?? to
      }
      if (from > to) from = to

      const rows = yield* db.query((db) =>
        db
          .select({
            kind: schema.transaction.kind,
            amount: schema.transaction.amount,
            currency: schema.transaction.currency,
            category: schema.transaction.category,
            date: schema.transaction.date,
          })
          .from(schema.transaction)
          .where(and(owner, gte(schema.transaction.date, from), lte(schema.transaction.date, to))),
      )
      const until = endOfMonth(to)
      const [plans, schedules] = yield* Effect.all(
        [
          db.query((db) =>
            db
              .select()
              .from(schema.plannedTransaction)
              .where(
                and(
                  eq(schema.plannedTransaction.userId, user.id),
                  gte(schema.plannedTransaction.date, from),
                  lte(schema.plannedTransaction.date, until),
                ),
              ),
          ),
          db.query((db) =>
            db
              .select()
              .from(schema.recurringTransaction)
              .where(
                and(
                  eq(schema.recurringTransaction.userId, user.id),
                  eq(schema.recurringTransaction.active, true),
                  isNotNull(schema.recurringTransaction.nextDate),
                  lte(schema.recurringTransaction.nextDate, until),
                ),
              ),
          ),
        ],
        { concurrency: "unbounded" },
      )
      const now = today()
      const rates = yield* ExchangeRates.use((fx) =>
        fx.forDates([now, ...rows.map((row) => row.date)]),
      )

      const granularity = daysBetween(from, to) < DAILY_MAX_DAYS ? "day" : "month"
      const series = new Map(
        buckets(from, to, granularity).map((period) => [period, { income: 0, expense: 0 }]),
      )
      const totals = { income: 0, expense: 0 }
      const categories = new Map<string, number>()

      for (const row of rows) {
        const value = convert(row.amount, row.currency, currency, rates.get(row.date)!)
        totals[row.kind] += value
        series.get(granularity === "day" ? row.date : monthOf(row.date))![row.kind] += value
        if (row.kind === "expense") {
          categories.set(row.category, (categories.get(row.category) ?? 0) + value)
        }
      }

      const toDisplay = (amount: number, code: string) =>
        convert(amount, code, currency, rates.get(now)!)
      const expectedItems = [
        ...plans.map((plan) => ({
          source: "plan" as const,
          id: plan.id,
          kind: plan.kind,
          description: plan.description,
          category: plan.category,
          date: plan.date,
          converted: toDisplay(plan.amount, plan.currency),
        })),
        ...schedules.flatMap((rule) => {
          const start = rule.nextDate! > from ? rule.nextDate! : from
          return occurrencesBetween(rule, start, until).map((date) => ({
            source: "schedule" as const,
            id: rule.id,
            kind: rule.kind,
            description: rule.description,
            category: rule.category,
            date,
            converted: toDisplay(rule.amount, rule.currency),
          }))
        }),
      ].sort((a, b) => a.date.localeCompare(b.date))
      const expected = { income: 0, expense: 0 }
      for (const item of expectedItems) expected[item.kind] += item.converted

      return {
        currency,
        from,
        to,
        granularity,
        totals: {
          income: round(totals.income),
          expense: round(totals.expense),
          net: round(totals.income - totals.expense),
          count: rows.length,
        },
        series: [...series].map(([period, t]) => ({
          period,
          income: round(t.income),
          expense: round(t.expense),
          net: round(t.income - t.expense),
        })),
        categories: [...categories]
          .map(([category, amount]) => ({ category, amount: round(amount) }))
          .sort((a, b) => b.amount - a.amount),
        expected: {
          until,
          income: round(expected.income),
          expense: round(expected.expense),
          items: expectedItems.map((item) => ({ ...item, converted: round(item.converted) })),
        },
      } as const
    })

    return runtime.runPromise(
      program.pipe(
        Effect.map((body) => c.json(body, 200)),
        Effect.catchTag("RatesError", () => Effect.succeed(c.json(RATES_UNAVAILABLE, 502))),
      ),
    )
  })
  .openapi(ratesRoute, (c) => {
    const { base, date = today() } = c.req.valid("query")

    const program = ExchangeRates.use((fx) => fx.forDates([date])).pipe(
      Effect.map((byDate) => {
        const usdRates = byDate.get(date)!
        const rates = Object.fromEntries(
          CURRENCIES.filter((code) => usdRates[code]).map((code) => [
            code,
            round(convert(1, base, code, usdRates), 6),
          ]),
        )
        return { base, date, rates }
      }),
    )

    return runtime.runPromise(
      program.pipe(
        Effect.map((body) => c.json(body, 200)),
        Effect.catchTag("RatesError", () => Effect.succeed(c.json(RATES_UNAVAILABLE, 502))),
      ),
    )
  })
