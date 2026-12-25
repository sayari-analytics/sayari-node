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

export const describeLive: jest.Describe = liveCredentials ? describe : describe.skip;
