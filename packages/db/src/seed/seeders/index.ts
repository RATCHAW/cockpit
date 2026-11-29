import type { Seeder } from "../types"
import { accountsSeeder } from "./accounts"
import { blockerSeeder } from "./blocker"
import { categoriesSeeder } from "./categories"
import { financesSeeder } from "./finances"
import { ideasSeeder } from "./ideas"
import { projectsSeeder } from "./projects"
import { pomodoroSeeder } from "./pomodoro"

/**
 * Feature seeders, run in order after the admin user is created.
 * Add one file per feature and register it here, for example:
 *
 * ```ts
 * import { seed } from "drizzle-seed"
 * import { transaction } from "../../schema"
 *
 * export const financesSeeder: Seeder = {
 *   name: "finances",
 *   run: ({ db, admin }) =>
 *     seed(db, { transaction }, { seed: 1 }).refine((f) => ({
 *       transaction: {
 *         count: 200,
 *         columns: {
 *           userId: f.default({ defaultValue: admin.id }),
 *           amount: f.number({ minValue: -500, maxValue: 3000, precision: 100 }),
 *         },
 *       },
 *     })),
 * }
 * ```
 */
// Accounts come first so the finance demo can say which account each transaction used.
export const seeders: Seeder[] = [
  accountsSeeder,
  categoriesSeeder,
  financesSeeder,
  projectsSeeder,
  pomodoroSeeder,
  ideasSeeder,
  blockerSeeder,
]
