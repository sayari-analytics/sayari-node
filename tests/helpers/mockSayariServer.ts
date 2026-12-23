/**
 * A real HTTP server on 127.0.0.1 that stands in for the Sayari API.
 *
 * The SDK under test talks to it with its normal fetch pipeline, so URL
 * joining, query serialisation, headers, JSON bodies, retries and timeouts are
 * exercised for real. No Sayari credentials are needed or used.
 */
import http from "http";
import { AddressInfo } from "net";

export interface RecordedRequest {
    method: string;
    /** Path without query string, still percent-encoded as sent on the wire. */
    path: string;
    query: URLSearchParams;
    headers: http.IncomingHttpHeaders;
    rawBody: string;
    /** Parsed JSON body, or undefined when the body is empty. */
    json: unknown;
}

export interface MockResponse {
    status: number;
    /** Objects/arrays/numbers are JSON-encoded; strings are sent verbatim. */
    body?: unknown;
    headers?: Record<string, string>;
    /** Delay before responding, in milliseconds. */
    delayMs?: number;
    /** Destroy the socket without responding, simulating a network failure. */
    destroySocket?: boolean;
}

export type Responder = (req: RecordedRequest) => MockResponse | Promise<MockResponse>;

export const TOKEN_PATH = "/oauth/token";

export interface TokenOptions {
    accessToken?: string;
    expiresIn?: number;
}

export function tokenResponse({
    accessToken = "test-access-token",
    expiresIn = 3600,
}: TokenOptions = {}): MockResponse {
    return {
        status: 200,
        body: { access_token: accessToken, expires_in: expiresIn, token_type: "Bearer" },
    };
}

export function errorBody(status: number, message = `mock error ${status}`) {
    return { status, message: [message], success: false };
}

export class MockSayariServer {
    public readonly requests: RecordedRequest[] = [];
    private server: http.Server | undefined;
    private readonly sockets = new Set<import("net").Socket>();
    /** Pending response delays, cancelled on stop() so no timer outlives the server. */
    private readonly delays = new Set<{ timer: NodeJS.Timeout; resolve: () => void }>();
    private tokenResponder: Responder = () => tokenResponse();
    private apiResponder: Responder = () => ({ status: 500, body: errorBody(500, "no responder configured") });

    get url(): string {
        if (this.server == null) {
            throw new Error("MockSayariServer.url read before start()");
        }
        const { port } = this.server.address() as AddressInfo;
        return `http://127.0.0.1:${port}`;
    }

    async start(): Promise<this> {
        this.server = http.createServer((req, res) => {
            void this.handle(req, res);
        });
        this.server.on("connection", (socket) => {
            this.sockets.add(socket);
            socket.on("close", () => this.sockets.delete(socket));
        });
        await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
        return this;
    }

    async stop(): Promise<void> {
        for (const delay of this.delays) {
            clearTimeout(delay.timer);
            delay.resolve();
        }
        this.delays.clear();
        for (const socket of this.sockets) {
            socket.destroy();
        }
        if (this.server != null) {
            await new Promise<void>((resolve, reject) => this.server!.close((err) => (err ? reject(err) : resolve())));
            this.server = undefined;
        }
    }

    /** Clears recorded requests and restores default responders. */
    reset(): void {
        this.requests.length = 0;
        this.tokenResponder = () => tokenResponse();
        this.apiResponder = () => ({ status: 500, body: errorBody(500, "no responder configured") });
    }

    onToken(responder: Responder): this {
        this.tokenResponder = responder;
        return this;
    }

    onApi(responder: Responder): this {
        this.apiResponder = responder;
        return this;
    }

    /** Responds to API calls with the given responses in order; the last one repeats. */
    onApiSequence(responses: MockResponse[]): this {
        if (responses.length === 0) {
            throw new Error("onApiSequence requires at least one response");
        }
        let i = 0;
        this.apiResponder = () => responses[Math.min(i++, responses.length - 1)];
        return this;
    }

    tokenRequests(): RecordedRequest[] {
        return this.requests.filter((r) => r.path === TOKEN_PATH);
    }

    apiRequests(): RecordedRequest[] {
        return this.requests.filter((r) => r.path !== TOKEN_PATH);
    }

    lastApiRequest(): RecordedRequest {
        const api = this.apiRequests();
        if (api.length === 0) {
            throw new Error("No API request was recorded");
        }
        return api[api.length - 1];
    }

    private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
            chunks.push(chunk as Buffer);
        }
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        let json: unknown = undefined;
        if (rawBody.length > 0) {
            try {
                json = JSON.parse(rawBody);
            } catch {
                json = undefined;
            }
        }
        const recorded: RecordedRequest = {
            method: req.method ?? "",
            path: parsedUrl.pathname,
            query: parsedUrl.searchParams,
            headers: req.headers,
            rawBody,
            json,
        };
        this.requests.push(recorded);

        const responder = recorded.path === TOKEN_PATH ? this.tokenResponder : this.apiResponder;
        let response: MockResponse;
        try {
            response = await responder(recorded);
        } catch (err) {
            response = { status: 599, body: `responder threw: ${String(err)}` };
        }

        if (response.delayMs != null && response.delayMs > 0) {
            await new Promise<void>((resolve) => {
                const delay = {
                    timer: setTimeout(() => {
                        this.delays.delete(delay);
                        resolve();
                    }, response.delayMs),
                    resolve,
                };
                this.delays.add(delay);
            });
        }
        if (response.destroySocket) {
            req.socket.destroy();
            return;
        }
        if (res.destroyed) {
            return;
        }
        const isString = typeof response.body === "string";
        const payload =
            response.body === undefined ? "" : isString ? (response.body as string) : JSON.stringify(response.body);
        res.writeHead(response.status, {
            "Content-Type": isString ? "text/plain" : "application/json",
            ...response.headers,
        });
        res.end(payload);
    }
}

/**
 * Replaces global fetch with a wrapper that refuses any host other than the
 * local mock server, so a mis-wired client can never reach the real API.
 * Returns a function that restores the original fetch.
 */
export function installNetworkGuard(): () => void {
    const original = globalThis.fetch;
    const guarded: typeof fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (url.hostname !== "127.0.0.1") {
            throw new Error(`Network guard: blocked request to non-mock host ${url.host}`);
        }
        return original(input, init);
    };
    globalThis.fetch = guarded;
    return () => {
        globalThis.fetch = original;
    };
}
