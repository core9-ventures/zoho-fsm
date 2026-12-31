/** Two signs in one place; `on` shows the second. The change is a short crossfade (app/motion.css). */
export function SwapIcon({ on, children }: { on: boolean; children: [React.ReactNode, React.ReactNode] }) {
  return (
    <span aria-hidden className="swap-icon" data-on={on}>
      {children}
    </span>
  );
}
