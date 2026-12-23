/**
 * Runs `fn` with Jest fake timers (I/O-related queues stay real) and reports
 * how many timers were still pending afterwards.
 *
 * Why: the SDK's makeRequest only clears its request-timeout timer after a
 * *successful* fetch. When fetch rejects (dropped connection, abort, blocked
 * host) the timer (60s by default) stays armed and would keep the Jest worker
 * alive. Running those tests under fake timers contains the leak, and the
 * pending count lets a test pin the behaviour explicitly.
 */
export async function withContainedTimers<T>(fn: () => Promise<T>): Promise<{ result: T; pendingTimers: number }> {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    try {
        const result = await fn();
        return { result, pendingTimers: jest.getTimerCount() };
    } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
    }
}
