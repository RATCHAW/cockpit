import { Badge } from "@cockpit/ui/components/badge"
import { cn } from "@cockpit/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { FlameIcon } from "lucide-react"

import { CheckButton } from "~/components/projects/check-button"
import { useHabitCheckin } from "~/hooks/use-habit-checkin"
import { formatDate } from "~/lib/finance"
import {
  byTimeOfDay,
  describeStreak,
  describeTimeRange,
  formatTimeOfDay,
  habitProgress,
  habitStatus,
  minutesOfDay,
  type Habit,
  type HabitStatus,
  type Project,
} from "~/lib/projects"

export type HabitEntry = { habit: Habit; project: Project }

/** Today in time order, with a line where "now" falls. */
export function DayPlan({
  entries,
  today,
  nowMinutes,
}: {
  entries: HabitEntry[]
  today: string
  nowMinutes: number
}) {
  const rows = entries.map((e) => ({ ...e, status: habitStatus(e.habit, today, nowMinutes) }))
  const resting = rows.filter((r) => r.status.kind === "rest")
  const due = rows.filter((r) => r.status.kind !== "rest")
  const timed = due
    .filter((r) => r.habit.time !== null)
    .toSorted((a, b) => byTimeOfDay(a.habit, b.habit))
  const anytime = due.filter((r) => r.habit.time === null)
  const started = timed.filter(
    (r) => r.habit.time !== null && minutesOfDay(r.habit.time) <= nowMinutes,
  ).length
  const done = due.filter((r) => r.status.kind === "done").length

  return (
    <section
      className="grid gap-4 rounded-xl bg-canvas-soft p-4 sm:p-6"
      aria-labelledby="plan-title"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <h2 id="plan-title" className="text-display-xs">
            Today
          </h2>
          <span className="text-body-sm text-body">
            {formatDate(today, { weekday: "long", month: "short", day: "numeric" })}
          </span>
        </div>
        {due.length > 0 ? (
          <p className="text-body-sm text-body tabular-nums">
            {done === due.length ? "All done. Nice." : `${done} of ${due.length} done`}
          </p>
        ) : null}
      </header>

      {timed.length > 0 ? (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {[
            ...timed
              .slice(0, started)
              .map((row) => <PlanRow key={row.habit.id} {...row} today={today} />),
            <NowMarker key="now" minutes={nowMinutes} />,
            ...timed
              .slice(started)
              .map((row) => <PlanRow key={row.habit.id} {...row} today={today} />),
          ]}
        </ul>
      ) : null}

      {anytime.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="text-body-sm font-semibold text-body">Anytime</h3>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {anytime.map((row) => (
              <PlanRow key={row.habit.id} {...row} today={today} />
            ))}
          </ul>
        </div>
      ) : null}

      {due.length === 0 ? <p className="text-body-md text-body">Nothing scheduled today.</p> : null}

      {resting.length > 0 ? (
        <p className="text-body-sm text-mute">
          Rest day: {resting.map((r) => r.habit.name).join(", ")}
        </p>
      ) : null}
    </section>
  )
}

function NowMarker({ minutes }: { minutes: number }) {
  const time = formatTimeOfDay(minutes)
  return (
    <li className="flex items-center gap-2 py-0.5" aria-label={`Now, ${time}`}>
      <span className="text-caption font-semibold text-ink tabular-nums" aria-hidden>
        {time}
      </span>
      <span className="size-1.5 rounded-full bg-ink" aria-hidden />
      <span className="h-px flex-1 bg-ink" aria-hidden />
    </li>
  )
}

function PlanRow({
  habit,
  project,
  status,
  today,
}: HabitEntry & { status: HabitStatus; today: string }) {
  const checkin = useHabitCheckin()
  const { doneToday, thisWeek, met } = habitProgress(habit, today)
  const range = describeTimeRange(habit)

  return (
    <li className="flex items-center gap-3 rounded-lg bg-canvas py-3 pr-4 pl-3">
      <CheckButton
        checked={doneToday}
        onClick={() => checkin.mutate({ habitId: habit.id, date: today, done: !doneToday })}
        aria-label={`${habit.name}: ${doneToday ? "done today" : "mark done today"}`}
      />
      <div className="grid min-w-0 flex-1">
        <span
          className={cn("truncate text-body-md font-semibold", met && !doneToday && "text-body")}
        >
          {habit.name}
        </span>
        <span className="truncate text-body-sm text-body">
          {range ? (
            <>
              <span className="font-semibold text-ink tabular-nums">{range}</span>
              {" · "}
            </>
          ) : null}
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            className="underline-offset-2 hover:text-ink hover:underline"
          >
            {project.emoji} {project.name}
          </Link>
          {habit.cadence === "weekly" ? (
            <span className="tabular-nums">
              {" · "}
              {thisWeek} of {habit.target} this week
            </span>
          ) : null}
          {habit.streak > 0 ? (
            <span className="tabular-nums" title={`${describeStreak(habit)} in a row`}>
              {" · "}
              <FlameIcon className="inline size-3.5 align-[-2px] text-warning-deep" aria-hidden />
              <span className="sr-only">Streak:</span> {describeStreak(habit)}
            </span>
          ) : null}
        </span>
      </div>
      <StatusLabel status={status} />
    </li>
  )
}

/** "25 min", or whole hours past the first: "2 h". */
const roughly = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`

function StatusLabel({ status }: { status: HabitStatus }) {
  switch (status.kind) {
    case "done":
      return <Badge variant="positive">Done</Badge>
    case "now":
      return <Badge className="bg-ink text-canvas">Now</Badge>
    case "late":
      return (
        <Badge className="bg-warning text-warning-content">
          Late · {roughly(status.byMinutes)}
        </Badge>
      )
    case "upcoming":
      return (
        <span className="shrink-0 text-body-sm text-body tabular-nums">
          In {roughly(status.inMinutes)}
        </span>
      )
    case "anytime":
    case "rest":
      return null
  }
}
