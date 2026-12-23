/**
 * Core runtime helpers shared by every request: auth header helpers, header
 * lookup, request/response body handling for each response type, runtime
 * detection, fetch selection, and the stream wrappers used for streaming
 * responses on each runtime.
 */
import { PassThrough, Readable, Writable } from "stream";
import { BasicAuth } from "../src/core/auth/BasicAuth";
import { BearerToken } from "../src/core/auth/BearerToken";
import { getHeader } from "../src/core/fetcher/getHeader";
import { getRequestBody } from "../src/core/fetcher/getRequestBody";
import { getResponseBody } from "../src/core/fetcher/getResponseBody";
import { chooseStreamWrapper } from "../src/core/fetcher/stream-wrappers/chooseStreamWrapper";
import { Node18UniversalStreamWrapper } from "../src/core/fetcher/stream-wrappers/Node18UniversalStreamWrapper";
import { NodePre18StreamWrapper } from "../src/core/fetcher/stream-wrappers/NodePre18StreamWrapper";
import { UndiciStreamWrapper } from "../src/core/fetcher/stream-wrappers/UndiciStreamWrapper";

const enc = (s: string) => new TextEncoder().encode(s);

function webStream(chunks: string[]): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
        start(controller) {
            for (const c of chunks) {
                controller.enqueue(enc(c));
            }
            controller.close();
        },
    });
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe("auth helpers", () => {
    test("BasicAuth round-trips username and password", () => {
        const header = BasicAuth.toAuthorizationHeader({ username: "user", password: "p:ss" });
        expect(header).toBe(`Basic ${Buffer.from("user:p:ss").toString("base64")}`);
        // split(":", 2) keeps only the first two segments.
        expect(BasicAuth.fromAuthorizationHeader(header!)).toEqual({ username: "user", password: "p" });
        expect(BasicAuth.fromAuthorizationHeader(`basic ${Buffer.from("a:b").toString("base64")}`)).toEqual({
            username: "a",
            password: "b",
        });
        expect(BasicAuth.toAuthorizationHeader(undefined)).toBeUndefined();
        expect(() => BasicAuth.fromAuthorizationHeader(`Basic ${Buffer.from("nocolon").toString("base64")}`)).toThrow(
            "Invalid basic auth",
        );
    });

    test("BearerToken formats and strips the Bearer prefix", () => {
        expect(BearerToken.toAuthorizationHeader("tok")).toBe("Bearer tok");
        expect(BearerToken.toAuthorizationHeader(undefined)).toBeUndefined();
        expect(BearerToken.fromAuthorizationHeader("bearer  tok ")).toBe("tok");
    });

    test("getHeader is case-insensitive", () => {
        expect(getHeader({ "Content-Type": "application/json" }, "content-type")).toBe("application/json");
        expect(getHeader({ a: "1" }, "b")).toBeUndefined();
    });
});

describe("request and response bodies", () => {
    test("getRequestBody JSON-encodes json bodies and passes others through", async () => {
        expect(await getRequestBody({ body: { a: 1 }, type: "json" })).toBe('{"a":1}');
        const raw = new Uint8Array([1, 2]);
        expect(await getRequestBody({ body: raw, type: "bytes" })).toBe(raw);
    });

    test.each([
        ["blob", async (v: unknown) => expect(await (v as Blob).text()).toBe("hello")],
        ["arrayBuffer", async (v: unknown) => expect(new TextDecoder().decode(v as ArrayBuffer)).toBe("hello")],
        ["text", async (v: unknown) => expect(v).toBe("hello")],
        ["sse", async (v: unknown) => expect(v).toBeInstanceOf(ReadableStream)],
        [
            "streaming",
            async (v: unknown) => {
                const wrapper = await v;
                expect(wrapper).toBeInstanceOf(Node18UniversalStreamWrapper);
                expect(await (wrapper as Node18UniversalStreamWrapper<Uint8Array>).text()).toBe("hello");
            },
        ],
    ])("getResponseBody handles responseType %s", async (type, check) => {
        await check(await getResponseBody(new Response("hello"), type));
    });

    test("getResponseBody parses JSON, returns undefined for empty bodies and wraps non-JSON", async () => {
        expect(await getResponseBody(new Response('{"a":[1]}'))).toEqual({ a: [1] });
        expect(await getResponseBody(new Response(""))).toBeUndefined();
        expect(await getResponseBody(new Response("oops", { status: 502 }))).toEqual({
            ok: false,
            error: { reason: "non-json", statusCode: 502, rawBody: "oops" },
        });
    });
});

describe("runtime detection", () => {
    function evaluateWith(globals: Record<string, unknown>): { type: string; version?: string } {
        const saved: Record<string, PropertyDescriptor | undefined> = {};
        for (const [k, v] of Object.entries(globals)) {
            saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
            Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
        }
        try {
            let runtime: { type: string; version?: string } | undefined;
            jest.isolateModules(() => {
                runtime = require("../src/core/runtime/runtime").RUNTIME;
            });
            return runtime!;
        } finally {
            for (const [k, d] of Object.entries(saved)) {
                if (d) {
                    Object.defineProperty(globalThis, k, d);
                } else {
                    delete (globalThis as Record<string, unknown>)[k];
                }
            }
        }
    }

    test("detects Node with a parsed major version", () => {
        const runtime = evaluateWith({});
        expect(runtime).toEqual({
            type: "node",
            version: process.versions.node,
            parsedVersion: Number(process.versions.node.split(".")[0]),
        });
    });

    test.each([
        [
            "browser",
            { window: { document: {}, navigator: { userAgent: "UA/1" } } },
            { type: "browser", version: "UA/1" },
        ],
        ["workerd", { navigator: { userAgent: "Cloudflare-Workers" } }, { type: "workerd" }],
        ["edge-runtime", { EdgeRuntime: "edge" }, { type: "edge-runtime" }],
        ["deno", { Deno: { version: { deno: "1.40.0" } } }, { type: "deno", version: "1.40.0" }],
        ["bun", { Bun: { version: "1.1.0" } }, { type: "bun", version: "1.1.0" }],
    ])("detects %s", (_name, globals, expected) => {
        expect(evaluateWith(globals)).toEqual(expected);
    });

    test("detects web workers by their global scope", () => {
        class DedicatedWorkerGlobalScope {
            importScripts() {}
        }
        expect(evaluateWith({ self: new DedicatedWorkerGlobalScope() })).toEqual({ type: "web-worker" });
    });
});

describe("getFetchFn", () => {
    function getFetchFnWith(runtime: object): Promise<unknown> {
        let fn: () => Promise<unknown>;
        jest.isolateModules(() => {
            jest.doMock("../src/core/runtime", () => ({ RUNTIME: runtime }));
            fn = require("../src/core/fetcher/getFetchFn").getFetchFn;
        });
        return fn!();
    }

    afterEach(() => jest.dontMock("../src/core/runtime"));

    test("uses native fetch on Node 18+", async () => {
        expect(await getFetchFnWith({ type: "node", parsedVersion: 18 })).toBe(globalThis.fetch);
    });

    test("uses node-fetch on older Node", async () => {
        expect(await getFetchFnWith({ type: "node", parsedVersion: 16 })).toBe(require("node-fetch").default);
    });

    test("uses global fetch on non-Node runtimes", async () => {
        expect(await getFetchFnWith({ type: "browser" })).toBe(globalThis.fetch);
    });
});

describe("chooseStreamWrapper", () => {
    test("picks the Node 18+ universal wrapper on this runtime", async () => {
        expect(await chooseStreamWrapper(webStream(["x"]))).toBeInstanceOf(Node18UniversalStreamWrapper);
    });
});

// Both web-stream wrappers share one contract; type them through a common
// constructor signature so the shared tests can pass one wrapper to another.
type WebStreamWrapperCtor = new (stream: ReadableStream<Uint8Array>) => Node18UniversalStreamWrapper<Uint8Array>;
const WEB_STREAM_WRAPPERS: [string, WebStreamWrapperCtor][] = [
    ["Node18UniversalStreamWrapper", Node18UniversalStreamWrapper],
    ["UndiciStreamWrapper", UndiciStreamWrapper as unknown as WebStreamWrapperCtor],
];

describe.each(WEB_STREAM_WRAPPERS)("%s", (_name, Wrapper) => {
    test("read() yields each chunk then undefined", async () => {
        const w = new Wrapper(webStream(["a", "b"]));
        expect(new TextDecoder().decode(await w.read())).toBe("a");
        expect(new TextDecoder().decode(await w.read())).toBe("b");
        expect(await w.read()).toBeUndefined();
    });

    test("text() and json() concatenate all chunks", async () => {
        expect(await new Wrapper(webStream(["hel", "lo"])).text()).toBe("hello");
        expect(await new Wrapper(webStream(['{"a":', "1}"])).json()).toEqual({ a: 1 });
        const latin = new Wrapper(new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array([0xe9])), c.close()) }));
        latin.setEncoding("latin1");
        expect(await latin.text()).toBe("é");
    });

    test("async iteration yields every chunk", async () => {
        const seen: string[] = [];
        for await (const chunk of new Wrapper(webStream(["x", "y", "z"]))) {
            seen.push(new TextDecoder().decode(chunk));
        }
        expect(seen).toEqual(["x", "y", "z"]);
    });

    test("pause() holds reads until resume() and emits events", async () => {
        const w = new Wrapper(webStream(["a"]));
        const events: string[] = [];
        w.on("pause", () => events.push("pause"));
        w.on("resume", () => events.push("resume"));
        w.pause();
        expect(w.isPaused).toBe(true);
        let resolved = false;
        const pending = w.read().then((v) => {
            resolved = true;
            return v;
        });
        await tick();
        expect(resolved).toBe(false);
        w.resume();
        w.resume(); // no-op when not paused
        expect(new TextDecoder().decode(await pending)).toBe("a");
        expect(w.isPaused).toBe(false);
        expect(events).toEqual(["pause", "resume"]);
    });

    test("pausing during async iteration waits for resume", async () => {
        const w = new Wrapper(webStream(["a"]));
        const it = w[Symbol.asyncIterator]();
        expect(it[Symbol.asyncIterator]()).toBe(it);
        w.pause();
        const next = it.next();
        await tick();
        w.resume();
        expect(new TextDecoder().decode((await next).value)).toBe("a");
        expect((await it.next()).done).toBe(true);
    });

    test("destroy() cancels the source and emits close", async () => {
        let cancelled: unknown = "not cancelled";
        const source = new ReadableStream<Uint8Array>({ cancel: (reason) => void (cancelled = reason) });
        const w = new Wrapper(source);
        const closed = new Promise<void>((r) => w.on("close", () => r()));
        const reason = new Error("stop");
        w.destroy(reason);
        await closed;
        expect(cancelled).toBe(reason);
    });

    test("destroy() emits error when cancelling fails", async () => {
        const w = new Wrapper(webStream([]));
        // Cancelling a reader whose lock was released rejects.
        (w as unknown as { reader: ReadableStreamDefaultReader }).reader.releaseLock();
        let closed = false;
        w.on("close", () => (closed = true));
        const errored = new Promise((r) => w.on("error", r));
        w.destroy();
        const err = await errored;
        expect(String(err)).toMatch(/TypeError/);
        expect(closed).toBe(false);
    });

    test("pipe() forwards data, end and close to another wrapper", async () => {
        const src = new Wrapper(webStream(["1", "2"]));
        const dest = new Wrapper(webStream([]));
        const data: string[] = [];
        let ended = false;
        dest.on("data", (c) => data.push(new TextDecoder().decode(c)));
        dest.on("end", () => (ended = true));
        const closed = new Promise<void>((r) => src.on("close", () => r()));

        expect(src.pipeTo(dest)).toBe(dest);
        await closed;

        expect(data).toEqual(["1", "2"]);
        expect(ended).toBe(true);
    });

    test("pipe() forwards source errors to a wrapper destination", async () => {
        const src = new Wrapper(new ReadableStream({ pull: () => Promise.reject(new Error("bad source")) }));
        const dest = new Wrapper(webStream([]));
        const received = new Promise((r) => dest.on("error", r));
        src.pipe(dest);
        expect(await received).toEqual(new Error("bad source"));
    });

    test("off() removes a listener; unknown events are ignored", async () => {
        const w = new Wrapper(webStream(["a"]));
        const calls: unknown[] = [];
        const listener = (c: unknown) => calls.push(c);
        w.on("data", listener);
        w.off("data", listener);
        w.on("not-an-event", listener);
        const closed = new Promise<void>((r) => w.on("close", () => r()));
        w.pipe(new Wrapper(webStream([])));
        await closed;
        expect(calls).toEqual([]);
    });

    test("unpipe() does not detach an active pipe (listeners are fresh closures)", async () => {
        // Known Fern runtime limitation: unpipe() calls off() with new function
        // instances, so the forwarding listeners registered by pipe() stay attached.
        const src = new Wrapper(webStream(["k"]));
        const dest = new Wrapper(webStream([]));
        const data: string[] = [];
        dest.on("data", (c) => data.push(new TextDecoder().decode(c)));
        const closed = new Promise<void>((r) => src.on("close", () => r()));
        src.pipe(dest);
        src.unpipe(dest);
        await closed;
        expect(data).toEqual(["k"]);
    });
});

describe("Node18UniversalStreamWrapper with Node writables", () => {
    test("pipes data and end into a Node Writable", async () => {
        const chunks: string[] = [];
        const sink = new Writable({
            write(chunk, _enc, cb) {
                chunks.push(Buffer.from(chunk).toString());
                cb();
            },
        });
        const finished = new Promise((r) => sink.on("finish", r));
        new Node18UniversalStreamWrapper(webStream(["n", "o"])).pipe(sink as never);
        await finished;
        expect(chunks).toEqual(["n", "o"]);
    });

    test("destroys a Node Writable when the source errors", async () => {
        const sink = new PassThrough();
        const destroyed = new Promise((r) => sink.on("error", r));
        new Node18UniversalStreamWrapper(new ReadableStream({ pull: () => Promise.reject(new Error("src")) })).pipe(
            sink as never,
        );
        expect(await destroyed).toEqual(new Error("src"));
        expect(sink.destroyed).toBe(true);
    });
});

describe("NodePre18StreamWrapper", () => {
    const fromStrings = (parts: string[]) =>
        Readable.from(
            parts.map((p) => Buffer.from(p)),
            { objectMode: false },
        );

    test("text() and json() read the whole stream", async () => {
        expect(await new NodePre18StreamWrapper(fromStrings(["ab", "c"]) as never).text()).toBe("abc");
        expect(await new NodePre18StreamWrapper(fromStrings(['{"k":', "2}"]) as never).json()).toEqual({ k: 2 });
    });

    test("text() decodes UTF-8 characters split across chunks", async () => {
        const bytes = Buffer.from("café ✓");
        const w = new NodePre18StreamWrapper(Readable.from([bytes.subarray(0, 4), bytes.subarray(4)]) as never);
        expect(await w.text()).toBe("café ✓");
    });

    test("setEncoding() with a non-UTF-8 encoding double-decodes (known Fern runtime bug)", async () => {
        // text() decodes chunks with the stream encoding, re-encodes them as UTF-8 via
        // TextEncoder, then decodes that with the declared encoding again.
        const w = new NodePre18StreamWrapper(Readable.from([Buffer.from([0xe9])]) as never);
        w.setEncoding("latin1");
        expect(await w.text()).toBe("\u00c3\u00a9");
    });

    test("read() resolves buffered and later chunks", async () => {
        const stream = new PassThrough();
        const w = new NodePre18StreamWrapper(stream as never);
        const later = w.read();
        stream.write("late");
        expect((await later)!.toString()).toBe("late");
        stream.write("now");
        await tick();
        expect((await w.read())!.toString()).toBe("now");
    });

    test("read() rejects when the stream errors before data arrives", async () => {
        const stream = new PassThrough();
        const w = new NodePre18StreamWrapper(stream as never);
        const pending = w.read();
        stream.destroy(new Error("broken"));
        await expect(pending).rejects.toThrow("broken");
    });

    test("async iteration yields buffers", async () => {
        const seen: string[] = [];
        const it = new NodePre18StreamWrapper(fromStrings(["p", "q"]) as never)[Symbol.asyncIterator]();
        expect(it[Symbol.asyncIterator]()).toBe(it);
        for await (const chunk of it) {
            seen.push(chunk.toString());
        }
        expect(seen).toEqual(["p", "q"]);
    });

    test("pipe/unpipe, pause/resume, on/off and destroy delegate to the Node stream", async () => {
        const source = new PassThrough();
        const w = new NodePre18StreamWrapper(source as never);
        const sink = new PassThrough();
        const dataSeen: string[] = [];
        const listener = (c: Buffer) => dataSeen.push(c.toString());

        expect(w.pipeTo(sink as never)).toBe(sink);
        w.on("data", listener);
        source.write("one");
        await tick();
        expect(sink.read()!.toString()).toBe("one");
        w.off("data", listener);

        w.unpipe(sink as never);
        w.unpipe();
        w.pause();
        expect(w.isPaused).toBe(true);
        w.resume();
        expect(w.isPaused).toBe(false);

        const err = new Error("teardown");
        const errored = new Promise((r) => source.on("error", r));
        w.destroy(err);
        expect(await errored).toBe(err);
        expect(source.destroyed).toBe(true);
        expect(dataSeen).toEqual(["one"]);
    });
});
