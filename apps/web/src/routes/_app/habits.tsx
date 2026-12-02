import { Button } from "@cockpit/ui/components/button"
import { Skeleton } from "@cockpit/ui/components/skeleton"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { DayPlan, type HabitEntry } from "~/components/habits/day-plan"
import { WeekGrid } from "~/components/habits/week-grid"
import { HabitDialog, type HabitDialogState } from "~/components/projects/habit-dialog"
import { useNow } from "~/hooks/use-now"
import { isoDate } from "~/lib/finance"
import { currentMinutes, projectsQueryOptions } from "~/lib/projects"

export const Route = createFileRoute("/_app/habits")({
  loader: ({ context }) => context.queryClient.prefetchQuery(projectsQueryOptions()),
  head: () => ({ meta: [{ title: "Habits · Cockpit" }] }),
  component: HabitsPage,
})

function HabitsPage() {
  const now = useNow()
  const today = isoDate(now)
  const projects = useQuery(projectsQueryOptions(today))
  const [dialog, setDialog] = useState<HabitDialogState | null>(null)

  const active = projects.data?.items.filter((p) => p.status === "active") ?? []
  const entries: HabitEntry[] = active.flatMap((project) =>
    project.habits.map((habit) => ({ habit, project })),
  )
  const addHabit = () => setDialog({ mode: "create", project: null })

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-8">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="grid gap-3">
          <h1 className="font-display text-display-md sm:text-display-xl">Habits</h1>
          <p className="text-body-md text-body">
            Same days, same time. That's what makes them stick.
          </p>
        </div>
        {active.length > 0 ? (
          <Button onClick={addHabit}>
            <PlusIcon />
            Add habit
          </Button>
        ) : null}
      </header>

      {projects.isError ? (
        <p
          role="alert"
          className="rounded-xl bg-negative-bg p-4 text-body-sm font-semibold text-white"
        >
          Couldn't load your habits. Try again in a moment.
        </p>
      ) : !projects.data ? (
        <div className="grid gap-6">
          <Skeleton className="h-72 rounded-xl bg-canvas-soft" />
          <Skeleton className="h-56 rounded-xl bg-canvas-soft" />
        </div>
      ) : entries.length === 0 ? (
        <section className="grid justify-items-start gap-4 rounded-xl bg-canvas-soft p-8">
          {active.length > 0 ? (
            <>
              <p className="max-w-lg text-body-md text-body">
                No habits yet. Pick something small, give it a time, and it shows up here each day.
              </p>
              <Button onClick={addHabit}>
                <PlusIcon />
                Add habit
              </Button>
            </>
          ) : (
            <>
              <p className="max-w-lg text-body-md text-body">
                Habits belong to a project. Start one, then give it a habit.
              </p>
              <Button variant="outline" asChild>
                <Link to="/projects">Go to projects</Link>
              </Button>
            </>
          )}
        </section>
      ) : (
        <>
          <DayPlan entries={entries} today={today} nowMinutes={currentMinutes(now)} />
          <WeekGrid
            entries={entries}
            today={today}
            onEdit={(habit) => setDialog({ mode: "edit", habit })}
          />
        </>
      )}

      <HabitDialog state={dialog} onClose={() => setDialog(null)} />
    </div>
  )
}
