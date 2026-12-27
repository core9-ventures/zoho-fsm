import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "../../(dashboard)/design-future.css";
import Link from "next/link";
import { LoginForm } from "./login-form";
import { Logo } from "@/components/layout/logo";
import { APP_NAME } from "@/lib/app-name";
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
          <Logo className="size-12 rounded-xl text-lg shadow-lg shadow-indigo-500/40" />
          <h1 className="text-2xl font-semibold tracking-tight">{APP_NAME}</h1>
          <p className="text-muted-foreground text-sm">Your fleet, devices, visits and reports in one place.</p>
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
