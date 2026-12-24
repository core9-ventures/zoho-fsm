import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** In the portal's own look: Next.js's built-in 404 paints the page white under the dark header. */
export default function NotFound() {
  return (
    <Card className="mx-auto mt-10 max-w-lg">
      <CardContent className="space-y-3 py-6 text-center">
        <p className="text-2xl font-semibold">Not found</p>
        <p className="text-muted-foreground text-sm">
          This page does not exist in the client you have open, or you do not have access to it. Check the client at the
          top.
        </p>
        <Button asChild variant="outline">
          <Link href="/ds/dashboard">Go to the dashboard</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
