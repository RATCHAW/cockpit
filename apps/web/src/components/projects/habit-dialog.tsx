import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cockpit/ui/components/dialog"
import { Tabs, TabsList, TabsTrigger } from "@cockpit/ui/components/tabs"
import { cn } from "@cockpit/ui/lib/utils"
import { revalidateLogic } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { parseResponse } from "hono/client"
import { useId, useRef } from "react"
import { toast } from "sonner"
import { z } from "zod"

import { FormAlert } from "~/components/form-alert"
import { useAppForm } from "~/hooks/form"
import { api } from "~/lib/api"
import {
  formatMinutes,
  HABIT_CADENCES,
  HABIT_DURATIONS,
  projectsKey,
  projectsQueryOptions,
  WEEKDAY_NAMES,
  WEEKDAYS,
  type Habit,
  type HabitCadence,
  type Project,
  type Weekday,
} from "~/lib/projects"

/** Without a project, the dialog asks which active project the habit belongs to. */
export type HabitDialogState =
  { mode: "create"; project: Pick<Project, "id" | "name"> | null } | { mode: "edit"; habit: Habit }

const NO_DURATION = "none"

const formSchema = z
  .object({
    name: z.string().trim().min(1, "What will you do?").max(80, "Keep it under 80 characters."),
    projectId: z.string().min(1, "Pick a project."),
    cadence: z.enum(HABIT_CADENCES),
    target: z.string(),
    days: z.array(z.literal(WEEKDAYS)),
    time: z.string(),
    duration: z.string(),
  })
  .refine((v) => v.cadence === "weekly" || v.days.length > 0, {
    path: ["days"],
    message: "Pick at least one day.",
  })

type FormValues = z.infer<typeof formSchema>

const targetOptions = Array.from({ length: 7 }, (_, i) => ({
  value: String(i + 1),
  label: i === 0 ? "Once a week" : `${i + 1} days a week`,
}))

export function HabitDialog({
  state,
  onClose,
}: {
  state: HabitDialogState | null
  onClose: () => void
}) {
  const opener = useRef<HTMLElement | null>(null)
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={() => {
          opener.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null
        }}
        onCloseAutoFocus={(e) => {
          if (!opener.current?.isConnected) return
          e.preventDefault()
          opener.current.focus()
        }}
      >
        {state ? (
          <>
            <DialogHeader>
              <DialogTitle>{state.mode === "create" ? "Add a habit" : "Edit habit"}</DialogTitle>
              {state.mode === "create" ? (
                <DialogDescription>
                  A small thing you do regularly to move {state.project?.name ?? "a project"}{" "}
                  forward.
                </DialogDescription>
              ) : null}
            </DialogHeader>
            <HabitForm state={state} onDone={onClose} />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function HabitForm({ state, onDone }: { state: HabitDialogState; onDone: () => void }) {
  const queryClient = useQueryClient()
  const pickProject = state.mode === "create" && state.project === null
  const projects = useQuery({ ...projectsQueryOptions(), enabled: pickProject })
  const projectOptions = pickProject
    ? (projects.data?.items ?? [])
        .filter((p) => p.status === "active")
        .map((p) => ({ value: p.id, label: `${p.emoji} ${p.name}` }))
    : null

  const save = useMutation({
    mutationFn: async (values: FormValues) => {
      const time = values.time || null
      const fields = {
        name: values.name.trim(),
        cadence: values.cadence,
        target: values.cadence === "daily" ? 1 : Number(values.target),
        days: values.cadence === "daily" ? values.days.toSorted((a, b) => a - b) : [...WEEKDAYS],
        time,
        durationMinutes:
          time === null || values.duration === NO_DURATION ? null : Number(values.duration),
      }
      if (state.mode === "edit") {
        await parseResponse(
          api.habits[":id"].$patch({ param: { id: state.habit.id }, json: fields }),
        )
        return "Habit updated"
      }
      await parseResponse(api.habits.$post({ json: { ...fields, projectId: values.projectId } }))
      return "Habit added"
    },
    onSuccess: async (message) => {
      await queryClient.invalidateQueries({ queryKey: projectsKey })
      toast.success(message)
      onDone()
    },
  })

  const form = useAppForm({
    defaultValues: (state.mode === "edit"
      ? {
          name: state.habit.name,
          projectId: state.habit.projectId,
          cadence: state.habit.cadence,
          target: String(state.habit.cadence === "weekly" ? state.habit.target : 3),
          days: state.habit.days,
          time: state.habit.time ?? "",
          duration: String(state.habit.durationMinutes ?? NO_DURATION),
        }
      : {
          name: "",
          projectId: state.project?.id ?? "",
          cadence: "daily",
          target: "3",
          days: [...WEEKDAYS],
          time: "",
          duration: NO_DURATION,
        }) satisfies FormValues as FormValues,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: formSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value).catch(() => {})
    },
  })

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      {save.error ? (
        <FormAlert>Couldn't save that. Check your connection and try again.</FormAlert>
      ) : null}

      <form.AppField name="name">
        {(field) => (
          <field.TextField
            label="Habit"
            autoComplete="off"
            placeholder="e.g. Send one proposal, Go for a run"
            autoFocus={state.mode === "create"}
          />
        )}
      </form.AppField>

      {projectOptions ? (
        <form.AppField name="projectId">
          {(field) => (
            <field.SelectField
              label="Project"
              placeholder="Choose a project"
              options={projectOptions}
            />
          )}
        </form.AppField>
      ) : null}

      <form.Field name="cadence">
        {(field) => (
          <Tabs
            value={field.state.value}
            onValueChange={(v) => field.handleChange(v as HabitCadence)}
          >
            <TabsList className="w-full" aria-label="How often">
              <TabsTrigger value="daily">On set days</TabsTrigger>
              <TabsTrigger value="weekly">Some days a week</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </form.Field>

      <form.Subscribe selector={(s) => s.values.cadence}>
        {(cadence) =>
          cadence === "weekly" ? (
            <form.AppField name="target">
              {(field) => <field.SelectField label="How many days" options={targetOptions} />}
            </form.AppField>
          ) : (
            <form.Field name="days">
              {(field) => (
                <DayPicker
                  value={field.state.value}
                  onChange={(days) => {
                    field.handleChange(days)
                    field.handleBlur()
                  }}
                  error={fieldError(field.state.meta.errors)}
                />
              )}
            </form.Field>
          )
        }
      </form.Subscribe>

      <form.AppField name="time">
        {(field) => (
          <field.TextField
            label="Time"
            type="time"
            hint={
              field.state.value ? (
                <button
                  type="button"
                  className="text-body-sm font-semibold text-body underline-offset-2 hover:text-ink hover:underline"
                  onClick={() => field.handleChange("")}
                >
                  Make it anytime
                </button>
              ) : (
                <span className="text-body-sm text-mute">Anytime</span>
              )
            }
          />
        )}
      </form.AppField>

      <form.Subscribe selector={(s) => s.values.time !== ""}>
        {(timed) =>
          timed ? (
            <form.AppField name="duration">
              {(field) => (
                <field.SelectField
                  label="Duration"
                  options={durationOptions(state.mode === "edit" ? state.habit : null)}
                />
              )}
            </form.AppField>
          ) : null
        }
      </form.Subscribe>

      <DialogFooter className="pt-1">
        <form.AppForm>
          <form.SubmitButton pendingLabel="Saving…" pending={save.isPending} className="sm:w-auto">
            {state.mode === "create" ? "Add habit" : "Save changes"}
          </form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  )
}

function durationOptions(habit: Habit | null) {
  const minutes = new Set<number>(HABIT_DURATIONS)
  if (habit?.durationMinutes) minutes.add(habit.durationMinutes)
  return [
    { value: NO_DURATION, label: "No set length" },
    ...[...minutes]
      .sort((a, b) => a - b)
      .map((m) => ({ value: String(m), label: formatMinutes(m) })),
  ]
}

function fieldError(errors: readonly unknown[]) {
  const error = errors[0] as { message?: string } | string | undefined
  return typeof error === "string" ? error : error?.message
}

function DayPicker({
  value,
  onChange,
  error,
}: {
  value: readonly Weekday[]
  onChange: (days: Weekday[]) => void
  error: string | undefined
}) {
  const id = useId()
  const selected = new Set(value)
  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={error ? `${id}-error` : undefined}
      className="grid gap-2"
    >
      <span id={`${id}-label`} className="text-sm leading-none font-semibold">
        Days
      </span>
      <div className="grid max-w-[18.5rem] grid-cols-7 gap-1.5">
        {WEEKDAYS.map((day) => {
          const on = selected.has(day)
          return (
            <button
              key={day}
              type="button"
              aria-pressed={on}
              aria-label={WEEKDAY_NAMES[day]}
              onClick={() => onChange(on ? value.filter((d) => d !== day) : [...value, day])}
              className={cn(
                "grid aspect-square w-full max-w-10 place-items-center rounded-full border-[1.5px] text-body-sm font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-out motion-safe:active:scale-[0.97]",
                "focus-visible:ring-[3px] focus-visible:ring-ink/20 focus-visible:outline-none",
                on
                  ? "border-ink bg-ink text-canvas"
                  : "border-mute/60 bg-canvas text-body hover:border-ink hover:text-ink",
              )}
            >
              {WEEKDAY_NAMES[day][0]}
            </button>
          )
        })}
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-body-sm text-negative-darkest">
          {error}
        </p>
      ) : null}
    </div>
  )
}
