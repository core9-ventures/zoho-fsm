import { redirect } from "next/navigation";

/**
 * ds-job's account page (change your own password). Passwords are FSM's since the merge (one login for both), so the
 * DriveSense link to "Account" opens FieldServe's account page.
 */
export default function DsAccountPage() {
  redirect("/account");
}
