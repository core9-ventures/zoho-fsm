import { redirect } from "next/navigation";

/** The page itself is public, at /request-access. */
export default function Page() {
  redirect("/request-access");
}
