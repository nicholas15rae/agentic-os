/** `p`, or a rejection with `message` once `ms` pass (the call itself isn't cancelled: whatever it
 * does when it lands still happens). Used so no Director button or chat bubble spins forever. */
export function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}
