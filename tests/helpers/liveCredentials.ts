/**
 * Gate for suites that call the real Sayari API.
 *
 * They run only when both CLIENT_ID and CLIENT_SECRET are set to non-empty
 * values (as in CI); otherwise the suite is skipped instead of failing with
 * 401s. BASE_URL optionally points them at a non-production environment.
 */
export interface LiveCredentials {
    clientId: string;
    clientSecret: string;
    baseUrl: string;
}

export const DEFAULT_LIVE_BASE_URL = "https://api.sayari.com";

export function readLiveCredentials(env: NodeJS.ProcessEnv = process.env): LiveCredentials | undefined {
    const clientId = env.CLIENT_ID?.trim();
    const clientSecret = env.CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
        return undefined;
    }
    const baseUrl = env.BASE_URL?.trim() || DEFAULT_LIVE_BASE_URL;
    return { clientId, clientSecret, baseUrl };
}

export const liveCredentials = readLiveCredentials();

/** `describe` when live credentials are configured, `describe.skip` otherwise. */
export const describeLive: jest.Describe = liveCredentials ? describe : describe.skip;
