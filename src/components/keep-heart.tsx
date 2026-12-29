import { useId } from "react";

const HEART = "M12 20.5 4.2 12.9a5 5 0 0 1 7.1-7.1l.7.7.7-.7a5 5 0 0 1 7.1 7.1Z";

/** Keeps an answer on top of the list. The heart fills up when it is pressed. */
export function KeepHeart({ on, onPress }: { on: boolean; onPress: () => void }) {
  const id = useId();
  return (
    <button type="button" aria-pressed={on} onClick={onPress} className="text-muted-foreground hover:text-foreground focus-visible:ring-ring mt-2 mr-3 inline-flex items-center gap-1.5 rounded text-xs outline-none focus-visible:ring-2">
      <svg viewBox="0 0 24 24" aria-hidden className="text-primary size-5">
        <clipPath id={id}>
          <path d={HEART} />
        </clipPath>
        <g clipPath={`url(#${id})`}>
          <g className="heart-fill">
            <path d="M-12 2q3-3 6 0t6 0 6 0 6 0 6 0 6 0 6 0V26H-12Z" fill="currentColor" />
          </g>
        </g>
        <path d={HEART} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
      {on ? "Kept on top" : "Keep this answer"}
    </button>
  );
}
