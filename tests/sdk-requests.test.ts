import { Sayari, SayariClient } from "../src";
import { installNetworkGuard, MockSayariServer, RecordedRequest } from "./helpers/mockSayariServer";

const server = new MockSayariServer();
let restoreFetch: () => void;
let client: SayariClient;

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
    // Bodies are irrelevant for request-shape assertions; void success is enough.
    server.onApi(() => ({ status: 200, body: 0 }));
    client = new SayariClient({ clientId: "c", clientSecret: "s", environment: server.url });
});

async function captureRequest(call: () => Promise<unknown>): Promise<RecordedRequest> {
    await call().catch(() => undefined);
    return server.lastApiRequest();
}

function sortedQueryPairs(req: RecordedRequest): [string, string][] {
    return Array.from(req.query.entries()).sort(([a, av], [b, bv]) =>
        a === b ? av.localeCompare(bv) : a.localeCompare(b),
    );
}

function sorted(pairs: [string, string][]): [string, string][] {
    return [...pairs].sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
}

describe("entity.getEntity", () => {
    test("serialises every pagination and relationship filter", async () => {
        const req = await captureRequest(() =>
            client.entity.getEntity("ent/1", {
                attributesAdditionalInformationNext: "ai-n",
                attributesAdditionalInformationPrev: "ai-p",
                attributesAdditionalInformationLimit: 1,
                attributesAddressNext: "ad-n",
                attributesAddressPrev: "ad-p",
                attributesAddressLimit: 2,
                attributesBusinessPurposeNext: "bp-n",
                attributesBusinessPurposePrev: "bp-p",
                attributesBusinessPurposeLimit: 3,
                attributesCompanyTypeNext: "ct-n",
                attributesCompanyTypePrev: "ct-p",
                attributesCompanyTypeLimit: 4,
                attributesCountryNext: "co-n",
                attributesCountryPrev: "co-p",
                attributesCountryLimit: 5,
                attributesIdentifierNext: "id-n",
                attributesIdentifierPrev: "id-p",
                attributesIdentifierLimit: 6,
                attributesNameNext: "na-n",
                attributesNamePrev: "na-p",
                attributesNameLimit: 7,
                attributesStatusNext: "st-n",
                attributesStatusPrev: "st-p",
                attributesStatusLimit: 8,
                relationshipsNext: "r-n",
                relationshipsPrev: "r-p",
                relationshipsLimit: 9,
                relationshipsType: "shareholder_of",
                relationshipsSort: "-shares",
                relationshipsStartDate: "2020-01-01",
                relationshipsEndDate: "2021-01-01",
                relationshipsMinShares: 25,
                relationshipsCountry: ["USA", "GBR"],
                relationshipsArrivalCountry: ["CHN"],
                relationshipsArrivalState: "CA",
                relationshipsArrivalCity: "Los Angeles",
                relationshipsDepartureCountry: ["VNM", "THA"],
                relationshipsDepartureState: "HN",
                relationshipsDepartureCity: "Hanoi",
                relationshipsPartnerName: "Acme",
                relationshipsPartnerRisk: ["acea_default_list", "aspi_uyghur_forced_labor_report_entity"],
                relationshipsHsCode: "8536",
                possiblySameAsNext: "psa-n",
                possiblySameAsPrev: "psa-p",
                possiblySameAsLimit: 10,
                referencedByNext: "rb-n",
                referencedByPrev: "rb-p",
                referencedByLimit: 11,
            }),
        );

        expect(req.method).toBe("GET");
        expect(req.path).toBe("/v1/entity/ent%2F1");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["attributes.additional_information.next", "ai-n"],
                ["attributes.additional_information.prev", "ai-p"],
                ["attributes.additional_information.limit", "1"],
                ["attributes.address.next", "ad-n"],
                ["attributes.address.prev", "ad-p"],
                ["attributes.address.limit", "2"],
                ["attributes.business_purpose.next", "bp-n"],
                ["attributes.business_purpose.prev", "bp-p"],
                ["attributes.business_purpose.limit", "3"],
                ["attributes.company_type.next", "ct-n"],
                ["attributes.company_type.prev", "ct-p"],
                ["attributes.company_type.limit", "4"],
                ["attributes.country.next", "co-n"],
                ["attributes.country.prev", "co-p"],
                ["attributes.country.limit", "5"],
                ["attributes.identifier.next", "id-n"],
                ["attributes.identifier.prev", "id-p"],
                ["attributes.identifier.limit", "6"],
                ["attributes.name.next", "na-n"],
                ["attributes.name.prev", "na-p"],
                ["attributes.name.limit", "7"],
                ["attributes.status.next", "st-n"],
                ["attributes.status.prev", "st-p"],
                ["attributes.status.limit", "8"],
                ["relationships.next", "r-n"],
                ["relationships.prev", "r-p"],
                ["relationships.limit", "9"],
                ["relationships.type", "shareholder_of"],
                ["relationships.sort", "-shares"],
                ["relationships.startDate", "2020-01-01"],
                ["relationships.endDate", "2021-01-01"],
                ["relationships.minShares", "25"],
                ["relationships.country", "USA"],
                ["relationships.country", "GBR"],
                ["relationships.arrivalCountry", "CHN"],
                ["relationships.arrivalState", "CA"],
                ["relationships.arrivalCity", "Los Angeles"],
                ["relationships.departureCountry", "VNM"],
                ["relationships.departureCountry", "THA"],
                ["relationships.departureState", "HN"],
                ["relationships.departureCity", "Hanoi"],
                ["relationships.partnerName", "Acme"],
                ["relationships.partnerRisk", "acea_default_list"],
                ["relationships.partnerRisk", "aspi_uyghur_forced_labor_report_entity"],
                ["relationships.hsCode", "8536"],
                ["possibly_same_as.next", "psa-n"],
                ["possibly_same_as.prev", "psa-p"],
                ["possibly_same_as.limit", "10"],
                ["referenced_by.next", "rb-n"],
                ["referenced_by.prev", "rb-p"],
                ["referenced_by.limit", "11"],
            ]),
        );
    });

    test("accepts scalar forms of the multi-valued filters", async () => {
        const req = await captureRequest(() =>
            client.entity.getEntity("e", {
                relationshipsCountry: "USA",
                relationshipsArrivalCountry: "CHN",
                relationshipsDepartureCountry: "VNM",
                relationshipsPartnerRisk: "acea_default_list",
            }),
        );
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["relationships.country", "USA"],
                ["relationships.arrivalCountry", "CHN"],
                ["relationships.departureCountry", "VNM"],
                ["relationships.partnerRisk", "acea_default_list"],
            ]),
        );
    });

    test("rejects an invalid enum value before sending anything", async () => {
        await expect(
            client.entity.getEntity("e", { relationshipsCountry: "NOT_A_COUNTRY" as Sayari.Country }),
        ).rejects.toThrow(/NOT_A_COUNTRY/);
        expect(server.apiRequests()).toHaveLength(0);
    });

    test("sends no query string when no options are given", async () => {
        const req = await captureRequest(() => client.entity.entitySummary("abc"));
        expect(req.path).toBe("/v1/entity_summary/abc");
        expect(sortedQueryPairs(req)).toEqual([]);
    });
});

const FULL_TRAVERSAL: Sayari.Traversal = {
    limit: 10,
    offset: 20,
    minDepth: 1,
    maxDepth: 4,
    relationships: ["shareholder_of", "director_of"],
    psa: true,
    countries: ["USA", "GBR"],
    types: ["company", "person"],
    sanctioned: true,
    pep: false,
    minShares: 25,
    includeUnknownShares: true,
    excludeFormerRelationships: false,
    excludeClosedEntities: true,
    riskCategories: ["adverse_media", "export_controls"],
    euHighRiskThird: true,
    reputationalRiskModernSlavery: false,
    stateOwned: true,
    formerlySanctioned: false,
    reputationalRiskTerrorism: true,
    reputationalRiskOrganizedCrime: false,
    reputationalRiskFinancialCrime: true,
    reputationalRiskBriberyAndCorruption: false,
    reputationalRiskOther: true,
    reputationalRiskCybercrime: false,
    regulatoryAction: true,
    lawEnforcementAction: false,
    xinjiangGeospatial: true,
};

const FULL_TRAVERSAL_QUERY: [string, string][] = sorted([
    ["limit", "10"],
    ["offset", "20"],
    ["min_depth", "1"],
    ["max_depth", "4"],
    ["relationships", "shareholder_of"],
    ["relationships", "director_of"],
    ["psa", "true"],
    ["countries", "USA"],
    ["countries", "GBR"],
    ["types", "company"],
    ["types", "person"],
    ["sanctioned", "true"],
    ["pep", "false"],
    ["min_shares", "25"],
    ["include_unknown_shares", "true"],
    ["exclude_former_relationships", "false"],
    ["exclude_closed_entities", "true"],
    ["risk_categories", '["adverse_media","export_controls"]'],
    ["eu_high_risk_third", "true"],
    ["reputational_risk_modern_slavery", "false"],
    ["state_owned", "true"],
    ["formerly_sanctioned", "false"],
    ["reputational_risk_terrorism", "true"],
    ["reputational_risk_organized_crime", "false"],
    ["reputational_risk_financial_crime", "true"],
    ["reputational_risk_bribery_and_corruption", "false"],
    ["reputational_risk_other", "true"],
    ["reputational_risk_cybercrime", "false"],
    ["regulatory_action", "true"],
    ["law_enforcement_action", "false"],
    ["xinjiang_geospatial", "true"],
]);

describe.each([
    ["traversal", "/v1/traversal/root%201"],
    ["ubo", "/v1/ubo/root%201"],
    ["ownership", "/v1/downstream/root%201"],
    ["watchlist", "/v1/watchlist/root%201"],
] as const)("traversal.%s", (method, path) => {
    test("serialises every traversal filter", async () => {
        const req = await captureRequest(() => client.traversal[method]("root 1", FULL_TRAVERSAL));
        expect(req.method).toBe("GET");
        expect(req.path).toBe(path);
        expect(sortedQueryPairs(req)).toEqual(FULL_TRAVERSAL_QUERY);
    });

    test("accepts scalar relationships/countries/types", async () => {
        const req = await captureRequest(() =>
            client.traversal[method]("r", { relationships: "has_shareholder", countries: "DEU", types: "vessel" }),
        );
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["relationships", "has_shareholder"],
                ["countries", "DEU"],
                ["types", "vessel"],
            ]),
        );
    });
});

describe("traversal.shortestPath", () => {
    test.each([
        [
            ["a", "b"],
            ["a", "b"],
        ],
        ["only", ["only"]],
    ] as const)("repeats the entities parameter (%j)", async (entities, expected) => {
        const req = await captureRequest(() =>
            client.traversal.shortestPath({ entities: entities as string | string[] }),
        );
        expect(req.path).toBe("/v1/shortest_path");
        expect(req.query.getAll("entities")).toEqual(expected);
    });
});

describe("search", () => {
    test("searchEntityGet serialises query, fields and flags", async () => {
        const req = await captureRequest(() =>
            client.search.searchEntityGet({
                q: "acme corp",
                limit: 5,
                offset: 10,
                fields: ["name", "identifier"],
                facets: true,
                geoFacets: false,
                advanced: true,
            }),
        );
        expect(req.method).toBe("GET");
        expect(req.path).toBe("/v1/search/entity");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["q", "acme corp"],
                ["limit", "5"],
                ["offset", "10"],
                ["fields", "name"],
                ["fields", "identifier"],
                ["facets", "true"],
                ["geo_facets", "false"],
                ["advanced", "true"],
            ]),
        );
    });

    test("searchEntityGet accepts a single field", async () => {
        const req = await captureRequest(() => client.search.searchEntityGet({ q: "x", fields: "address" }));
        expect(req.query.getAll("fields")).toEqual(["address"]);
    });

    test("searchRecordGet serialises query and flags", async () => {
        const req = await captureRequest(() =>
            client.search.searchRecordGet({ q: "rec", limit: 1, offset: 2, facets: false, advanced: true }),
        );
        expect(req.path).toBe("/v1/search/record");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["q", "rec"],
                ["limit", "1"],
                ["offset", "2"],
                ["facets", "false"],
                ["advanced", "true"],
            ]),
        );
    });

    test("searchEntity POSTs the search body and pages via query", async () => {
        const req = await captureRequest(() =>
            client.search.searchEntity({
                limit: 3,
                offset: 6,
                q: "acme",
                fields: ["name"],
                facets: true,
                geoFacets: true,
                advanced: false,
            }),
        );
        expect(req.method).toBe("POST");
        expect(req.path).toBe("/v1/search/entity");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "3"],
                ["offset", "6"],
            ]),
        );
        expect(req.json).toEqual({ q: "acme", fields: ["name"], facets: true, geo_facets: true, advanced: false });
    });

    test("searchRecord POSTs the search body and pages via query", async () => {
        const req = await captureRequest(() =>
            client.search.searchRecord({ limit: 1, offset: 2, q: "deed", facets: false, advanced: true }),
        );
        expect(req.method).toBe("POST");
        expect(req.path).toBe("/v1/search/record");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "1"],
                ["offset", "2"],
            ]),
        );
        expect(req.json).toEqual({ q: "deed", facets: false, advanced: true });
    });
});

describe("trade", () => {
    test.each([
        ["searchShipments", "/v1/trade/search/shipments"],
        ["searchSuppliers", "/v1/trade/search/suppliers"],
        ["searchBuyers", "/v1/trade/search/buyers"],
    ] as const)("%s POSTs the query body with paging in the query string", async (m, path) => {
        const req = await captureRequest(() =>
            client.trade[m]({ limit: 2, offset: 4, q: "steel", filter: { hsCode: ["7208"], buyerName: ["Acme"] } }),
        );
        expect(req.method).toBe("POST");
        expect(req.path).toBe(path);
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "2"],
                ["offset", "4"],
            ]),
        );
        expect(req.json).toEqual({ q: "steel", filter: { hs_code: ["7208"], buyer_name: ["Acme"] } });
    });
});

describe("resolution", () => {
    test("resolution serialises every attribute and tuning parameter", async () => {
        const req = await captureRequest(() =>
            client.resolution.resolution({
                limit: 5,
                offset: 1,
                name: ["Acme", "Acme Ltd"],
                address: ["1 Main St"],
                city: ["Springfield"],
                state: ["IL"],
                country: ["USA", "CAN"],
                identifier: ["acer_code", "aer_free_zone_license"],
                dateOfBirth: ["1970-01-01"],
                contact: ["+1 555 0100"],
                type: ["company", "person"],
                profile: "suppliers",
                nameMinPercentage: 80,
                nameMinTokens: 2,
                minScoreThreshold: 0.5,
                searchFallback: true,
                cutoffThreshold: 0.9,
                candidatePoolSize: 50,
                skipPostProcess: false,
                enableLlmClean: true,
            }),
        );
        expect(req.method).toBe("GET");
        expect(req.path).toBe("/v1/resolution");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "5"],
                ["offset", "1"],
                ["name", "Acme"],
                ["name", "Acme Ltd"],
                ["address", "1 Main St"],
                ["city", "Springfield"],
                ["state", "IL"],
                ["country", "USA"],
                ["country", "CAN"],
                ["identifier", "acer_code"],
                ["identifier", "aer_free_zone_license"],
                ["date_of_birth", "1970-01-01"],
                ["contact", "+1 555 0100"],
                ["type", "company"],
                ["type", "person"],
                ["profile", "suppliers"],
                ["name_min_percentage", "80"],
                ["name_min_tokens", "2"],
                ["min_score_threshold", "0.5"],
                ["search_fallback", "true"],
                ["cutoff_threshold", "0.9"],
                ["candidate_pool_size", "50"],
                ["skip_post_process", "false"],
                ["enable_llm_clean", "true"],
            ]),
        );
    });

    test("resolution accepts scalar forms of every multi-valued attribute", async () => {
        const req = await captureRequest(() =>
            client.resolution.resolution({
                name: "Acme",
                address: "1 Main St",
                city: "Springfield",
                state: "IL",
                country: "USA",
                identifier: "acer_code",
                dateOfBirth: "1970-01-01",
                contact: "a@b.c",
                type: "company",
            }),
        );
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["name", "Acme"],
                ["address", "1 Main St"],
                ["city", "Springfield"],
                ["state", "IL"],
                ["country", "USA"],
                ["identifier", "acer_code"],
                ["date_of_birth", "1970-01-01"],
                ["contact", "a@b.c"],
                ["type", "company"],
            ]),
        );
    });

    test("resolution parses a match into camelCase SDK types", async () => {
        server.onApi(() => ({
            status: 200,
            body: {
                fields: { name: ["victoria beckham"], date_of_birth: ["1974-04-17"] },
                data: [
                    {
                        profile: "corporate",
                        score: 91.5,
                        entity_id: "abc123",
                        label: "Victoria Beckham",
                        type: "person",
                        identifiers: [],
                        psa_id: 7,
                        addresses: ["London"],
                        countries: ["GBR"],
                        sources: ["src1"],
                        typed_matched_queries: ["name|0"],
                        matched_queries: ["name"],
                        highlight: { name: ["<em>Victoria</em> Beckham"] },
                        explanation: {
                            name: [{ matched: "Victoria Beckham", match_quality: "high", n_common_term_matches: 2 }],
                        },
                        match_strength: { value: "strong" },
                    },
                ],
            },
        }));

        const result = await client.resolution.resolution({ name: "Victoria Beckham" });

        expect(result.fields).toEqual({ name: ["victoria beckham"], dateOfBirth: ["1974-04-17"] });
        expect(result.data).toHaveLength(1);
        expect(result.data[0]).toMatchObject({
            entityId: "abc123",
            psaId: 7,
            typedMatchedQueries: ["name|0"],
            matchedQueries: ["name"],
            explanation: { name: [{ matched: "Victoria Beckham", matchQuality: "high", nCommonTermMatches: 2 }] },
            matchStrength: { value: "strong" },
        });
    });

    test("resolutionPost sends attributes as the body and options in the query", async () => {
        const req = await captureRequest(() =>
            client.resolution.resolutionPost({
                limit: 1,
                offset: 2,
                enableLlmClean: false,
                body: { name: ["Acme"], country: ["USA"], profile: "corporate" },
            }),
        );
        expect(req.method).toBe("POST");
        expect(req.path).toBe("/v1/resolution");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "1"],
                ["offset", "2"],
                ["enable_llm_clean", "false"],
            ]),
        );
        expect(req.json).toEqual({ name: ["Acme"], country: ["USA"], profile: "corporate" });
    });

    test("resolutionPersisted targets the project and pages via query", async () => {
        const req = await captureRequest(() =>
            client.resolution.resolutionPersisted("proj 1", { limit: 3, offset: 9, body: { name: ["Acme"] } }),
        );
        expect(req.method).toBe("POST");
        expect(req.path).toBe("/v1/resolution/persisted/proj%201");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "3"],
                ["offset", "9"],
            ]),
        );
        expect(req.json).toEqual({ name: ["Acme"] });
    });
});

const SUPPLY_CHAIN_FILTERS = {
    product: ["6004"],
    notProduct: ["6005"],
    risk: ["acea_default_list"] as Sayari.Risk[],
    notRisk: ["aspi_uyghur_forced_labor_report_entity"] as Sayari.Risk[],
    countries: ["CHN"] as Sayari.Country[],
    notCountries: ["USA"] as Sayari.Country[],
    shipmentCountry: ["VNM"] as Sayari.Country[],
    notShipmentCountry: ["THA"] as Sayari.Country[],
    tier1ShipmentCountry: ["IND"] as Sayari.Country[],
    tier2ShipmentCountry: ["BGD"] as Sayari.Country[],
    tier3ShipmentCountry: ["PAK"] as Sayari.Country[],
    tier4ShipmentCountry: ["IDN"] as Sayari.Country[],
    tier5ShipmentCountry: ["MYS"] as Sayari.Country[],
    component: ["5201"],
    notComponent: ["5202"],
    minDate: "2023-01-01",
    maxDate: "2023-12-31",
    maxDepth: 3,
    limit: 15,
};

const SUPPLY_CHAIN_QUERY: [string, string][] = sorted([
    ["product", '["6004"]'],
    ["-product", '["6005"]'],
    ["risk", '["acea_default_list"]'],
    ["-risk", '["aspi_uyghur_forced_labor_report_entity"]'],
    ["countries", '["CHN"]'],
    ["-countries", '["USA"]'],
    ["shipment_country", '["VNM"]'],
    ["-shipment_country", '["THA"]'],
    ["tier1_shipment_country", '["IND"]'],
    ["tier2_shipment_country", '["BGD"]'],
    ["tier3_shipment_country", '["PAK"]'],
    ["tier4_shipment_country", '["IDN"]'],
    ["tier5_shipment_country", '["MYS"]'],
    ["component", '["5201"]'],
    ["-component", '["5202"]'],
    ["min_date", "2023-01-01"],
    ["max_date", "2023-12-31"],
    ["max_depth", "3"],
    ["limit", "15"],
]);

describe("supply chain", () => {
    test("supplyChain.upstreamTradeTraversal JSON-encodes list filters", async () => {
        const req = await captureRequest(() => client.supplyChain.upstreamTradeTraversal("ent", SUPPLY_CHAIN_FILTERS));
        expect(req.path).toBe("/v1/supply_chain/upstream/ent");
        expect(sortedQueryPairs(req)).toEqual(SUPPLY_CHAIN_QUERY);
    });

    test("projectEntity.projectEntitySupplyChain JSON-encodes list filters", async () => {
        const req = await captureRequest(() =>
            client.projectEntity.projectEntitySupplyChain("p", "e", SUPPLY_CHAIN_FILTERS),
        );
        expect(req.path).toBe("/v1/projects/p/entities/e/supply_chain/upstream");
        expect(sortedQueryPairs(req)).toEqual(SUPPLY_CHAIN_QUERY);
    });

    test("projectEntity.projectEntitySupplyChainSummary serialises its filters", async () => {
        const req = await captureRequest(() =>
            client.projectEntity.projectEntitySupplyChainSummary("p", "e", {
                product: ["8536"],
                notProduct: ["8537"],
                riskFactors: ["acea_default_list"],
                notRisk: ["aspi_uyghur_forced_labor_report_entity"],
                countries: ["CHN"],
                notCountries: ["USA"],
                component: ["1"],
                notComponent: ["2"],
                minDate: "2023-01-01",
                maxDate: "2023-06-30",
                maxDepth: 2,
                limit: 4,
            }),
        );
        expect(req.path).toBe("/v1/projects/p/entities/e/supply_chain/upstream_summary");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["product", '["8536"]'],
                ["-product", '["8537"]'],
                ["risk_factors", '["acea_default_list"]'],
                ["-risk_factors", '["aspi_uyghur_forced_labor_report_entity"]'],
                ["countries", '["CHN"]'],
                ["-countries", '["USA"]'],
                ["component", '["1"]'],
                ["-component", '["2"]'],
                ["min_date", "2023-01-01"],
                ["max_date", "2023-06-30"],
                ["max_depth", "2"],
                ["limit", "4"],
            ]),
        );
    });
});

const RISK_CHANGES: Sayari.GetProjectRiskChangesRequest = {
    limit: 10,
    next: "n1",
    prev: "p1",
    sortDate: "desc",
    filterFrom: "2024-01-01",
    filterTo: "2024-02-01",
    filterRiskFactor: ["sanctioned"],
    filterRiskCategory: ["sanctions"],
};

describe("projects", () => {
    test.each([
        [
            "getProjectRiskChanges",
            () => client.projectEntity.getProjectRiskChanges("p", RISK_CHANGES),
            "/v1/projects/p/entities/changes/risk",
        ],
        [
            "getProjectEntityRiskChanges",
            () => client.projectEntity.getProjectEntityRiskChanges("p", "e", RISK_CHANGES),
            "/v1/projects/p/entities/e/changes/risk",
        ],
    ])("%s serialises paging, sort and filters", async (_m, call, path) => {
        const req = await captureRequest(call);
        expect(req.path).toBe(path);
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "10"],
                ["next", "n1"],
                ["prev", "p1"],
                ["sort.date", "desc"],
                ["filter.from", "2024-01-01"],
                ["filter.to", "2024-02-01"],
                ["filter.risk_factor", '["sanctioned"]'],
                ["filter.risk_category", '["sanctions"]'],
            ]),
        );
    });

    test("getProjects serialises paging and filters", async () => {
        const req = await captureRequest(() =>
            client.project.getProjects({
                next: "n",
                prev: "p",
                limit: 5,
                archived: false,
                type: "supply_chain",
            }),
        );
        expect(req.path).toBe("/v1/projects");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["next", "n"],
                ["prev", "p"],
                ["limit", "5"],
                ["archived", "false"],
                ["type", "supply_chain"],
            ]),
        );
    });

    test("getProjectEntities serialises the filter object", async () => {
        const req = await captureRequest(() =>
            client.projectEntity.getProjectEntities("p", {
                limit: 2,
                next: "n",
                prev: "pv",
                filter: { country: ["RUS"], riskFactor: ["sanctioned"] },
            }),
        );
        expect(req.path).toBe("/v1/projects/p/entities");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "2"],
                ["next", "n"],
                ["prev", "pv"],
                ["filter[country]", "RUS"],
                ["filter[risk_factor]", "sanctioned"],
            ]),
        );
    });

    test("notifications.projectNotifications serialises paging and sort", async () => {
        const req = await captureRequest(() =>
            client.notifications.projectNotifications("p", { limit: 1, offset: 2, sort: "-date" }),
        );
        expect(req.path).toBe("/v1/notifications/projects/p");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "1"],
                ["offset", "2"],
                ["sort", "-date"],
            ]),
        );
    });

    test("notifications.resourceNotifications serialises paging", async () => {
        const req = await captureRequest(() =>
            client.notifications.resourceNotifications("res 1", { limit: 7, offset: 14 }),
        );
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["limit", "7"],
                ["offset", "14"],
            ]),
        );
    });
});

describe("ontology", () => {
    test.each([
        [
            "getAttributes",
            "/v1/ontology/attributes",
            () => client.ontology.getAttributes({ id: ["name", "address"] }),
            "id",
            '["name","address"]',
        ],
        [
            "getCountries",
            "/v1/ontology/countries",
            () => client.ontology.getCountries({ id: ["USA"] }),
            "id",
            '["USA"]',
        ],
        [
            "getCurrencies",
            "/v1/ontology/currencies",
            () => client.ontology.getCurrencies({ id: ["USD"] }),
            "id",
            '["USD"]',
        ],
        [
            "getEntityTypes",
            "/v1/ontology/entity_types",
            () => client.ontology.getEntityTypes({ id: ["company"] }),
            "id",
            '["company"]',
        ],
        ["getEnums", "/v1/ontology/enums", () => client.ontology.getEnums({ id: ["x"] }), "id", '["x"]'],
        ["getHsCodes", "/v1/hs_codes", () => client.ontology.getHsCodes({ code: ["8536"] }), "code", '["8536"]'],
        [
            "getIdentifiers",
            "/v1/ontology/identifiers",
            () => client.ontology.getIdentifiers({ id: ["acer_code"] }),
            "id",
            '["acer_code"]',
        ],
        ["getLanguages", "/v1/ontology/languages", () => client.ontology.getLanguages({ id: ["en"] }), "id", '["en"]'],
        ["getRegions", "/v1/ontology/regions", () => client.ontology.getRegions({ id: ["eu"] }), "id", '["eu"]'],
        [
            "getRelationships",
            "/v1/ontology/relationships",
            () => client.ontology.getRelationships({ id: ["director_of"] }),
            "id",
            '["director_of"]',
        ],
        [
            "getSourceTypes",
            "/v1/ontology/source_types",
            () => client.ontology.getSourceTypes({ id: ["registry"] }),
            "id",
            '["registry"]',
        ],
    ] as const)("%s JSON-encodes its id filter", async (_m, path, call, key, value) => {
        const req = await captureRequest(call as () => Promise<unknown>);
        expect(req.path).toBe(path);
        expect(sortedQueryPairs(req)).toEqual([[key, value]]);
    });

    test("getRiskFactors serialises every filter", async () => {
        const req = await captureRequest(() =>
            client.ontology.getRiskFactors({
                id: ["acea_default_list"],
                riskCategory: ["adverse_media"],
                level: ["critical"],
                riskType: ["entity"],
                enabled: true,
                visible: false,
            }),
        );
        expect(req.path).toBe("/v1/ontology/risk_factors");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["id", '["acea_default_list"]'],
                ["risk_category", '["adverse_media"]'],
                ["level", '["critical"]'],
                ["risk_type", '["entity"]'],
                ["enabled", "true"],
                ["visible", "false"],
            ]),
        );
    });

    test("getSources serialises every filter", async () => {
        const req = await captureRequest(() =>
            client.ontology.getSources({ id: ["s1"], country: ["USA"], sourceType: ["registry"] }),
        );
        expect(req.path).toBe("/v1/ontology/sources");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["id", '["s1"]'],
                ["country", '["USA"]'],
                ["source_type", '["registry"]'],
            ]),
        );
    });
});

describe("misc GET endpoints", () => {
    test("info.getHistory repeats events and serialises paging", async () => {
        const req = await captureRequest(() =>
            client.info.getHistory({
                events: ["/v1/entity", "/v1/search"],
                from: "2024-01-01",
                to: "2024-02-01",
                size: 50,
                token: "t",
            }),
        );
        expect(req.path).toBe("/v1/history");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["events", "/v1/entity"],
                ["events", "/v1/search"],
                ["from", "2024-01-01"],
                ["to", "2024-02-01"],
                ["size", "50"],
                ["token", "t"],
            ]),
        );
    });

    test("info.getHistory accepts a single event", async () => {
        const req = await captureRequest(() => client.info.getHistory({ events: "/v1/entity" }));
        expect(req.query.getAll("events")).toEqual(["/v1/entity"]);
    });

    test("record.getRecord keeps a pre-encoded id and serialises reference paging", async () => {
        const req = await captureRequest(() =>
            client.record.getRecord("a/b", { referencesLimit: 3, referencesOffset: 6 }),
        );
        expect(req.path).toBe("/v1/record/a%2Fb");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["references.limit", "3"],
                ["references.offset", "6"],
            ]),
        );
    });

    test("screen.screen serialises type and release name", async () => {
        const req = await captureRequest(() =>
            client.screen.screen("p", "e", { type: "sanctions", releaseName: "2024-01" }),
        );
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["type", "sanctions"],
                ["release_name", "2024-01"],
            ]),
        );
    });

    test("screenByName.screenByName serialises name, type and release name", async () => {
        const req = await captureRequest(() =>
            client.screenByName.screenByName({ name: "Acme", type: "pep", releaseName: "r1" }),
        );
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["name", "Acme"],
                ["type", "pep"],
                ["release_name", "r1"],
            ]),
        );
    });

    test("negativeNews.negativeNews serialises name, topic and until", async () => {
        const req = await captureRequest(() =>
            client.negativeNews.negativeNews({ name: "Acme", topic: "cybersecurity", until: "2024-01-01" }),
        );
        expect(req.path).toBe("/v1/negative_news");
        expect(sortedQueryPairs(req)).toEqual(
            sorted([
                ["name", "Acme"],
                ["topic", "cybersecurity"],
                ["until", "2024-01-01"],
            ]),
        );
    });

    test("projectEntity.createProjectEntity sends enable_llm_clean and the body", async () => {
        const req = await captureRequest(() =>
            client.projectEntity.createProjectEntity("p", {
                enableLlmClean: true,
                body: { profile: "corporate", attributes: { name: ["VTB Bank"], country: ["RUS"] } },
            }),
        );
        expect(req.method).toBe("POST");
        expect(sortedQueryPairs(req)).toEqual([["enable_llm_clean", "true"]]);
        expect(req.json).toEqual({ profile: "corporate", attributes: { name: ["VTB Bank"], country: ["RUS"] } });
    });
});
