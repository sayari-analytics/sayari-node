import { UndiciStreamWrapper } from "../src/core/fetcher/stream-wrappers/UndiciStreamWrapper";
import { Node18UniversalStreamWrapper } from "../src/core/fetcher/stream-wrappers/Node18UniversalStreamWrapper";

function sourceOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) {
                controller.enqueue(chunk);
            }
            controller.close();
        },
    });
}

function sinkInto(received: Uint8Array[], state: { closed: boolean; aborted: unknown }): WritableStream<Uint8Array> {
    return new WritableStream<Uint8Array>({
        write(chunk) {
            received.push(chunk);
        },
        close() {
            state.closed = true;
        },
        abort(reason) {
            state.aborted = reason;
        },
    });
}

const wrappers = [
    ["UndiciStreamWrapper", UndiciStreamWrapper],
    ["Node18UniversalStreamWrapper", Node18UniversalStreamWrapper],
] as const;

describe.each(wrappers)("%s.pipe to a WritableStream", (_name, Wrapper) => {
    test("writes the chunk, releases the writer lock and closes the sink", async () => {
        const received: Uint8Array[] = [];
        const state = { closed: false, aborted: undefined as unknown };
        const sink = sinkInto(received, state);
        const wrapper = new Wrapper(sourceOf([new Uint8Array([1, 2, 3])]));

        const done = new Promise<void>((resolve) => wrapper.on("close", () => resolve()));
        wrapper.pipe(sink);
        await done;
        // let the awaited writer.write()/close() handlers settle
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(received).toEqual([new Uint8Array([1, 2, 3])]);
        expect(state.closed).toBe(true);
        expect(state.aborted).toBeUndefined();
    });

    test("aborts the sink when the source errors", async () => {
        const received: Uint8Array[] = [];
        const state = { closed: false, aborted: undefined as unknown };
        const sink = sinkInto(received, state);
        const failing = new ReadableStream<Uint8Array>({
            pull() {
                throw new Error("boom");
            },
        });
        const wrapper = new Wrapper(failing);

        wrapper.pipe(sink);
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(state.aborted).toBeInstanceOf(Error);
        expect((state.aborted as Error).message).toBe("boom");
    });
});
