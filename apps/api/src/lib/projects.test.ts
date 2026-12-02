import assert from "node:assert/strict"
import { test } from "node:test"

import { WEEKDAYS } from "../shared/projects"
import { onTimeStat, streak } from "./projects"

const monday = "2026-12-07"
const friday = "2026-12-04"
const wednesday = "2026-12-02"
const daily = { cadence: "daily", target: 1, days: [1, 3, 5] } as const

test("daily streak skips rest days and excludes check-ins on those days", () => {
  const checkins = new Set([friday, wednesday, "2026-12-03", "2026-12-06"])
  assert.equal(streak(daily, checkins, monday), 2)
  checkins.add(monday)
  assert.equal(streak(daily, checkins, monday), 3)
  assert.equal(streak(daily, checkins, "2026-12-08"), 3)
})

test("a missed scheduled day breaks a daily streak", () => {
  const checkins = new Set([monday, wednesday, "2026-12-06"])
  assert.equal(streak(daily, checkins, monday), 1)
})

test("weekly streaks count completed weeks and ignore future check-ins", () => {
  const weekly = { cadence: "weekly", target: 2, days: WEEKDAYS } as const
  const checkins = new Set([monday, "2026-12-09", friday, wednesday])
  assert.equal(streak(weekly, checkins, monday), 1)
  assert.equal(streak(weekly, checkins, "2026-12-09"), 2)
})

test("on-time rates include both 30-minute thresholds and use the current habit time", () => {
  const checkins = [
    { date: monday, time: "06:30:00" },
    { date: friday, time: "07:30:00" },
    { date: wednesday, time: "07:31:00" },
    { date: "2026-12-01", time: "06:29:00" },
  ]
  assert.deepEqual(onTimeStat("07:00", checkins, monday), { hits: 2, of: 4 })
  assert.deepEqual(onTimeStat("09:00", checkins, monday), { hits: 0, of: 4 })
})

test("on-time rates only count timed check-ins from the last 30 days including today", () => {
  const checkins = [
    { date: monday, time: "07:00" },
    { date: "2026-11-08", time: "12:00" },
    { date: "2026-11-07", time: "07:00" },
    { date: "2026-12-08", time: "07:00" },
    { date: friday, time: null },
  ]
  assert.deepEqual(onTimeStat("07:00", checkins, monday), { hits: 1, of: 2 })
})

test("on-time rates distinguish anytime habits from timed habits with no check-ins", () => {
  assert.equal(onTimeStat(null, [{ date: monday, time: "07:00" }], monday), null)
  assert.deepEqual(onTimeStat("07:00", [], monday), { hits: 0, of: 0 })
})
