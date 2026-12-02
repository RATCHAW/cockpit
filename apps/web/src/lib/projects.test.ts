import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { Habit } from "./projects"

// The API client reads window.location when ./projects loads; Node has no window.
Object.assign(globalThis, { window: { location: { origin: "http://localhost" } } })
const { describeSchedule, habitStatus, isScheduledOn } = await import("./projects")

const MONDAY = "2026-11-30"
const TUESDAY = "2026-12-01"
const WEDNESDAY = "2026-12-02"
const SUNDAY = "2026-12-06"

const at = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

function habit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: "h",
    projectId: "p",
    name: "Run",
    cadence: "daily",
    target: 1,
    days: [1, 2, 3, 4, 5, 6, 7],
    time: null,
    durationMinutes: null,
    streak: 0,
    checkins: [],
    onTime: null,
    ...overrides,
  }
}

describe("isScheduledOn", () => {
  it("maps Sunday to ISO weekday 7", () => {
    const sundays = habit({ days: [7] })
    assert.equal(isScheduledOn(sundays, SUNDAY), true)
    assert.equal(isScheduledOn(sundays, MONDAY), false)
  })

  it("maps Monday to ISO weekday 1", () => {
    const mondays = habit({ days: [1] })
    assert.equal(isScheduledOn(mondays, MONDAY), true)
    assert.equal(isScheduledOn(mondays, TUESDAY), false)
  })

  it("schedules weekly habits on every day, whatever their days", () => {
    assert.equal(isScheduledOn(habit({ cadence: "weekly", target: 3, days: [1] }), TUESDAY), true)
  })
})

describe("describeSchedule", () => {
  it("lists set days with time and duration", () => {
    assert.equal(
      describeSchedule(habit({ days: [1, 3, 5], time: "07:00", durationMinutes: 30 })),
      "Mon, Wed, Fri · 07:00 · 30 min",
    )
  })

  it("names the day for each ISO number, Sunday last", () => {
    assert.equal(describeSchedule(habit({ days: [1, 7] })), "Mon, Sun")
  })

  it("collapses all seven days, weekdays and weekends", () => {
    assert.equal(describeSchedule(habit({ time: "21:30" })), "Every day · 21:30")
    assert.equal(describeSchedule(habit({ days: [1, 2, 3, 4, 5] })), "Weekdays")
    assert.equal(describeSchedule(habit({ days: [6, 7] })), "Weekends")
  })

  it("describes weekly habits by their target, not their stored days", () => {
    assert.equal(describeSchedule(habit({ cadence: "weekly", target: 3 })), "3× a week")
    assert.equal(describeSchedule(habit({ cadence: "weekly", target: 1 })), "Once a week")
  })

  it("formats hour-long durations", () => {
    assert.equal(
      describeSchedule(habit({ time: "06:30", durationMinutes: 90 })),
      "Every day · 06:30 · 1 h 30 min",
    )
  })
})

describe("habitStatus", () => {
  const block = habit({ time: "07:00", durationMinutes: 30 })
  const point = habit({ time: "07:00" })

  it("is now inside a block, even past the on-time window", () => {
    assert.deepEqual(habitStatus(block, WEDNESDAY, at("07:10")), { kind: "now" })
    const long = habit({ time: "07:00", durationMinutes: 60 })
    assert.deepEqual(habitStatus(long, WEDNESDAY, at("07:45")), { kind: "now" })
  })

  it("is upcoming before a block starts, counting to its start", () => {
    assert.deepEqual(habitStatus(block, WEDNESDAY, at("06:50")), {
      kind: "upcoming",
      inMinutes: 10,
    })
  })

  it("is late once a block ends, counting from its start", () => {
    assert.deepEqual(habitStatus(block, WEDNESDAY, at("07:30")), { kind: "late", byMinutes: 30 })
    assert.deepEqual(habitStatus(block, WEDNESDAY, at("07:45")), { kind: "late", byMinutes: 45 })
  })

  it("treats the on-time window either side of a point time as now", () => {
    assert.deepEqual(habitStatus(point, WEDNESDAY, at("06:40")), { kind: "now" })
    assert.deepEqual(habitStatus(point, WEDNESDAY, at("07:30")), { kind: "now" })
  })

  it("is late 31 minutes past a point time", () => {
    assert.deepEqual(habitStatus(point, WEDNESDAY, at("07:31")), { kind: "late", byMinutes: 31 })
  })

  it("is upcoming before a point time's window opens", () => {
    assert.deepEqual(habitStatus(point, WEDNESDAY, at("06:15")), {
      kind: "upcoming",
      inMinutes: 45,
    })
  })

  it("is done once checked in today, however late", () => {
    const done = habit({ time: "07:00", checkins: [WEDNESDAY] })
    assert.deepEqual(habitStatus(done, WEDNESDAY, at("22:00")), { kind: "done" })
  })

  it("rests on a day outside the schedule, even past its time", () => {
    const mwf = habit({ days: [1, 3, 5], time: "07:00" })
    assert.deepEqual(habitStatus(mwf, TUESDAY, at("22:00")), { kind: "rest" })
  })

  it("is anytime when scheduled without a time", () => {
    assert.deepEqual(habitStatus(habit(), WEDNESDAY, at("22:00")), { kind: "anytime" })
  })

  it("marks a weekly habit done once this week's target is met", () => {
    const weekly = habit({ cadence: "weekly", target: 2, checkins: [MONDAY, TUESDAY] })
    assert.deepEqual(habitStatus(weekly, WEDNESDAY, at("09:00")), { kind: "done" })
  })

  it("does not count last week's check-ins toward this week's target", () => {
    const weekly = habit({ cadence: "weekly", target: 2, checkins: ["2026-11-29", MONDAY] })
    assert.deepEqual(habitStatus(weekly, WEDNESDAY, at("09:00")), { kind: "anytime" })
  })
})
