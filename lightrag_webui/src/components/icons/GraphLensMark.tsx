/** GraphLens mark: an entity node with one relation in orbit. Decorative; the brand text names it. */
export default function GraphLensMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <ellipse cx="12" cy="12" rx="9.5" ry="4.2" transform="rotate(-30 12 12)" fill="none" className="stroke-signal" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="3.4" className="fill-primary" />
      <circle cx="20.2" cy="7.25" r="1.8" className="fill-foreground" />
    </svg>
  )
}
