/** One turn at a time: the picture maker and the toolkit tools share the film folder, so they share one line to wait in. */
export interface Turns {
  /** Runs `fn` after every earlier turn has finished; a failed turn does not stop the ones after it. */
  next<T>(fn: () => Promise<T>): Promise<T>;
}

export function createTurns(): Turns {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    next<T>(fn: () => Promise<T>): Promise<T> {
      const turn = tail.then(fn);
      tail = turn.catch(() => undefined);
      return turn;
    },
  };
}
