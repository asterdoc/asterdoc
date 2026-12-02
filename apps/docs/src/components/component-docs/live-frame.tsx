import { ClientOnly } from '@tanstack/react-router'
import type { ReactNode } from 'react'

/**
 * Shared chrome for a live, client-only render: a bordered card, and a
 * fallback shown before hydration (or with JS disabled, per the spec's
 * accepted no-JS degradation — everything except the live render still
 * shows).
 *
 * The rendered content is set in Geist, from the `@font-face` rules the docs
 * site loads. `Pages` measures with the faces it finds and refuses text set in
 * a generic family, because each computer draws that in its own font and the
 * PDF would break onto other pages than the preview.
 */
export function LiveFrame({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-4 overflow-hidden rounded-lg border border-fd-border bg-white">
      <ClientOnly fallback={<LiveFrameFallback />}>
        <div className="p-6" style={{ fontFamily: '"Geist Variable", sans-serif' }}>
          {children}
        </div>
      </ClientOnly>
    </div>
  )
}

function LiveFrameFallback() {
  return (
    <div className="flex h-32 items-center justify-center p-6 text-sm text-fd-muted-foreground">
      Rendering live preview requires JavaScript.
    </div>
  )
}
