import { useEffect, useState } from "react"

const MINUTE = 60_000

/** The current time, updated at the start of every minute. */
export function useNow() {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      timer = setTimeout(
        () => {
          setNow(new Date())
          schedule()
        },
        MINUTE - (Date.now() % MINUTE),
      )
    }
    schedule()
    return () => clearTimeout(timer)
  }, [])

  return now
}
