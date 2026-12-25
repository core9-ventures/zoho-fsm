import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@/app/(dashboard)/design-future.css";
import Link from "next/link";
import { Wrench } from "lucide-react";
import { RequestAccessForm } from "./request-form";

export const metadata: Metadata = { title: "Request access" };

/** Newcomers ask for a login; an administrator approves it under Users › Access requests. */
export default function RequestAccessPage() {
  return (
    <main className="ds text-foreground flex min-h-svh items-center justify-center p-4" data-design="future">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl bg-linear-135 from-[#6450e8] to-[#1470c8] text-white shadow-lg shadow-indigo-500/40">
            <Wrench className="size-5" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Request access</h1>
          <p className="text-muted-foreground text-sm">
            An administrator checks each request. If it is approved, they give you a temporary password privately.
          </p>
        </div>
        <RequestAccessForm />
        <p className="text-muted-foreground text-center text-sm">
          Already have a login?{" "}
          <Link href="/login" className="text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
