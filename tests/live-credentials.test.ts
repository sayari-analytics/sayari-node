import { DEFAULT_LIVE_BASE_URL, readLiveCredentials } from "./helpers/liveCredentials";

describe("readLiveCredentials", () => {
    test.each([
        ["both unset", {}],
        ["id unset", { CLIENT_SECRET: "s" }],
        ["secret unset", { CLIENT_ID: "c" }],
        ["empty strings", { CLIENT_ID: "", CLIENT_SECRET: "" }],
        ["whitespace only", { CLIENT_ID: "  ", CLIENT_SECRET: "s" }],
    ])("returns undefined when %s", (_label, env) => {
        expect(readLiveCredentials(env as NodeJS.ProcessEnv)).toBeUndefined();
    });

    test("defaults the base URL to production", () => {
        expect(readLiveCredentials({ CLIENT_ID: " c ", CLIENT_SECRET: "s" } as NodeJS.ProcessEnv)).toEqual({
            clientId: "c",
            clientSecret: "s",
            baseUrl: DEFAULT_LIVE_BASE_URL,
        });
    });

    test("honours BASE_URL when set and non-empty", () => {
        const env = { CLIENT_ID: "c", CLIENT_SECRET: "s", BASE_URL: "https://api.internal.sayari.com" };
        expect(readLiveCredentials(env as NodeJS.ProcessEnv)?.baseUrl).toBe("https://api.internal.sayari.com");
        expect(readLiveCredentials({ ...env, BASE_URL: "" } as NodeJS.ProcessEnv)?.baseUrl).toBe(DEFAULT_LIVE_BASE_URL);
    });
});
