import { cn } from "@/lib/utils";

/** The app's mark. */
export const Logo = ({ className }: { className?: string }) => (
  <span
    aria-hidden
    className={cn(
      "flex shrink-0 items-center justify-center bg-linear-135 from-[#6450e8] to-[#1470c8] font-semibold tracking-tight text-white",
      className,
    )}
  >
    C9
  </span>
);
