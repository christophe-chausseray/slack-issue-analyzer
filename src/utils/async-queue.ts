/**
 * Simple async queue that ensures tasks run one at a time.
 * Subsequent tasks are chained onto the previous promise,
 * so they execute sequentially regardless of concurrency.
 */
export class AsyncQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(() => task());
    // Absorb rejections on the tail so a failed task doesn't block the queue
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
}
