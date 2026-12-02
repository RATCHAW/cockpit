import { cn } from "@cockpit/ui/lib/utils"

import type { HabitEntry } from "~/components/habits/day-plan"
import { CheckButton } from "~/components/projects/check-button"
import { useHabitCheckin } from "~/hooks/use-habit-checkin"
import { formatDate } from "~/lib/finance"
import {
  addDays,
  byTimeOfDay,
  describeSchedule,
  habitProgress,
  isScheduledOn,
  weekStart,
  type Habit,
} from "~/lib/projects"

type DayCell = "off" | "done" | "open" | "missed" | "future"

function dayCell(habit: Habit, date: string, today: string): DayCell {
  if (!isScheduledOn(habit, date)) return "off"
  if (habit.checkins.includes(date)) return "done"
  if (date > today) return "future"
  // A weekly habit's empty past day isn't a miss: any days can make up the target.
  return date < today && habit.cadence === "daily" ? "missed" : "open"
}

const rowLayout =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_18rem_3rem]"
const cellsLayout = "col-span-2 grid grid-cols-7 sm:col-span-1 sm:col-start-2 sm:row-start-1"

export function WeekGrid({
  entries,
  today,
  onEdit,
}: {
  entries: HabitEntry[]
  today: string
  onEdit: (habit: Habit) => void
}) {
  const monday = weekStart(today)
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  const rows = entries.toSorted((a, b) => byTimeOfDay(a.habit, b.habit))

  return (
    <section
      className="grid gap-4 rounded-xl bg-canvas-soft p-4 sm:p-6"
      aria-labelledby="week-title"
    >
      <header className="flex flex-wrap items-baseline gap-3">
        <h2 id="week-title" className="text-display-xs">
          This week
        </h2>
        <span className="text-body-sm text-body">
          {formatDate(days[0]!, { month: "short", day: "numeric" })} –{" "}
          {formatDate(days[6]!, { month: "short", day: "numeric" })}
        </span>
      </header>

      <div className={cn(rowLayout, "px-3")} aria-hidden>
        <span className="hidden sm:block" />
        <div className={cellsLayout}>
          {days.map((day) => (
            <span
              key={day}
              className={cn(
                "grid justify-items-center text-caption",
                day === today ? "font-semibold text-ink" : "text-body",
              )}
            >
              <span>{formatDate(day, { weekday: "narrow" })}</span>
              <span className="tabular-nums">{formatDate(day, { day: "numeric" })}</span>
            </span>
          ))}
        </div>
      </div>

      <ul className="grid gap-2">
        {rows.map(({ habit }) => (
          <WeekRow key={habit.id} habit={habit} days={days} today={today} onEdit={onEdit} />
        ))}
      </ul>
    </section>
  )
}

function WeekRow({
  habit,
  days,
  today,
  onEdit,
}: {
  habit: Habit
  days: string[]
  today: string
  onEdit: (habit: Habit) => void
}) {
  const checkin = useHabitCheckin()
  const { thisWeek, met } = habitProgress(habit, today)
  const meta = [
    describeSchedule(habit),
    habit.onTime && habit.onTime.of > 0 && `On time ${habit.onTime.hits} of ${habit.onTime.of}`,
  ].filter(Boolean)

  return (
    <li className={cn(rowLayout, "rounded-lg bg-canvas px-3 py-3")}>
      <div className="grid min-w-0">
        <button
          type="button"
          onClick={() => onEdit(habit)}
          className="truncate text-left text-body-md font-semibold underline-offset-2 hover:underline"
          aria-label={`Edit ${habit.name}`}
        >
          {habit.name}
        </button>
        <span className="truncate text-body-sm text-body tabular-nums">{meta.join(" · ")}</span>
      </div>
      <span
        className={cn(
          "text-right text-body-sm tabular-nums sm:col-start-3 sm:row-start-1",
          met ? "font-semibold text-positive-deep" : "text-body",
        )}
      >
        {habit.cadence === "weekly" ? `${thisWeek}/${habit.target}` : null}
      </span>
      <ol className={cellsLayout} aria-label={`${habit.name} this week`}>
        {days.map((day) => {
          const cell = dayCell(habit, day, today)
          const label = formatDate(day, { weekday: "long", month: "short", day: "numeric" })
          return (
            <li
              key={day}
              className={cn(
                "grid h-10 place-items-center rounded-md",
                day === today && "bg-canvas-soft",
              )}
            >
              {cell === "off" ? (
                <span className="size-1.5 rounded-full bg-mute/40" title={`${label}: rest day`}>
                  <span className="sr-only">{label}: rest day</span>
                </span>
              ) : (
                <CheckButton
                  size="sm"
                  checked={cell === "done"}
                  missed={cell === "missed"}
                  disabled={cell === "future"}
                  onClick={() =>
                    checkin.mutate({ habitId: habit.id, date: day, done: cell !== "done" })
                  }
                  aria-label={`${label}: ${cell === "done" ? "done" : cell === "missed" ? "missed" : "not done"}`}
                />
              )}
            </li>
          )
        })}
      </ol>
    </li>
  )
}
