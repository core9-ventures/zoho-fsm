/** At most `max` pieces of work at the same time; the others wait and go in the order they came. */
export function turns(max: number) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    // The one that leaves hands its place over, so nobody new slips in between.
    if (busy < max) busy++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else busy--;
    }
  };
}
