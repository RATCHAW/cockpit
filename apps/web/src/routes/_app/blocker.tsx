import { normalizeDomain } from "@cockpit/api/blocker"
import { Button } from "@cockpit/ui/components/button"
import { Skeleton } from "@cockpit/ui/components/skeleton"
import { Switch } from "@cockpit/ui/components/switch"
import { revalidateLogic } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { parseResponse } from "hono/client"
import { PlugIcon, ShieldBanIcon, Trash2Icon } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { z } from "zod"

import { useAppForm } from "~/hooks/form"
import { api } from "~/lib/api"
import { blockerQueryOptions, syncedAgo, type Blocker, type BlockedSite } from "~/lib/blocker"

export const Route = createFileRoute("/_app/blocker")({
  loader: ({ context }) => context.queryClient.prefetchQuery(blockerQueryOptions),
  head: () => ({ meta: [{ title: "Site blocker · Cockpit" }] }),
  component: BlockerPage,
})

const domainSchema = z.object({
  domain: z.string().refine((value) => normalizeDomain(value) !== null, {
    message: "Enter a domain like youtube.com.",
  }),
})

class SiteTakenError extends Error {}

function BlockerPage() {
  const blocker = useQuery(blockerQueryOptions)

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-8">
      <header className="grid gap-3">
        <h1 className="font-display text-display-md sm:text-display-xl">Site blocker</h1>
        <p className="text-body-md text-body">
          Keep distracting sites out of reach. The Cockpit extension blocks them in Chrome.
        </p>
        {blocker.data ? <SyncStatus lastSyncedAt={blocker.data.lastSyncedAt} /> : null}
      </header>

      {blocker.isError ? (
        <div role="alert" className="grid justify-items-start gap-3 rounded-xl bg-canvas-soft p-6">
          <p className="text-body-sm text-body">Couldn't load your blocked sites. Try again.</p>
          <Button variant="outline" onClick={() => void blocker.refetch()}>
            Retry
          </Button>
        </div>
      ) : !blocker.data ? (
        <div className="grid gap-4" aria-label="Loading blocked sites">
          <Skeleton className="h-24 rounded-xl bg-canvas-soft" />
          <Skeleton className="h-64 rounded-xl bg-canvas-soft" />
        </div>
      ) : (
        <>
          <GlobalSwitch enabled={blocker.data.enabled} />
          <section className="grid gap-6 rounded-xl bg-canvas-soft p-6">
            <AddSiteForm />
            <SiteList sites={blocker.data.sites} />
          </section>
        </>
      )}
    </div>
  )
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

function SyncStatus({ lastSyncedAt }: { lastSyncedAt: string | null }) {
  const now = useNow(30_000)
  return (
    <p className="flex items-start gap-2 text-body-sm text-body">
      <PlugIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-mute" />
      {lastSyncedAt ? (
        <span>
          Extension synced{" "}
          <time dateTime={lastSyncedAt} title={new Date(lastSyncedAt).toLocaleString()}>
            {syncedAgo(lastSyncedAt, now)}
          </time>
        </span>
      ) : (
        <span>
          The extension hasn't connected yet. Build it from{" "}
          <code className="rounded-sm bg-canvas-soft px-1.5 py-0.5 text-caption">
            apps/extension
          </code>
          , load it in Chrome, and stay signed in to Cockpit there.
        </span>
      )}
    </p>
  )
}

function useOptimisticBlocker() {
  const queryClient = useQueryClient()
  const key = blockerQueryOptions.queryKey
  return {
    apply: async (update: (data: Blocker) => Blocker) => {
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData(key)
      if (previous) queryClient.setQueryData(key, update(previous))
      return () => queryClient.setQueryData(key, previous)
    },
    settle: () => queryClient.invalidateQueries({ queryKey: key }),
    set: (update: (data: Blocker) => Blocker) =>
      queryClient.setQueryData(key, (data) => (data ? update(data) : data)),
  }
}

function GlobalSwitch({ enabled }: { enabled: boolean }) {
  const id = useId()
  const cache = useOptimisticBlocker()
  const toggle = useMutation({
    mutationFn: (next: boolean) => parseResponse(api.blocker.$patch({ json: { enabled: next } })),
    onMutate: (next) => cache.apply((data) => ({ ...data, enabled: next })),
    onError: (_error, _next, rollback) => {
      rollback?.()
      toast.error("Couldn't change the blocker. Try again.")
    },
    onSettled: () => cache.settle(),
  })

  return (
    <section className="flex items-center justify-between gap-6 rounded-xl bg-canvas-soft p-6">
      <div className="grid gap-1">
        <label htmlFor={id} className="text-display-xs">
          {enabled ? "Blocking is on" : "Blocking is off"}
        </label>
        <p className="text-body-sm text-body">
          {enabled
            ? "The extension blocks every site you've switched on below."
            : "Every site loads normally. Your list stays here for when you turn it back on."}
        </p>
      </div>
      <Switch id={id} checked={enabled} onCheckedChange={(next) => toggle.mutate(next)} />
    </section>
  )
}

function AddSiteForm() {
  const cache = useOptimisticBlocker()
  const add = useMutation({
    mutationFn: async (domain: string) => {
      const res = await api.blocker.sites.$post({ json: { domain } })
      if (res.status === 409) throw new SiteTakenError((await res.json()).error)
      return parseResponse(res)
    },
    onSuccess: (site) => {
      cache.set((data) => ({
        ...data,
        sites: [...data.sites, site].sort((a, b) => a.domain.localeCompare(b.domain)),
      }))
      void cache.settle()
    },
  })

  const form = useAppForm({
    defaultValues: { domain: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: domainSchema },
    onSubmit: async ({ value, formApi }) => {
      try {
        const site = await add.mutateAsync(value.domain)
        toast.success(`Blocking ${site.domain}`)
        formApi.reset()
      } catch (error) {
        // Cleared by TanStack Form as soon as the user types a valid value.
        formApi.setFieldMeta("domain", (meta) => ({
          ...meta,
          errorMap: {
            ...meta.errorMap,
            onSubmit:
              error instanceof SiteTakenError
                ? error.message
                : "Couldn't add that site. Try again.",
          },
        }))
      }
    },
  })

  return (
    <form
      noValidate
      className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppField name="domain">
        {(field) => (
          <field.TextField
            label="Add a site"
            placeholder="youtube.com"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="url"
          />
        )}
      </form.AppField>
      <form.AppForm>
        <form.SubmitButton pendingLabel="Adding…" pending={add.isPending} className="sm:mt-5.5">
          Block site
        </form.SubmitButton>
      </form.AppForm>
    </form>
  )
}

function SiteList({ sites }: { sites: BlockedSite[] }) {
  if (sites.length === 0) {
    return (
      <div className="grid justify-items-start gap-3 border-t border-border pt-6">
        <ShieldBanIcon aria-hidden className="size-8 text-body" />
        <p className="max-w-md text-body-md text-body">
          Nothing blocked yet. Add the sites that pull you away, and subdomains come along too.
        </p>
      </div>
    )
  }
  return (
    <ul className="grid border-t border-border" aria-label="Blocked sites">
      {sites.map((site) => (
        <SiteRow key={site.id} site={site} />
      ))}
    </ul>
  )
}

function SiteRow({ site }: { site: BlockedSite }) {
  const cache = useOptimisticBlocker()
  const withSite = (data: Blocker, update: (site: BlockedSite) => BlockedSite | null) => ({
    ...data,
    sites: data.sites.flatMap((item) => {
      if (item.id !== site.id) return [item]
      const next = update(item)
      return next ? [next] : []
    }),
  })

  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      parseResponse(api.blocker.sites[":id"].$patch({ param: { id: site.id }, json: { enabled } })),
    onMutate: (enabled) => cache.apply((data) => withSite(data, (item) => ({ ...item, enabled }))),
    onError: (_error, _enabled, rollback) => {
      rollback?.()
      toast.error(`Couldn't update ${site.domain}. Try again.`)
    },
    onSettled: () => cache.settle(),
  })

  const remove = useMutation({
    mutationFn: () => parseResponse(api.blocker.sites[":id"].$delete({ param: { id: site.id } })),
    onSuccess: () => {
      cache.set((data) => withSite(data, () => null))
      void cache.settle()
      toast.success(`Removed ${site.domain}`)
    },
    onError: () => toast.error(`Couldn't remove ${site.domain}. Try again.`),
  })

  return (
    <li className="flex items-center gap-4 border-b border-border py-4 last:border-b-0">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-body-md font-semibold">{site.domain}</span>
        <span className="text-caption text-mute">
          {site.enabled ? "Blocked, with subdomains" : "Paused"}
        </span>
      </div>
      <Switch
        checked={site.enabled}
        onCheckedChange={(enabled) => toggle.mutate(enabled)}
        aria-label={`Block ${site.domain}`}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-negative-darkest"
        disabled={remove.isPending}
        aria-label={`Remove ${site.domain}`}
        onClick={() => remove.mutate()}
      >
        <Trash2Icon />
      </Button>
    </li>
  )
}
