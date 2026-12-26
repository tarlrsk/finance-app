/** Runs jobs one after another, in the order they were asked for. One that fails doesn't hold up the next. */
export function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = last.then(job);
    last = run.catch(() => {});
    return run;
  };
}
