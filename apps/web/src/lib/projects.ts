import {
  ON_TIME_WINDOW_MINUTES,
  type HabitCadence,
  type ProjectStatus,
  type TaskStatus,
  type Weekday,
} from "@cockpit/api/projects"
import { queryOptions, type QueryClient } from "@tanstack/react-query"
import { parseResponse, type InferResponseType } from "hono/client"

import { api } from "./api"
import { formatDate, isoDate } from "./finance"

export {
  HABIT_CADENCES,
  HABIT_DURATIONS,
  HABIT_HISTORY_WEEKS,
  PROJECT_EMOJIS,
  PROJECT_STATUSES,
  TASK_STATUSES,
  WEEKDAYS,
} from "@cockpit/api/projects"
export type { HabitCadence, ProjectStatus, TaskStatus, Weekday }

export type ProjectList = InferResponseType<typeof api.projects.$get, 200>
export type Project = ProjectList["items"][number]
export type Habit = Project["habits"][number]
export type Task = InferResponseType<typeof api.tasks.$get, 200>["items"][number]

// ── Queries ───────────────────────────────────────────────────────────────────

export const projectsKey = ["projects"] as const
export const tasksKey = ["tasks"] as const

/** The local calendar date; habits roll over at your midnight, not the server's. */
export const localToday = () => isoDate(new Date())

export const projectsQueryOptions = (today = localToday()) =>
  queryOptions({
    queryKey: [...projectsKey, { today }],
    queryFn: () => parseResponse(api.projects.$get({ query: { today } })),
  })

export const tasksQueryOptions = queryOptions({
  queryKey: tasksKey,
  queryFn: () => parseResponse(api.tasks.$get()),
})

/** Task changes move project task counts, and project changes relabel tasks: refresh both. */
export const refreshProjectsAndTasks = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: projectsKey }),
    queryClient.invalidateQueries({ queryKey: tasksKey }),
  ])

// ── Labels ────────────────────────────────────────────────────────────────────

export const PROJECT_STATUS_LABELS = {
  active: "Active",
  paused: "Paused",
  done: "Done",
} satisfies Record<ProjectStatus, string>

export const TASK_STATUS_LABELS = {
  todo: "To do",
  doing: "Doing",
  done: "Done",
} satisfies Record<TaskStatus, string>

export const WEEKDAY_NAMES = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
} satisfies Record<Weekday, string>

type Schedule = Pick<Habit, "cadence" | "target" | "days" | "time" | "durationMinutes">

function describeDays(days: readonly Weekday[]) {
  const key = days.join()
  if (key === "1,2,3,4,5,6,7") return "Every day"
  if (key === "1,2,3,4,5") return "Weekdays"
  if (key === "6,7") return "Weekends"
  return days.map((d) => WEEKDAY_NAMES[d].slice(0, 3)).join(", ")
}

/** "Mon, Wed, Fri · 07:00 · 30 min", "Every day · 21:30", "Weekdays", "3× a week". */
export function describeSchedule({ cadence, target, days, time, durationMinutes }: Schedule) {
  const rule =
    cadence === "daily" ? describeDays(days) : target === 1 ? "Once a week" : `${target}× a week`
  const parts = [
    rule,
    time,
    time !== null && durationMinutes !== null && formatMinutes(durationMinutes),
  ]
  return parts.filter(Boolean).join(" · ")
}

/** "45 min", "2 h", "1 h 30 min". */
export function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

export function describeHabit({ cadence, target }: Pick<Habit, "cadence" | "target">) {
  if (cadence === "daily") return "Every day"
  return target === 1 ? "Once a week" : `${target}× a week`
}

export function describeStreak({ cadence, streak }: Pick<Habit, "cadence" | "streak">) {
  const unit = cadence === "daily" ? "day" : "week"
  return `${streak} ${unit}${streak === 1 ? "" : "s"}`
}

// ── Dates ─────────────────────────────────────────────────────────────────────

const parse = (date: string) => new Date(`${date}T00:00:00`)

export function addDays(date: string, days: number) {
  const d = parse(date)
  d.setDate(d.getDate() + days)
  return isoDate(d)
}

export const daysBetween = (from: string, to: string) =>
  Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000)

/** Monday of the week `date` falls in. Matches the API's week boundaries. */
export function weekStart(date: string) {
  return addDays(date, -((parse(date).getDay() + 6) % 7))
}

/** "Apr 12" this year, "Apr 12, 2027" otherwise. */
export function formatShortDate(date: string, today = localToday()) {
  return formatDate(date, {
    month: "short",
    day: "numeric",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  })
}

/** "in 3 days", "tomorrow", "today", "2 days ago". */
export function relativeDays(date: string, today = localToday()) {
  const days = daysBetween(today, date)
  if (days === 0) return "today"
  if (days === 1) return "tomorrow"
  if (days === -1) return "yesterday"
  if (Math.abs(days) < 60) return days > 0 ? `in ${days} days` : `${-days} days ago`
  const months = Math.round(Math.abs(days) / 30.44)
  return days > 0 ? `in ${months} months` : `${months} months ago`
}

// ── Times of day ──────────────────────────────────────────────────────────────

export const minutesOfDay = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** Minutes since midnight as "HH:MM", wrapping past midnight. */
export function formatTimeOfDay(minutes: number) {
  const m = ((minutes % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
}

export const currentMinutes = (date = new Date()) => date.getHours() * 60 + date.getMinutes()

/** "07:00–07:30", or "07:00" without a duration. */
export function describeTimeRange({
  time,
  durationMinutes,
}: Pick<Habit, "time" | "durationMinutes">) {
  if (time === null) return null
  if (durationMinutes === null) return time
  return `${time}–${formatTimeOfDay(minutesOfDay(time) + durationMinutes)}`
}

/** Timed habits first, earliest first; anytime habits after, in their original order. */
export function byTimeOfDay(a: Pick<Habit, "time">, b: Pick<Habit, "time">) {
  if (a.time === b.time) return 0
  if (a.time === null) return 1
  if (b.time === null) return -1
  return a.time < b.time ? -1 : 1
}

// ── Habit progress ────────────────────────────────────────────────────────────

/** ISO weekday of a date: 1 = Monday … 7 = Sunday. */
export const isoWeekday = (date: string) => (((parse(date).getDay() + 6) % 7) + 1) as Weekday

/** Weekly habits can be done on any day; daily habits only on their set weekdays. */
export function isScheduledOn(habit: Pick<Habit, "cadence" | "days">, date: string) {
  return habit.cadence === "weekly" || habit.days.includes(isoWeekday(date))
}

export type HabitStatus =
  | { kind: "done" }
  | { kind: "rest" }
  | { kind: "anytime" }
  | { kind: "upcoming"; inMinutes: number }
  | { kind: "now" }
  | { kind: "late"; byMinutes: number }

/**
 * Where a habit stands at `nowMinutes` on `today`. A block is "now" while it runs; a point time
 * is "now" within the on-time window either side of it.
 */
export function habitStatus(habit: Habit, today: string, nowMinutes: number): HabitStatus {
  if (!isScheduledOn(habit, today)) return { kind: "rest" }
  if (habitProgress(habit, today).met) return { kind: "done" }
  if (habit.time === null) return { kind: "anytime" }

  const start = minutesOfDay(habit.time)
  const [opens, closes] =
    habit.durationMinutes === null
      ? [start - ON_TIME_WINDOW_MINUTES, start + ON_TIME_WINDOW_MINUTES]
      : [start, start + habit.durationMinutes]
  if (nowMinutes < opens) return { kind: "upcoming", inMinutes: start - nowMinutes }
  if (nowMinutes <= closes) return { kind: "now" }
  return { kind: "late", byMinutes: nowMinutes - start }
}

export function habitProgress(habit: Habit, today: string) {
  const doneToday = habit.checkins.includes(today)
  const monday = weekStart(today)
  const thisWeek = habit.checkins.filter((d) => d >= monday && d <= today).length
  const met = habit.cadence === "daily" ? doneToday : thisWeek >= habit.target
  return { doneToday, thisWeek, met }
}

/** Returns a copy of the project list with one habit's check-in for `date` toggled. */
export function toggleCheckin(data: ProjectList, habitId: string, date: string, done: boolean) {
  return {
    ...data,
    items: data.items.map((p) => ({
      ...p,
      habits: p.habits.map((h) =>
        h.id !== habitId
          ? h
          : {
              ...h,
              checkins: done
                ? [...h.checkins.filter((d) => d !== date), date].sort()
                : h.checkins.filter((d) => d !== date),
            },
      ),
    })),
  }
}
