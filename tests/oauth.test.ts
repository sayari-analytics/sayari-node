import { SayariClient } from "../src/index";
import { describeLive, liveCredentials } from "./helpers/liveCredentials";

// Live suite: skipped unless CLIENT_ID and CLIENT_SECRET are set (see helpers/liveCredentials).
describeLive("OAuth (live API)", () => {
    let client: SayariClient;

    beforeAll(() => {
        client = new SayariClient({
            clientId: liveCredentials!.clientId,
            clientSecret: liveCredentials!.clientSecret,
            environment: liveCredentials!.baseUrl,
        });
    });

    test("entity", async () => {
        const resolution = await client.resolution.resolution({
            name: "Victoria Beckham",
        });

        const entityDetails = await client.entity.getEntity(resolution.data[0].entityId);
        expect(entityDetails.id).toEqual(resolution.data[0].entityId);

        const again = await client.entity.getEntity(resolution.data[0].entityId);
        expect(again.id).toEqual(resolution.data[0].entityId);
    }, 60000);
});
