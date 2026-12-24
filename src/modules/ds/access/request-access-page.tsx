import type { Metadata } from "next";
import Link from "next/link";
import { RequestAccessForm } from "./request-form";

export const metadata: Metadata = { title: "Request access" };

/** Newcomers ask for a login; an administrator approves it under Users › Access requests. */
export default function RequestAccessPage() {
  return (
    <main className="bg-muted/40 flex min-h-svh items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="bg-primary text-primary-foreground flex size-10 items-center justify-center rounded-lg font-bold">
            c9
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
