import { schema } from "@cockpit/db"
import { and, eq } from "drizzle-orm"
import { Effect } from "effect"

import { NotFoundError } from "./openapi"
import { Db } from "./services"

export const assertOwnedProject = (userId: string, projectId: string) =>
  Db.use((db) =>
    db.query((db) =>
      db
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(and(eq(schema.project.id, projectId), eq(schema.project.userId, userId))),
    ),
  ).pipe(
    Effect.flatMap(([row]) =>
      row ? Effect.void : Effect.fail(new NotFoundError({ entity: "project" })),
    ),
  )
