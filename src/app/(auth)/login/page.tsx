import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "../../(dashboard)/design-future.css";
import Link from "next/link";
import { Wrench } from "lucide-react";
import { LoginForm } from "./login-form";
import { APP_VERSION } from "@/lib/version";
import { Alert, AlertDescription } from "@/components/ui/alert";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; reason?: string }>;
}) {
  const { callbackUrl, reason } = await searchParams;
  return (
    <main className="ds text-foreground flex min-h-svh items-center justify-center p-4" data-design="future">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl bg-linear-135 from-[#6450e8] to-[#1470c8] text-white shadow-lg shadow-indigo-500/40">
            <Wrench className="size-5" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">FieldServe</h1>
          <p className="text-muted-foreground text-sm">Sign in to manage jobs, dispatch and invoices.</p>
        </div>
        {reason === "inactive" && (
          <Alert>
            <AlertDescription>
              Your account or company has been deactivated. Contact your administrator.
            </AlertDescription>
          </Alert>
        )}
        <LoginForm callbackUrl={callbackUrl} />
        <p className="text-muted-foreground text-center text-sm">
          No login yet?{" "}
          <Link href="/request-access" className="text-primary hover:underline">
            Request access
          </Link>
        </p>
        <p className="text-muted-foreground text-center text-sm font-medium">Version {APP_VERSION}</p>
      </div>
    </main>
  );
}
