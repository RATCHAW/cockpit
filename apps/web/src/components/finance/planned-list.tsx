import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@cockpit/ui/components/alert-dialog"
import { Badge } from "@cockpit/ui/components/badge"
import { Button } from "@cockpit/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@cockpit/ui/components/dropdown-menu"
import { Skeleton } from "@cockpit/ui/components/skeleton"
import { cn } from "@cockpit/ui/lib/utils"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { parseResponse } from "hono/client"
import { CheckIcon, EllipsisIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { api } from "~/lib/api"
import {
  financeKey,
  formatDate,
  formatMoney,
  isoDate,
  type Account,
  type Plan,
  type PlanList,
} from "~/lib/finance"

/** One-off expenses and income you expect. Planned expenses are held back from what's free to spend. */
export function PlannedList({
  data,
  accounts,
  onAdd,
  onEdit,
  onBook,
}: {
  data: PlanList | undefined
  accounts: Account[] | undefined
  onAdd: () => void
  onEdit: (plan: Plan) => void
  onBook: (plan: Plan) => void
}) {
  const queryClient = useQueryClient()
  const [confirmDrop, setConfirmDrop] = useState<Plan | null>(null)
  const today = isoDate(new Date())
  const thisYear = today.slice(0, 4)

  const drop = useMutation({
    mutationFn: (plan: Plan) =>
      parseResponse(api.finance.planned[":id"].$delete({ param: { id: plan.id } })),
    onSuccess: async () => {
      setConfirmDrop(null)
      await queryClient.invalidateQueries({ queryKey: financeKey })
      toast.success("Plan dropped")
    },
    onError: () => toast.error("Couldn't drop the plan. Try again."),
  })

  return (
    <section
      className="grid content-start gap-5 rounded-xl bg-canvas p-6"
      aria-labelledby="planned-title"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="planned-title" className="text-display-xs">
            Planned
          </h2>
          {data && data.totals.expense > 0 ? (
            <p className="text-body-sm text-body">
              <span className="font-semibold text-ink tabular-nums">
                {formatMoney(data.totals.expense, data.currency)}
              </span>{" "}
              held back from what's free to spend.
            </p>
          ) : null}
        </div>
        <Button variant="secondary" size="icon-sm" onClick={onAdd} aria-label="Plan ahead">
          <PlusIcon />
        </Button>
      </header>

      {!data ? (
        <div className="grid gap-3">
          {Array.from({ length: 2 }, (_, i) => (
            <Skeleton key={i} className="h-12 bg-canvas-soft" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <p className="rounded-lg bg-canvas-soft p-4 text-body-sm text-body">
          A trip next month, a repair, last month's overspend: plan it here and the money stops
          counting as free to spend.
        </p>
      ) : (
        <ul className="-mx-3 grid">
          {data.items.map((plan) => {
            const income = plan.kind === "income"
            const account = plan.accountId
              ? accounts?.find((a) => a.id === plan.accountId)
              : undefined
            return (
              <li key={plan.id} className="flex items-center gap-3 rounded-md py-2 pr-1 pl-3">
                <div className="grid min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-body-md font-semibold">{plan.description}</span>
                    {plan.date < today ? <Badge>Past due</Badge> : null}
                  </span>
                  <span className="truncate text-body-sm text-body">
                    {formatDate(plan.date, {
                      month: "short",
                      day: "numeric",
                      year: plan.date.slice(0, 4) === thisYear ? undefined : "numeric",
                    })}
                    {` · ${plan.category}`}
                    {account ? ` · ${account.name}` : null}
                  </span>
                </div>
                <div className="grid shrink-0 justify-items-end">
                  <span
                    className={cn(
                      "text-body-md font-semibold tabular-nums",
                      income && "text-positive-deep",
                    )}
                  >
                    {formatMoney(income ? plan.converted : -plan.converted, data.currency, {
                      sign: true,
                    })}
                  </span>
                  {plan.currency !== data.currency ? (
                    <span className="text-body-sm text-mute tabular-nums">
                      {formatMoney(plan.amount, plan.currency)}
                    </span>
                  ) : null}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Actions for ${plan.description}`}
                    >
                      <EllipsisIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="rounded-lg">
                    <DropdownMenuItem onSelect={() => onBook(plan)}>
                      <CheckIcon />
                      {income ? "Mark received" : "Mark paid"}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onEdit(plan)}>
                      <PencilIcon />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDrop(plan)}>
                      <Trash2Icon />
                      Drop
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )
          })}
        </ul>
      )}

      <AlertDialog
        open={confirmDrop !== null}
        onOpenChange={(open) => !open && setConfirmDrop(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Drop “{confirmDrop?.description}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDrop?.kind === "income"
                ? "It stops counting as expected income. Nothing is logged."
                : "Its money goes back to what's free to spend. Nothing is logged, so use this when it isn't happening or you've already logged the spending."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={drop.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (confirmDrop) drop.mutate(confirmDrop)
              }}
            >
              Drop plan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
