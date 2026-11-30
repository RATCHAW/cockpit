import { Button } from "@cockpit/ui/components/button"
import { Skeleton } from "@cockpit/ui/components/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@cockpit/ui/components/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@cockpit/ui/components/tooltip"
import { cn } from "@cockpit/ui/lib/utils"
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CalendarClockIcon,
  RepeatIcon,
  XIcon,
} from "lucide-react"
import { useMemo, useState } from "react"

import {
  formatDate,
  formatDay,
  formatMoney,
  isoDate,
  type Account,
  type Expected,
  type ExpectedItem,
  type Summary,
  type Transaction,
} from "~/lib/finance"

const PAGE = 30
type Filter = "all" | Transaction["kind"]

export function TransactionList({
  items,
  expected,
  accounts,
  currency,
  focus,
  stale = false,
  onSelect,
  onSelectExpected,
  onAdd,
}: {
  items: Transaction[] | undefined
  /** Plans and scheduled bills still to come in the period, shown above what already happened. */
  expected: Expected | undefined
  accounts: Account[] | undefined
  currency: string
  /** Set when the list is narrowed to one bar of the cash flow chart. */
  focus?: { label: string; totals: Summary["totals"] | undefined; onClear: () => void }
  /** The items are from the previous selection while the new ones load. */
  stale?: boolean
  onSelect: (transaction: Transaction) => void
  onSelectExpected: (item: ExpectedItem) => void
  onAdd: () => void
}) {
  const [filter, setFilter] = useState<Filter>("all")
  const [limit, setLimit] = useState(PAGE)

  const filtered = useMemo(
    () => (items ?? []).filter((t) => filter === "all" || t.kind === filter),
    [items, filter],
  )
  const days = useMemo(() => groupByDay(filtered.slice(0, limit)), [filtered, limit])
  const upcoming = (expected?.items ?? []).filter((e) => filter === "all" || e.kind === filter)
  const accountNames = useMemo(
    () => new Map((accounts ?? []).map((a) => [a.id, a.name])),
    [accounts],
  )

  return (
    <section
      className="grid content-start gap-5 rounded-xl bg-canvas p-6"
      aria-labelledby="transactions-title"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="transactions-title" className="text-display-xs">
            Transactions
          </h2>
          {focus ? (
            <span className="inline-flex h-8 items-center gap-1 rounded-full bg-ink pr-1 pl-3 text-body-sm font-semibold text-canvas">
              {focus.label}
              <button
                type="button"
                onClick={focus.onClear}
                aria-label={`Show the whole period instead of ${focus.label}`}
                className="grid size-6 cursor-pointer place-items-center rounded-full transition-colors duration-150 ease-out hover:bg-canvas/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </span>
          ) : null}
        </div>
        <Tabs
          value={filter}
          onValueChange={(value) => {
            setFilter(value as Filter)
            setLimit(PAGE)
          }}
        >
          <TabsList className="h-10" aria-label="Show">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="expense">Spending</TabsTrigger>
            <TabsTrigger value="income">Income</TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      {focus?.totals ? (
        <dl className="-mt-1 flex flex-wrap gap-x-6 gap-y-1 text-body-sm">
          <div className="flex gap-1.5">
            <dt className="text-body">Spent</dt>
            <dd className="font-semibold tabular-nums">
              {formatMoney(focus.totals.expense, currency)}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-body">Earned</dt>
            <dd className="font-semibold text-positive-deep tabular-nums">
              {formatMoney(focus.totals.income, currency)}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-body">Net</dt>
            <dd className="font-semibold tabular-nums">
              {formatMoney(focus.totals.net, currency, { sign: true })}
            </dd>
          </div>
        </dl>
      ) : null}

      {items && upcoming.length > 0 ? (
        <div
          className={cn(
            "grid gap-1 transition-opacity duration-200 ease-out",
            stale && "opacity-60",
          )}
        >
          <h3 className="flex items-baseline justify-between gap-3 text-caption font-semibold tracking-wide text-mute uppercase">
            Expected
            <span className="tracking-normal normal-case">
              by {formatDate(expected!.until, { month: "short", day: "numeric" })}, not counted yet
            </span>
          </h3>
          <ul className="-mx-3 grid">
            {upcoming.map((e) => (
              <li key={`${e.source}-${e.id}-${e.date}`}>
                <ExpectedRow item={e} currency={currency} onSelect={onSelectExpected} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!items ? (
        <div className="grid gap-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-14 bg-canvas-soft" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="grid justify-items-start gap-4 rounded-lg bg-canvas-soft p-6">
          <p className="text-body-md text-body">
            {focus ? `Nothing in ${focus.label}.` : "Nothing in this period yet."}
          </p>
          <Button variant="outline" size="sm" onClick={onAdd}>
            Add a transaction
          </Button>
        </div>
      ) : (
        <div
          className={cn(
            "grid gap-5 transition-opacity duration-200 ease-out",
            stale && "opacity-60",
          )}
        >
          {days.map(([day, transactions]) => (
            <div key={day} className="grid gap-1">
              <h3 className="text-caption font-semibold tracking-wide text-mute uppercase">
                {formatDay(day)}
              </h3>
              <ul className="-mx-3 grid">
                {transactions.map((t) => (
                  <li key={t.id}>
                    <TransactionRow
                      transaction={t}
                      accountName={t.accountId ? accountNames.get(t.accountId) : undefined}
                      currency={currency}
                      onSelect={onSelect}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {filtered.length > limit ? (
            <Button
              variant="secondary"
              size="sm"
              className="justify-self-center"
              onClick={() => setLimit((l) => l + PAGE * 2)}
            >
              Show more ({filtered.length - limit} left)
            </Button>
          ) : null}
        </div>
      )}
    </section>
  )
}

function TransactionRow({
  transaction: t,
  accountName,
  currency,
  onSelect,
}: {
  transaction: Transaction
  accountName: string | undefined
  currency: string
  onSelect: (transaction: Transaction) => void
}) {
  const income = t.kind === "income"
  const Icon = income ? ArrowDownLeftIcon : ArrowUpRightIcon
  return (
    <button
      type="button"
      onClick={() => onSelect(t)}
      className="flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors duration-150 ease-out hover:bg-canvas-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-full",
          income ? "bg-wise-green-pale text-positive-deep" : "bg-canvas-soft text-ink",
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-body-md font-semibold">
          <span className="truncate">{t.description}</span>
          {t.recurringId ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <RepeatIcon className="size-3.5 shrink-0 text-mute" aria-label="Scheduled" />
              </TooltipTrigger>
              <TooltipContent>Booked by a schedule</TooltipContent>
            </Tooltip>
          ) : null}
        </span>
        <span className="truncate text-body-sm text-body">
          {t.category}
          {accountName ? ` · ${accountName}` : null}
        </span>
      </span>
      <span className="grid shrink-0 justify-items-end">
        <span
          className={cn("text-body-md font-semibold tabular-nums", income && "text-positive-deep")}
        >
          {formatMoney(income ? t.converted : -t.converted, currency, { sign: true })}
        </span>
        {t.currency !== currency ? (
          <span className="text-body-sm text-mute tabular-nums">
            {formatMoney(t.amount, t.currency)}
          </span>
        ) : null}
      </span>
    </button>
  )
}

function ExpectedRow({
  item,
  currency,
  onSelect,
}: {
  item: ExpectedItem
  currency: string
  onSelect: (item: ExpectedItem) => void
}) {
  const income = item.kind === "income"
  const pastDue = item.date < isoDate(new Date())
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className="flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors duration-150 ease-out hover:bg-canvas-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span
        className="grid size-10 shrink-0 place-items-center rounded-full border border-dashed border-mute text-body"
        aria-hidden
      >
        {item.source === "plan" ? (
          <CalendarClockIcon className="size-4" />
        ) : (
          <RepeatIcon className="size-4" />
        )}
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-body-md font-semibold">{item.description}</span>
        <span className={cn("truncate text-body-sm", pastDue ? "text-warning-deep" : "text-body")}>
          {item.source === "plan" ? "Planned" : "Scheduled"}
          {" · "}
          {pastDue ? "past due, " : null}
          {formatDate(item.date, { month: "short", day: "numeric" })}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 text-body-md font-semibold text-body tabular-nums",
          income && "text-positive-deep",
        )}
      >
        {formatMoney(income ? item.converted : -item.converted, currency, { sign: true })}
      </span>
    </button>
  )
}

function groupByDay(items: Transaction[]) {
  const days = new Map<string, Transaction[]>()
  for (const t of items) {
    const list = days.get(t.date)
    if (list) list.push(t)
    else days.set(t.date, [t])
  }
  return [...days]
}
