/**
 * Table-driven contract sweep over every public endpoint method of every
 * Fern-generated resource client, against a local mock server.
 *
 * For each endpoint it verifies:
 *  - the HTTP verb and path the method sends, with bearer auth and SDK headers;
 *  - that a malformed success payload is rejected by response validation;
 *  - that every status the API definition documents maps to its typed error,
 *    carrying the status code and the parsed body;
 *  - that an undocumented status falls back to a plain SayariError;
 *  - that a dropped connection surfaces as a SayariError;
 *  - that a fetch AbortError (how node-fetch reports timeouts) becomes a
 *    SayariTimeoutError naming the verb and path.
 */
import { Sayari, SayariClient, SayariError, SayariTimeoutError } from "../src";
import { ParseError } from "../src/core/schemas/builders/schema-utils/ParseError";
import { ENDPOINTS, EndpointCase } from "./fixtures/endpoints";
import { withContainedTimers } from "./helpers/containTimers";
import { errorBody, installNetworkGuard, MockSayariServer, tokenResponse } from "./helpers/mockSayariServer";

const server = new MockSayariServer();
let restoreFetch: () => void;
let client: SayariClient;

const NO_RETRY = { maxRetries: 0 };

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
    client = new SayariClient({ clientId: "mock-client", clientSecret: "mock-secret", environment: server.url });
});

function pathPattern(template: string): RegExp {
    const escaped = template
        .split(/(\{\w+\})/)
        .map((part) => (/^\{\w+\}$/.test(part) ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("");
    return new RegExp(`^${escaped}$`);
}

function label(e: EndpointCase): string {
    return `${e.resource}.${e.method}`;
}

/** Resources whose public methods hit the API; `auth` is called with the token provider bypassed. */
function resourceInstance(c: SayariClient, resource: string): object {
    return (c as unknown as Record<string, object>)[resource];
}

describe("endpoint catalogue", () => {
    test("lists every public method of every resource client exactly once", () => {
        const resources = Array.from(new Set(ENDPOINTS.map((e) => e.resource)));
        const actual: string[] = [];
        for (const resource of resources) {
            const proto = Object.getPrototypeOf(resourceInstance(client, resource));
            for (const name of Object.getOwnPropertyNames(proto)) {
                if (name !== "constructor" && !name.startsWith("_") && typeof proto[name] === "function") {
                    actual.push(`${resource}.${name}`);
                }
            }
        }
        const catalogued = ENDPOINTS.map(label);
        expect(new Set(catalogued).size).toBe(catalogued.length);
        expect(catalogued.sort()).toEqual(actual.sort());
    });

    test("covers every resource getter on SayariClient", () => {
        const getters = Object.entries(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(SayariClient.prototype)))
            .filter(([, d]) => typeof d.get === "function")
            .map(([name]) => name)
            .sort();
        expect(Array.from(new Set(ENDPOINTS.map((e) => e.resource))).sort()).toEqual(getters);
    });
});

describe.each(ENDPOINTS.map((e) => [label(e), e] as const))("%s", (_name, endpoint) => {
    const isTokenEndpoint = endpoint.resource === "auth";

    test(`sends ${endpoint.httpMethod} ${endpoint.path} with SDK headers and validates the response`, async () => {
        server.onApi(() => ({ status: 200, body: 42 }));
        if (isTokenEndpoint) {
            server.onToken(() => ({ status: 200, body: 42 }));
        }

        const outcome = await endpoint.invoke(client, NO_RETRY).then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
        );

        if (endpoint.returnsBody) {
            expect(outcome).toHaveProperty("error");
            const error = (outcome as { error: unknown }).error;
            expect(error).toBeInstanceOf(ParseError);
            expect((error as ParseError).errors.length).toBeGreaterThan(0);
            expect((error as ParseError).message).toMatch(
                /Expected (object|list)\. Received 42\.|Missing required key/,
            );
        } else {
            // Void endpoints resolve on any 2xx and never interpret the body.
            expect(outcome).toEqual({ value: undefined });
        }

        const sent = isTokenEndpoint
            ? server.tokenRequests()[server.tokenRequests().length - 1]
            : server.lastApiRequest();
        expect(sent.method).toBe(endpoint.httpMethod);
        expect(sent.path).toMatch(pathPattern(endpoint.path));
        expect(sent.headers["x-fern-sdk-name"]).toBe("@sayari/sdk");
        expect(sent.headers["x-fern-language"]).toBe("JavaScript");
        expect(sent.headers["user-agent"]).toMatch(/^@sayari\/sdk\//);
        if (isTokenEndpoint) {
            // Calling auth.getToken through the client first obtains a token for itself.
            expect(server.tokenRequests().length).toBeGreaterThanOrEqual(1);
        } else {
            expect(sent.headers.authorization).toBe("Bearer test-access-token");
            expect(server.tokenRequests()).toHaveLength(1);
        }
        if (endpoint.sendsBody) {
            expect(sent.headers["content-type"]).toBe("application/json");
            expect(sent.json).toBeDefined();
        } else {
            expect(sent.rawBody).toBe("");
        }
    });

    const documented = Object.entries(endpoint.errors).map(([status, cls]) => [Number(status), cls] as const);

    test.each(documented)("maps HTTP %i to Sayari.%s", async (status, className) => {
        const body = errorBody(status);
        server.onApi(() => ({ status, body }));
        if (isTokenEndpoint) {
            // The client fetches its own token before calling auth.getToken; let the first succeed.
            let calls = 0;
            server.onToken(() => (calls++ === 0 ? tokenResponse() : { status, body }));
        }

        const error = await endpoint.invoke(client, NO_RETRY).then(
            () => {
                throw new Error("expected the call to reject");
            },
            (e: unknown) => e,
        );

        const ErrorClass = (Sayari as unknown as Record<string, new (...args: never[]) => Error>)[className];
        expect(typeof ErrorClass).toBe("function");
        expect(error).toBeInstanceOf(ErrorClass);
        expect(error).toBeInstanceOf(SayariError);
        expect((error as SayariError).statusCode).toBe(status);
        expect((error as SayariError).body).toEqual(body);
        expect((error as Error).message).toBe(
            `${className}\nStatus code: ${status}\nBody: ${JSON.stringify(body, undefined, 2)}`,
        );
    });

    test("falls back to a plain SayariError for an undocumented status", async () => {
        const body = { detail: "I'm a teapot" };
        server.onApi(() => ({ status: 418, body }));
        if (isTokenEndpoint) {
            let calls = 0;
            server.onToken(() => (calls++ === 0 ? tokenResponse() : { status: 418, body }));
        }

        const error = await endpoint.invoke(client, NO_RETRY).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(SayariError);
        expect((error as object).constructor).toBe(SayariError);
        expect((error as SayariError).statusCode).toBe(418);
        expect((error as SayariError).body).toEqual(body);
    });

    test("surfaces a dropped connection as a status-less SayariError", async () => {
        server.onApi(() => ({ status: 200, destroySocket: true }));
        if (isTokenEndpoint) {
            let calls = 0;
            server.onToken(() => (calls++ === 0 ? tokenResponse() : { status: 200, destroySocket: true }));
        }

        const { result: error } = await withContainedTimers(() =>
            endpoint.invoke(client, NO_RETRY).catch((e: unknown) => e),
        );

        // The exact message depends on the realm the fetch TypeError comes from (see
        // sdk-client.test.ts for message propagation); here we pin the error type.
        expect((error as object).constructor).toBe(SayariError);
        expect((error as SayariError).statusCode).toBeUndefined();
        expect((error as SayariError).body).toBeUndefined();
    });

    test("reports a fetch AbortError as a SayariTimeoutError naming the endpoint", async () => {
        const guardedFetch = globalThis.fetch;
        let tokenCalls = 0;
        const spy = jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
            // Let the client's own token request through (first call to /oauth/token).
            if (url.pathname === "/oauth/token" && tokenCalls++ === 0) {
                return guardedFetch(input, init);
            }
            const abort = new Error("The operation was aborted.");
            abort.name = "AbortError";
            throw abort;
        });
        try {
            const { result: error } = await withContainedTimers(() =>
                endpoint.invoke(client, NO_RETRY).catch((e: unknown) => e),
            );

            expect(error).toBeInstanceOf(SayariTimeoutError);
            expect((error as Error).message).toBe(`Timeout exceeded when calling ${endpoint.apiRoute}.`);
            expect(endpoint.apiRoute.startsWith(`${endpoint.httpMethod} `)).toBe(true);
        } finally {
            spy.mockRestore();
        }
    });
});
