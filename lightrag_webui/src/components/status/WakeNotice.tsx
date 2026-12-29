import { useEffect, useState } from 'react'
import { Loader2Icon } from 'lucide-react'
import { useBackendState } from '@/stores/state'

/**
 * Non-blocking hint while the free-tier API server cold-starts: shown when the
 * health check fails or has not answered within 1.5 s, gone once it is healthy.
 */
export default function WakeNotice() {
  const health = useBackendState.use.health()
  const status = useBackendState.use.status()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 1500)
    return () => clearTimeout(t)
  }, [])
  const waking = !health || (status === null && slow)

  return (
    <div role="status" className="pointer-events-none fixed top-24 left-1/2 md:top-14 z-50 w-max max-w-[calc(100%-2rem)] -translate-x-1/2">
      {waking && (
        <p className="bg-card text-card-foreground flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-md">
          <Loader2Icon className="text-primary size-4 shrink-0 animate-spin" aria-hidden="true" />
          Waking up the server (free tier, about 30 to 60 s). Explore works meanwhile.
        </p>
      )}
    </div>
  )
}
