import type { schema } from "@cockpit/db"
import { z } from "@hono/zod-openapi"

import {
  CONSISTENCY_DAYS,
  HABIT_CADENCES,
  ON_TIME_WINDOW_MINUTES,
  PROJECT_STATUSES,
  TASK_STATUSES,
  WEEKDAYS,
  type Weekday,
} from "../shared/projects"
import { addDays, daysBetween, today, type IsoDate } from "./dates"
import { IsoDateSchema } from "./openapi"

// ── Shared schemas ────────────────────────────────────────────────────────────

export const ProjectStatusSchema = z.enum(PROJECT_STATUSES).openapi("ProjectStatus")
export const HabitCadenceSchema = z.enum(HABIT_CADENCES).openapi("HabitCadence")
export const TaskStatusSchema = z.enum(TASK_STATUSES).openapi("TaskStatus")
export const WeekdaySchema = z.literal(WEEKDAYS).openapi("Weekday")
export const TimeOfDaySchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  .openapi({ example: "06:30" })

export const HabitScheduleSchema = z.object({
  days: z
    .array(WeekdaySchema)
    .min(1, "Select at least one weekday")
    .max(WEEKDAYS.length)
    .refine((days) => new Set(days).size === days.length, "Weekdays must be unique")
    .openapi({ uniqueItems: true }),
  time: TimeOfDaySchema.nullable(),
  durationMinutes: z.number().int().min(5).max(240).nullable(),
})

export const HabitRecordSchema = HabitScheduleSchema.extend({
  id: z.uuid(),
  projectId: z.uuid(),
  name: z.string(),
  cadence: HabitCadenceSchema,
  target: z.number().int(),
}).openapi("HabitRecord")

export function toHabitRecord(row: typeof schema.habit.$inferSelect) {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    cadence: row.cadence,
    target: row.target,
    days: HabitScheduleSchema.shape.days.parse(row.days).sort((a, b) => a - b),
    time: row.time?.slice(0, 5) ?? null,
    durationMinutes: row.durationMinutes,
  }
}

type HabitRule = Pick<z.infer<typeof HabitRecordSchema>, "cadence" | "target"> & {
  days: readonly Weekday[]
}

export function normalizeHabitSchedule({
  cadence,
  target,
  days,
  time,
  durationMinutes,
}: HabitRule & Pick<z.infer<typeof HabitScheduleSchema>, "time" | "durationMinutes">) {
  return {
    cadence,
    target: cadence === "daily" ? 1 : target,
    days: cadence === "weekly" ? [...WEEKDAYS] : days.toSorted((a, b) => a - b),
    time,
    durationMinutes: time === null ? null : durationMinutes,
  }
}

/**
 * The caller's local date. Streaks and "done today" depend on where the day starts, which the
 * server can't know, so the web app sends it. Defaults to the UTC date.
 */
export const TodayQuery = z.object({
  today: IsoDateSchema.optional().openapi({ description: "Your local date (YYYY-MM-DD)" }),
})

/** Local dates can run up to a day ahead of UTC (UTC+14); anything later is a typo. */
export const isPlausibleDay = (date: IsoDate) => daysBetween(today(), date) <= 1

// ── Streaks ───────────────────────────────────────────────────────────────────

const isoWeekday = (date: IsoDate) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7

/** Monday of the week `date` falls in. Weeks run Monday to Sunday. */
export function weekStart(date: IsoDate): IsoDate {
  return addDays(date, 1 - isoWeekday(date))
}

const isScheduledDay = (days: readonly Weekday[], date: IsoDate) => {
  const weekday = isoWeekday(date)
  return days.some((day) => day === weekday)
}

/**
 * Consecutive scheduled days or weeks the habit was kept, counting back from `today`.
 * The current day or week only counts once it's met — but not having done it *yet* doesn't
 * break the streak.
 */
export function streak(
  { cadence, target, days }: HabitRule,
  dates: ReadonlySet<IsoDate>,
  now: IsoDate,
) {
  if (cadence === "daily") {
    let count = 0
    const from = dates.has(now) ? now : addDays(now, -1)
    for (let day = from; ; day = addDays(day, -1)) {
      if (!isScheduledDay(days, day)) continue
      if (!dates.has(day)) return count
      count++
    }
  }

  const perWeek = new Map<IsoDate, number>()
  for (const date of dates) {
    if (date > now) continue
    const week = weekStart(date)
    perWeek.set(week, (perWeek.get(week) ?? 0) + 1)
  }
  const met = (week: IsoDate) => (perWeek.get(week) ?? 0) >= target
  let week = weekStart(now)
  if (!met(week)) week = addDays(week, -7)
  let count = 0
  while (met(week)) {
    count++
    week = addDays(week, -7)
  }
  return count
}

const minutesOfDay = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

type TimedCheckin = { date: IsoDate; time: string | null }

export function onTimeStat(time: string | null, checkins: readonly TimedCheckin[], now: IsoDate) {
  if (time === null) return null

  const from = addDays(now, 1 - CONSISTENCY_DAYS)
  const scheduledMinute = minutesOfDay(time)
  let hits = 0
  let of = 0
  for (const checkin of checkins) {
    if (checkin.time === null || checkin.date < from || checkin.date > now) continue
    of++
    if (Math.abs(minutesOfDay(checkin.time) - scheduledMinute) <= ON_TIME_WINDOW_MINUTES) {
      hits++
    }
  }
  return { hits, of }
}
