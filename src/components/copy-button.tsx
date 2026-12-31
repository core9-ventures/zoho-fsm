"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { SwapIcon } from "@/components/swap-icon";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";

/** Copies `text`; its sign turns into a tick for a moment. */
export function CopyButton({
  text,
  done = "Copied.",
  children,
  ...props
}: { text: string; done?: string } & Omit<React.ComponentProps<typeof Button>, "onClick" | "asChild">) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Button
      type="button"
      {...props}
      onClick={async () => {
        if (!(await copyText(text))) return void toast.error("It could not be copied.");
        setCopied(true);
        toast.success(done);
      }}
    >
      <SwapIcon on={copied}>
        <Copy />
        <Check />
      </SwapIcon>
      {children}
    </Button>
  );
}
