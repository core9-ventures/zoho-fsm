import type { Metadata } from "next";
import { APP_VERSION } from "@/lib/version";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Account" };

export default function AccountPage() {
  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
        <p className="text-muted-foreground text-sm">Changing your password signs out your other devices.</p>
      </div>
      <ChangePasswordForm />
      <p className="text-muted-foreground text-center text-sm font-medium">FieldServe version {APP_VERSION}</p>
    </div>
  );
}
