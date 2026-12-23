const REAL_IO_QUEUES = ["nextTick", "setImmediate", "queueMicrotask"] as const;

// The SDK leaves its request-timeout timer armed when fetch rejects; fake timers stop it holding the Jest worker open.
export async function withContainedTimers<T>(fn: () => Promise<T>): Promise<{ result: T; pendingTimers: number }> {
    jest.useFakeTimers({ doNotFake: [...REAL_IO_QUEUES] });
    try {
        const result = await fn();
        return { result, pendingTimers: jest.getTimerCount() };
    } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
    }
}
