/**
 * Client-level behaviour of the hand-written SayariClient wrapper and the
 * shared request pipeline it inherits: exports, lazy resource clients, OAuth
 * token acquisition and refresh, environment/baseUrl routing, request options,
 * retries with backoff, timeouts, aborts and transport/non-JSON failures.
 *
 * Runs entirely against a local mock server (or a fetch spy for timing-
 * sensitive retry tests). No Sayari credentials are used.
 */
import { Sayari, SayariClient, SayariEnvironment, SayariError, SayariTimeoutError } from "../src";
import { SayariClient as FernClient } from "../src/Client";
import { ParseError } from "../src/core/schemas/builders/schema-utils/ParseError";
import { withContainedTimers } from "./helpers/containTimers";
import { errorBody, installNetworkGuard, MockSayariServer, tokenResponse } from "./helpers/mockSayariServer";

const USAGE_RAW = {
    usage: { entity: 12, record: 3, resolve: 7, search: 40, trade_traversal: 2, traversal: 5 },
    from: "2024-01-01",
    to: "2024-01-31",
};
const USAGE_PARSED = {
    usage: { entity: 12, record: 3, resolve: 7, search: 40, tradeTraversal: 2, traversal: 5 },
    from: "2024-01-01",
    to: "2024-01-31",
};

const server = new MockSayariServer();
let restoreFetch: () => void;

beforeAll(async () => {
    restoreFetch = installNetworkGuard();
    await server.start();
});

afterAll(async () => {
    await server.stop();
    restoreFetch();
});

beforeEach(() => {
    server.reset();
});

function newClient(overrides: Partial<FernClient.Options> = {}): SayariClient {
    return new SayariClient({
        clientId: "mock-client",
        clientSecret: "mock-secret",
        environment: server.url,
        ...overrides,
    });
}

describe("package exports", () => {
    test("SayariClient is the hand-written wrapper over the Fern client", () => {
        const client = newClient();
        expect(client).toBeInstanceOf(SayariClient);
        expect(client).toBeInstanceOf(FernClient);
        expect(SayariClient).not.toBe(FernClient);
    });

    test("SayariEnvironment exposes the documented base URLs", () => {
        expect(SayariEnvironment).toEqual({
            Production: "https://api.sayari.com",
            Dev: "https://api.internal.sayari.com",
            ProductionUk: "https://api.uk.sayari.com",
        });
    });

    test.each([
        ["BadRequest", 400],
        ["Unauthorized", 401],
        ["Forbidden", 403],
        ["NotFound", 404],
        ["MethodNotAllowed", 405],
        ["NotAcceptable", 406],
        ["UnprocessableContent", 422],
        ["RateLimitExceeded", 429],
        ["InternalServerError", 500],
        ["BadGateway", 502],
        ["ConnectionError", 520],
    ] as const)("Sayari.%s is a SayariError with status %i", (name, status) => {
        const ErrorClass = (Sayari as unknown as Record<string, new (body: unknown) => SayariError>)[name];
        const body = errorBody(status);
        const err = new ErrorClass(body);
        expect(err).toBeInstanceOf(ErrorClass);
        expect(err).toBeInstanceOf(SayariError);
        expect(err).toBeInstanceOf(Error);
        expect(err.statusCode).toBe(status);
        expect(err.body).toBe(body);
        expect(err.message.split("\n")[0]).toBe(name);
    });

    test("SayariError builds its message from whichever parts are present", () => {
        expect(new SayariError({}).message).toBe("");
        expect(new SayariError({ message: "boom" }).message).toBe("boom");
        const full = new SayariError({ message: "boom", statusCode: 503, body: { a: 1 } });
        expect(full.message).toBe('boom\nStatus code: 503\nBody: {\n  "a": 1\n}');
        expect(full.statusCode).toBe(503);
        expect(full.body).toEqual({ a: 1 });
        expect(new SayariError({ message: "x" })).not.toHaveProperty("statusCode");
    });

    test("SayariTimeoutError is a distinct Error subclass", () => {
        const err = new SayariTimeoutError("too slow");
        expect(err).toBeInstanceOf(SayariTimeoutError);
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(SayariError);
        expect(err.message).toBe("too slow");
    });
});

describe("resource clients", () => {
    test("are created lazily and cached per client instance", () => {
        const a = newClient();
        const b = newClient();
        expect(a.entity).toBe(a.entity);
        expect(a.traversal).toBe(a.traversal);
        expect(a.entity).not.toBe(b.entity);
        expect(a.entity).not.toBe(a.search);
    });

    test("share one OAuth token across resources and calls while it is valid", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const client = newClient();

        await client.info.getUsage();
        await client.info.getUsage();
        await client.info.getHistory().catch(() => undefined);

        expect(server.tokenRequests()).toHaveLength(1);
        expect(server.apiRequests()).toHaveLength(3);
        for (const req of server.apiRequests()) {
            expect(req.headers.authorization).toBe("Bearer test-access-token");
        }
    });
});

describe("OAuth token provider", () => {
    test("posts client credentials with the Sayari audience and grant type", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        await newClient().info.getUsage();

        const [tokenReq] = server.tokenRequests();
        expect(tokenReq.method).toBe("POST");
        expect(tokenReq.headers["content-type"]).toBe("application/json");
        expect(tokenReq.headers.authorization).toBeUndefined();
        expect(tokenReq.json).toEqual({
            client_id: "mock-client",
            client_secret: "mock-secret",
            audience: "sayari.com",
            grant_type: "client_credentials",
        });
    });

    test("resolves credential suppliers given as (async) functions on every refresh", async () => {
        server.onToken(() => tokenResponse({ expiresIn: 60 })).onApi(() => ({ status: 200, body: USAGE_RAW }));
        let secretCalls = 0;
        const client = newClient({
            clientId: () => "fn-client",
            clientSecret: async () => `fn-secret-${++secretCalls}`,
        });

        await client.info.getUsage();
        await client.info.getUsage();

        expect(server.tokenRequests().map((r) => r.json)).toEqual([
            expect.objectContaining({ client_id: "fn-client", client_secret: "fn-secret-1" }),
            expect.objectContaining({ client_id: "fn-client", client_secret: "fn-secret-2" }),
        ]);
    });

    test("treats tokens expiring within the 2 minute buffer as already expired", async () => {
        let n = 0;
        server.onToken(() => tokenResponse({ accessToken: `short-${++n}`, expiresIn: 120 }));
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const client = newClient();

        await client.info.getUsage();
        await client.info.getUsage();

        expect(server.tokenRequests()).toHaveLength(2);
        expect(server.apiRequests().map((r) => r.headers.authorization)).toEqual(["Bearer short-1", "Bearer short-2"]);
    });

    test("refreshes the token once the clock passes expiry minus the buffer", async () => {
        const realNow = Date.now;
        let now = realNow();
        const nowSpy = jest.spyOn(Date, "now").mockImplementation(() => now);
        const RealDate = Date;
        // OAuthTokenProvider uses `new Date()`; route it through the controllable clock.
        const DateShim = class extends RealDate {
            constructor(...args: unknown[]) {
                if (args.length === 0) {
                    super(now);
                } else {
                    super(...(args as [number]));
                }
            }
        } as DateConstructor;
        globalThis.Date = DateShim;
        try {
            let n = 0;
            server.onToken(() => tokenResponse({ accessToken: `tok-${++n}`, expiresIn: 600 }));
            server.onApi(() => ({ status: 200, body: USAGE_RAW }));
            const client = newClient();

            await client.info.getUsage();
            now += (600 - 120 - 1) * 1000; // 1s before the buffered expiry
            await client.info.getUsage();
            now += 2 * 1000; // 1s after
            await client.info.getUsage();

            expect(server.apiRequests().map((r) => r.headers.authorization)).toEqual([
                "Bearer tok-1",
                "Bearer tok-1",
                "Bearer tok-2",
            ]);
        } finally {
            globalThis.Date = RealDate;
            nowSpy.mockRestore();
        }
    });

    test("propagates a 401 from the token endpoint and never calls the resource", async () => {
        const body = errorBody(401, "invalid client credentials");
        server.onToken(() => ({ status: 401, body }));

        const error = await newClient()
            .entity.getEntity("abc")
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(Sayari.Unauthorized);
        expect((error as SayariError).statusCode).toBe(401);
        expect((error as SayariError).body).toEqual(body);
        expect(server.apiRequests()).toHaveLength(0);
    });

    test("does not cache a failed token request", async () => {
        let n = 0;
        server.onToken(() =>
            ++n === 1 ? { status: 400, body: errorBody(400) } : tokenResponse({ accessToken: "recovered" }),
        );
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const client = newClient();

        await expect(client.info.getUsage()).rejects.toBeInstanceOf(Sayari.BadRequest);
        await expect(client.info.getUsage()).resolves.toEqual(USAGE_PARSED);
        expect(server.tokenRequests()).toHaveLength(2);
        expect(server.lastApiRequest().headers.authorization).toBe("Bearer recovered");
    });

    test("rejects a token payload that does not match AuthResponse", async () => {
        server.onToken(() => ({ status: 200, body: { access_token: "x" } }));
        const error = await newClient()
            .info.getUsage()
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ParseError);
        expect((error as Error).message).toContain('Missing required key "expires_in"');
        expect(server.apiRequests()).toHaveLength(0);
    });
});

describe("environment routing", () => {
    test("parses a successful response into camelCase SDK types", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        await expect(newClient().info.getUsage({ from: "2024-01-01", to: "2024-01-31" })).resolves.toEqual(
            USAGE_PARSED,
        );
        const req = server.lastApiRequest();
        expect(req.path).toBe("/v1/usage");
        expect(Object.fromEntries(req.query)).toEqual({ from: "2024-01-01", to: "2024-01-31" });
    });

    test("baseUrl overrides environment for resource calls", async () => {
        const other = await new MockSayariServer().start();
        try {
            other.onApi(() => ({ status: 200, body: USAGE_RAW }));
            const client = newClient({ baseUrl: other.url });

            await client.info.getUsage();

            expect(other.apiRequests()).toHaveLength(1);
            expect(server.apiRequests()).toHaveLength(0);
            // The token provider is built from `environment` only.
            expect(server.tokenRequests()).toHaveLength(1);
            expect(other.tokenRequests()).toHaveLength(0);
        } finally {
            await other.stop();
        }
    });

    test("with only baseUrl set, the token request is routed by environment", async () => {
        // Pins current routing: the OAuth token client is configured from `environment`.
        const client = new SayariClient({ clientId: "c", clientSecret: "s", baseUrl: server.url });
        const { result: error } = await withContainedTimers(() => client.info.getUsage().catch((e: unknown) => e));
        expect(error).toBeInstanceOf(SayariError);
        expect((error as Error).message).toBe("Network guard: blocked request to non-mock host api.sayari.com");
        expect(server.requests).toHaveLength(0);
    });

    test("defaults to the production environment when none is given", async () => {
        const client = new SayariClient({ clientId: "c", clientSecret: "s" });
        const { result: error } = await withContainedTimers(() => client.info.getUsage().catch((e: unknown) => e));
        expect((error as Error).message).toBe("Network guard: blocked request to non-mock host api.sayari.com");
    });

    test("accepts environment as a supplier function", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const client = newClient({ environment: async () => server.url });
        await expect(client.info.getUsage()).resolves.toEqual(USAGE_PARSED);
    });
});

describe("request options", () => {
    test("merges custom headers over the SDK defaults", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        await newClient().info.getUsage({}, { headers: { "X-Trace-Id": "trace-1", "User-Agent": "custom-agent" } });
        const req = server.lastApiRequest();
        expect(req.headers["x-trace-id"]).toBe("trace-1");
        expect(req.headers["user-agent"]).toBe("custom-agent");
        expect(req.headers["x-fern-runtime"]).toBe("node");
        expect(req.headers["x-fern-runtime-version"]).toBe(process.versions.node);
    });

    test("an exceeded timeoutInSeconds aborts the request (surfaces as SayariError, not SayariTimeoutError)", async () => {
        // Known SDK behaviour on Node 18+: the timeout aborts with the string reason
        // "timeout", native fetch rejects with that string (not an AbortError), so the
        // fetcher reports reason "unknown" and the client throws a plain SayariError
        // whose message is the JSON-encoded reason. SayariTimeoutError is unreachable.
        server.onApi(() => ({ status: 200, body: USAGE_RAW, delayMs: 1000 }));
        const started = Date.now();

        const error = await newClient()
            .info.getUsage({}, { timeoutInSeconds: 0.05, maxRetries: 0 })
            .catch((e: unknown) => e);

        expect(Date.now() - started).toBeLessThan(900);
        expect(error).not.toBeInstanceOf(SayariTimeoutError);
        expect((error as object).constructor).toBe(SayariError);
        expect((error as Error).message).toBe('"timeout"');
    });

    test("a caller abort before sending reports the user abort", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const controller = new AbortController();
        controller.abort();

        const { result: error } = await withContainedTimers(() =>
            newClient()
                .info.getUsage({}, { abortSignal: controller.signal })
                .catch((e: unknown) => e),
        );

        expect((error as object).constructor).toBe(SayariError);
        expect((error as Error).message).toBe("The user aborted a request");
        expect(server.apiRequests()).toHaveLength(0);
    });

    test("a caller abort while in flight reports the user abort", async () => {
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const client = newClient();
        await client.info.getUsage(); // warm the token
        server.onApi(() => ({ status: 200, body: USAGE_RAW, delayMs: 5000 }));
        const controller = new AbortController();

        const { result: error } = await withContainedTimers(async () => {
            const pending = client.info
                .getUsage({}, { abortSignal: controller.signal, maxRetries: 0 })
                .catch((e: unknown) => e);
            while (server.apiRequests().length < 2) {
                await new Promise((r) => setImmediate(r));
            }
            controller.abort();
            return pending;
        });

        expect((error as Error).message).toBe("The user aborted a request");
    });

    test("leaves the request-timeout timer armed after a failed request (known SDK defect)", async () => {
        // makeRequest clears its timeout only after fetch resolves. On a transport
        // failure the 60s timer stays pending, which can keep a short-lived Node
        // process alive for up to a minute after the error has been thrown.
        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const client = newClient();
        await client.info.getUsage(); // warm the token so only the API call runs below
        server.onApi(() => ({ status: 200, destroySocket: true }));

        const { result: error, pendingTimers } = await withContainedTimers(() =>
            client.info.getUsage({}, { maxRetries: 0 }).catch((e: unknown) => e),
        );

        expect(error).toBeInstanceOf(SayariError);
        expect(pendingTimers).toBe(1);

        server.onApi(() => ({ status: 200, body: USAGE_RAW }));
        const { pendingTimers: afterSuccess } = await withContainedTimers(() => client.info.getUsage());
        expect(afterSuccess).toBe(0);
    });
});

describe("non-JSON and transport failures", () => {
    test("a non-JSON 2xx body fails response validation", async () => {
        server.onApi(() => ({ status: 200, body: "<html>maintenance</html>" }));
        const error = await newClient()
            .info.getUsage()
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ParseError);
    });

    test("a non-JSON error body is wrapped by the fetcher and attached to the typed error", async () => {
        // getResponseBody wraps unparseable text as a "non-json" descriptor and returns it
        // as the body, so clients map it by status code rather than via their non-json branch.
        server.onApi(() => ({ status: 401, body: "<html>denied</html>" }));
        const error = await newClient()
            .info.getUsage({}, { maxRetries: 0 })
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Sayari.Unauthorized);
        expect((error as SayariError).body).toEqual({
            ok: false,
            error: { reason: "non-json", statusCode: 401, rawBody: "<html>denied</html>" },
        });
    });

    test("an empty error body still maps to the typed error", async () => {
        server.onApi(() => ({ status: 429 }));
        const error = await newClient()
            .info.getUsage({}, { maxRetries: 0 })
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Sayari.RateLimitExceeded);
        expect((error as SayariError).body).toBeUndefined();
    });
});

describe("retries (fetch spy + fake timers)", () => {
    const realFetch = globalThis.fetch;
    let fetchSpy: jest.SpyInstance;
    let apiStatuses: number[];
    let apiCalls: number;

    function jsonResponse(status: number, body: unknown): Response {
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }

    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
        jest.spyOn(Math, "random").mockReturnValue(0.5); // jitter multiplier = 1
        apiCalls = 0;
        fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (url.endsWith("/oauth/token")) {
                return jsonResponse(200, { access_token: "t", expires_in: 3600, token_type: "Bearer" });
            }
            const status = apiStatuses[Math.min(apiCalls++, apiStatuses.length - 1)];
            return status === 200 ? jsonResponse(200, USAGE_RAW) : jsonResponse(status, errorBody(status));
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        globalThis.fetch = realFetch;
    });

    async function flush(): Promise<void> {
        for (let i = 0; i < 20; i++) {
            await new Promise((r) => setImmediate(r));
        }
    }

    test.each([408, 429, 500, 502, 503])(
        "retries HTTP %i with exponential backoff and then succeeds",
        async (status) => {
            apiStatuses = [status, status, 200];
            const promise = newClient().info.getUsage();

            await flush();
            expect(apiCalls).toBe(1);
            await jest.advanceTimersByTimeAsync(999);
            expect(apiCalls).toBe(1);
            await jest.advanceTimersByTimeAsync(1);
            await flush();
            expect(apiCalls).toBe(2);
            await jest.advanceTimersByTimeAsync(1999);
            expect(apiCalls).toBe(2);
            await jest.advanceTimersByTimeAsync(1);
            await flush();
            expect(apiCalls).toBe(3);

            await expect(promise).resolves.toEqual(USAGE_PARSED);
        },
    );

    test("gives up after maxRetries and surfaces the last status", async () => {
        apiStatuses = [503];
        const promise = newClient()
            .info.getUsage({}, { maxRetries: 3 })
            .catch((e: unknown) => e);
        await jest.advanceTimersByTimeAsync(1000 + 2000 + 4000);
        const error = await promise;

        expect(apiCalls).toBe(4);
        expect((error as object).constructor).toBe(SayariError);
        expect((error as SayariError).statusCode).toBe(503);
    });

    test("caps the backoff delay at 60 seconds", async () => {
        apiStatuses = [500, 500, 500, 500, 500, 500, 500, 500, 200];
        const promise = newClient().info.getUsage({}, { maxRetries: 8 });
        // 1+2+4+8+16+32 = 63s for the first six retries, then 60s (capped) for each of the last two.
        await jest.advanceTimersByTimeAsync(63000);
        await flush();
        expect(apiCalls).toBe(7);
        await jest.advanceTimersByTimeAsync(59999);
        expect(apiCalls).toBe(7);
        await jest.advanceTimersByTimeAsync(1);
        await flush();
        expect(apiCalls).toBe(8);
        await jest.advanceTimersByTimeAsync(60000);
        await expect(promise).resolves.toEqual(USAGE_PARSED);
        expect(apiCalls).toBe(9);
    });

    test.each([400, 401, 404])("does not retry HTTP %i", async (status) => {
        apiStatuses = [status, 200];
        const error = await newClient()
            .info.getUsage()
            .catch((e: unknown) => e);
        expect(apiCalls).toBe(1);
        expect((error as SayariError).statusCode).toBe(status);
    });

    test("maxRetries: 0 disables retries", async () => {
        apiStatuses = [503, 200];
        const error = await newClient()
            .info.getUsage({}, { maxRetries: 0 })
            .catch((e: unknown) => e);
        expect(apiCalls).toBe(1);
        expect((error as SayariError).statusCode).toBe(503);
    });

    test("propagates the transport error message when fetch rejects", async () => {
        fetchSpy.mockImplementation(async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (url.endsWith("/oauth/token")) {
                return jsonResponse(200, { access_token: "t", expires_in: 3600, token_type: "Bearer" });
            }
            throw new TypeError("fetch failed");
        });
        const error = await newClient()
            .info.getUsage()
            .catch((e: unknown) => e);
        expect((error as object).constructor).toBe(SayariError);
        expect((error as Error).message).toBe("fetch failed");
    });

    test("an AbortError from fetch (node-fetch timeout style) is reported as a SayariTimeoutError", async () => {
        fetchSpy.mockImplementation(async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (url.endsWith("/oauth/token")) {
                return jsonResponse(200, { access_token: "t", expires_in: 3600, token_type: "Bearer" });
            }
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            throw err;
        });
        const error = await newClient()
            .info.getUsage()
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(SayariTimeoutError);
        expect((error as Error).message).toBe("Timeout exceeded when calling GET /v1/usage.");
    });
});
