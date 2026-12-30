/** Above the list of a bot: what you can do with it, and what happens next. */
export function BotSteps({ steps: [todo, next] }: { steps: readonly [todo: string, next: string] }) {
  return (
    <dl className="bg-muted/40 grid gap-x-6 gap-y-2 rounded-md p-3 text-xs sm:grid-cols-2">
      <div>
        <dt className="font-semibold">What you can do</dt>
        <dd className="text-muted-foreground">{todo}</dd>
      </div>
      <div>
        <dt className="font-semibold">What happens next</dt>
        <dd className="text-muted-foreground">{next}</dd>
      </div>
    </dl>
  );
}
