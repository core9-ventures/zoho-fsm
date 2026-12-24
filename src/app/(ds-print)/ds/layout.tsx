import { redirect } from "next/navigation";
import { PrintBar } from "./print-bar";
import { auth } from "@/auth";
import { getCurrentUser } from "@/lib/ds/auth";

/** Bare paper frame for printable documents: always light, with a Print button that is hidden on paper. */
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  // No ds access is not a reason to sign out of FSM: /ds explains it.
  if (!(await getCurrentUser())) redirect("/ds");
  return (
    <div className="min-h-svh bg-neutral-100 py-6 print:bg-white print:py-0">
      <PrintBar />
      {children}
    </div>
  );
}
