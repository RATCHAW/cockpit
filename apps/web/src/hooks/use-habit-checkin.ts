import { useMutation, useQueryClient } from "@tanstack/react-query"
import { parseResponse } from "hono/client"
import { toast } from "sonner"

import { api } from "~/lib/api"
import { isoDate } from "~/lib/finance"
import {
  currentMinutes,
  formatTimeOfDay,
  projectsKey,
  toggleCheckin,
  type ProjectList,
} from "~/lib/projects"

type Vars = { habitId: string; date: string; done: boolean }
type Stamped = Vars & { at: string | undefined }

const checkinKey = ["habit-checkin"] as const

/** The last request per habit and day, so a quick check-then-undo reaches the server in order. */
const inFlight = new Map<string, Promise<unknown>>()

function send({ habitId, date, done, at }: Stamped) {
  const req = { param: { id: habitId, date } }
  return parseResponse(
    done
      ? api.habits[":id"].checkins[":date"].$put({ ...req, query: at ? { at } : {} })
      : api.habits[":id"].checkins[":date"].$delete(req),
  )
}

/**
 * Marks a habit done (or not) for a day. Updates the UI immediately — it's the most frequent
 * action in the section — then refetches so streaks catch up. Checking in today records the
 * local time of the click, which the on-time stat is measured from.
 */
export function useHabitCheckin() {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationKey: checkinKey,
    mutationFn: (vars: Stamped) => {
      const key = `${vars.habitId}:${vars.date}`
      const request = (inFlight.get(key) ?? Promise.resolve())
        .catch(() => {})
        .then(() => send(vars))
      inFlight.set(key, request)
      return request.finally(() => {
        if (inFlight.get(key) === request) inFlight.delete(key)
      })
    },
    onMutate: async ({ habitId, date, done }) => {
      await queryClient.cancelQueries({ queryKey: projectsKey })
      queryClient.setQueriesData<ProjectList>({ queryKey: projectsKey }, (data) =>
        data ? toggleCheckin(data, habitId, date, done) : data,
      )
    },
    onError: (_error, { habitId, date, done }) => {
      // Undo just this toggle: restoring a snapshot would also wipe other pending check-ins.
      queryClient.setQueriesData<ProjectList>({ queryKey: projectsKey }, (data) =>
        data ? toggleCheckin(data, habitId, date, !done) : data,
      )
      toast.error("Couldn't save that check-in. Try again.")
    },
    onSettled: () => {
      // A refetch while another check-in is still pending would drop its optimistic state.
      if (queryClient.isMutating({ mutationKey: checkinKey }) === 1) {
        return queryClient.invalidateQueries({ queryKey: projectsKey })
      }
    },
  })

  return {
    mutate: (vars: Vars) => {
      const now = new Date()
      const at = vars.date === isoDate(now) ? formatTimeOfDay(currentMinutes(now)) : undefined
      mutation.mutate({ ...vars, at })
    },
  }
}
