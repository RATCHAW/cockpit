/**
 * Project, habit and task constants shared by the API and the web app (`@cockpit/api/projects`).
 * Keep this file free of server-only imports — it ends up in the browser bundle.
 */

export const PROJECT_STATUSES = ["active", "paused", "done"] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const HABIT_CADENCES = ["daily", "weekly"] as const
export type HabitCadence = (typeof HABIT_CADENCES)[number]

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
export type Weekday = (typeof WEEKDAYS)[number]

export const ON_TIME_WINDOW_MINUTES = 30
export const CONSISTENCY_DAYS = 30
export const HABIT_DURATIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const

export const TASK_STATUSES = ["todo", "doing", "done"] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

/** How far back each habit's check-ins are returned with the project list. */
export const HABIT_HISTORY_WEEKS = 26
export const HABIT_HISTORY_DAYS = HABIT_HISTORY_WEEKS * 7

/** Suggestions in the project form. Any single emoji is accepted. */
export const PROJECT_EMOJIS = [
  "🏃",
  "💼",
  "💻",
  "🎓",
  "📚",
  "💪",
  "🧘",
  "🚀",
  "💰",
  "🏠",
  "✈️",
  "🎨",
  "🎸",
  "🌱",
  "🧠",
  "🗣️",
  "✍️",
  "📈",
  "🛠️",
  "❤️",
] as const
