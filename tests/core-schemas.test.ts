/**
 * Behaviour of the serialisation layer every request and response goes
 * through: wire <-> SDK conversion, validation error paths, and the lenient
 * options (unrecognised keys/enums/union members, skipValidation) that the
 * resource clients rely on when parsing API responses.
 */
import { serialization as s } from "../src/core";
import { JsonError } from "../src/core/schemas/builders/schema-utils/JsonError";
import { ParseError } from "../src/core/schemas/builders/schema-utils/ParseError";
import * as serializers from "../src/serialization";

const Address = s.object({
    street: s.string(),
    postalCode: s.property("postal_code", s.string().optional()),
});

describe("object", () => {
    test("renames properties in both directions and omits absent optionals", () => {
        expect(Address.parseOrThrow({ street: "1 Main", postal_code: "12345" })).toEqual({
            street: "1 Main",
            postalCode: "12345",
        });
        expect(Address.jsonOrThrow({ street: "1 Main", postalCode: "12345" })).toEqual({
            street: "1 Main",
            postal_code: "12345",
        });
        expect(Address.parseOrThrow({ street: "1 Main" })).toEqual({ street: "1 Main" });
    });

    test("reports missing keys and wrong types with breadcrumbs", () => {
        const result = Address.parse({ postal_code: 5 }, { breadcrumbsPrefix: ["response"] });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors).toEqual(
                expect.arrayContaining([
                    { path: ["response"], message: 'Missing required key "street"' },
                    { path: ["response", "postal_code"], message: "Expected string. Received 5." },
                ]),
            );
        }
    });

    test("rejects non-objects", () => {
        expect(() => Address.parseOrThrow(["x"])).toThrow(
            new ParseError([{ path: [], message: "Expected object. Received list." }]),
        );
        expect(() => Address.parseOrThrow(null)).toThrow("Expected object. Received null.");
    });

    test.each([
        ["fail", undefined, false],
        ["strip", { street: "a" }, true],
        ["passthrough", { street: "a", extra: 1 }, true],
    ] as const)("unrecognizedObjectKeys=%s", (mode, expected, ok) => {
        const result = Address.parse({ street: "a", extra: 1 }, { unrecognizedObjectKeys: mode });
        expect(result.ok).toBe(ok);
        if (result.ok) {
            expect(result.value).toEqual(expected);
        } else {
            expect(result.errors).toEqual([{ path: ["extra"], message: 'Unexpected key "extra"' }]);
        }
    });

    test("extend() merges schemas and keeps validation of both", () => {
        const Named = s.object({ name: s.string() });
        const NamedAddress = Address.extend(Named);
        expect(NamedAddress.parseOrThrow({ street: "s", name: "n", postal_code: "p" })).toEqual({
            street: "s",
            name: "n",
            postalCode: "p",
        });
        expect(() => NamedAddress.parseOrThrow({ street: "s" })).toThrow('Missing required key "name"');
        expect(NamedAddress.jsonOrThrow({ street: "s", name: "n" })).toEqual({ street: "s", name: "n" });
    });

    test("passthrough() keeps unknown keys regardless of options", () => {
        const Loose = s.object({ a: s.number() }).passthrough();
        expect(Loose.parseOrThrow({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
        expect(Loose.jsonOrThrow({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    });

    test("objectWithoutOptionalProperties parses like object", () => {
        const Strict = s.objectWithoutOptionalProperties({ a: s.string(), b: s.number().optional() });
        expect(Strict.parseOrThrow({ a: "x" })).toEqual({ a: "x" });
        expect(Strict.getType()).toBe("object");
    });

    test("withParsedProperties adds derived properties to parsed values only", () => {
        const WithFull = Address.withParsedProperties({ full: (v) => `${v.street} ${v.postalCode ?? ""}`.trim() });
        expect(WithFull.parseOrThrow({ street: "1 Main", postal_code: "9" })).toEqual({
            street: "1 Main",
            postalCode: "9",
            full: "1 Main 9",
        });
        expect(WithFull.jsonOrThrow({ street: "1 Main" })).toEqual({ street: "1 Main" });
    });

    test("optional properties set to undefined are sent as null unless omitUndefined is set", () => {
        expect(Address.jsonOrThrow({ street: "a", postalCode: undefined })).toEqual({ street: "a", postal_code: null });
        expect(Address.jsonOrThrow({ street: "a", postalCode: undefined }, { omitUndefined: true })).toEqual({
            street: "a",
        });
    });
});

describe("primitives", () => {
    test.each([
        ["string", s.string(), "x", 1, "Expected string. Received 1."],
        ["number", s.number(), 1.5, "1", 'Expected number. Received "1".'],
        ["boolean", s.boolean(), false, 0, "Expected boolean. Received 0."],
    ] as const)("%s accepts its type and rejects others", (_name, schema, good, bad, message) => {
        expect((schema as s.Schema).parseOrThrow(good)).toBe(good);
        expect((schema as s.Schema).jsonOrThrow(good)).toBe(good);
        expect(() => (schema as s.Schema).parseOrThrow(bad)).toThrow(message);
        expect(() => (schema as s.Schema).jsonOrThrow(bad)).toThrow(JsonError);
    });

    test("any and unknown accept everything", () => {
        expect(s.any().parseOrThrow({ a: 1 })).toEqual({ a: 1 });
        expect(s.unknown().jsonOrThrow([1])).toEqual([1]);
    });

    test("string and boolean literals only accept their value", () => {
        const lit = s.stringLiteral("fixed");
        expect(lit.parseOrThrow("fixed")).toBe("fixed");
        expect(() => lit.parseOrThrow("other")).toThrow('Expected "fixed". Received "other".');
        const yes = s.booleanLiteral(true);
        expect(yes.parseOrThrow(true)).toBe(true);
        expect(() => yes.jsonOrThrow(false)).toThrow("Expected true. Received false.");
    });

    test("date converts ISO strings to Date and back", () => {
        const d = s.date();
        const parsed = d.parseOrThrow("2024-02-03T04:05:06.000Z");
        expect(parsed).toBeInstanceOf(Date);
        expect(parsed.toISOString()).toBe("2024-02-03T04:05:06.000Z");
        expect(d.jsonOrThrow(new Date("2024-02-03T04:05:06.000Z"))).toBe("2024-02-03T04:05:06.000Z");
        expect(() => d.parseOrThrow("not a date")).toThrow('Expected ISO 8601 date string. Received "not a date".');
        expect(() => d.jsonOrThrow("2024-02-03")).toThrow('Expected Date object. Received "2024-02-03".');
    });

    test("bigint converts numbers to bigint and serialises bigint", () => {
        const b = s.bigint();
        expect(b.parseOrThrow(5)).toBe(BigInt(5));
        expect(b.parseOrThrow(BigInt("9007199254740993"))).toBe(BigInt("9007199254740993"));
        expect(() => b.parseOrThrow("5")).toThrow('Expected bigint | number. Received "5".');
        expect(b.jsonOrThrow(BigInt(5))).toBe(BigInt(5));
        expect(() => b.jsonOrThrow(5)).toThrow("Expected bigint. Received 5.");
    });
});

describe("enum", () => {
    const Color = s.enum_(["red", "green"]);

    test("accepts members and rejects others unless allowed", () => {
        expect(Color.parseOrThrow("red")).toBe("red");
        expect(() => Color.parseOrThrow("blue")).toThrow('Expected enum. Received "blue".');
        expect(Color.parseOrThrow("blue", { allowUnrecognizedEnumValues: true })).toBe("blue");
        expect(() => Color.parseOrThrow(3)).toThrow("Expected string. Received 3.");
    });

    test("generated SDK enums validate outgoing values", () => {
        expect(serializers.Country.jsonOrThrow("USA")).toBe("USA");
        expect(() => serializers.Country.jsonOrThrow("NOPE")).toThrow(JsonError);
    });
});

describe("collections", () => {
    test("list validates each item with an indexed path", () => {
        const nums = s.list(s.number());
        expect(nums.parseOrThrow([1, 2])).toEqual([1, 2]);
        const result = nums.parse([1, "two", 3, "four"], { breadcrumbsPrefix: ["data"] });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors.map((e) => e.path)).toEqual([
                ["data", "[1]"],
                ["data", "[3]"],
            ]);
        }
    });

    test("set converts arrays to Sets and back", () => {
        const tags = s.set(s.string());
        const parsed = tags.parseOrThrow(["a", "b", "a"]);
        expect(parsed).toEqual(new Set(["a", "b"]));
        expect(tags.jsonOrThrow(new Set(["x"]))).toEqual(["x"]);
        expect(() => tags.parseOrThrow("a")).toThrow("Expected list. Received");
        expect(() => tags.jsonOrThrow(["x"])).toThrow("Expected Set. Received list.");
    });

    test("record validates keys and values", () => {
        const scores = s.record(s.string(), s.number());
        expect(scores.parseOrThrow({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
        expect(() => scores.parseOrThrow({ a: "x" })).toThrow("a: Expected number. Received");
        expect(() => scores.parseOrThrow([1])).toThrow("Expected object. Received list.");
        expect(scores.jsonOrThrow({ z: 0 })).toEqual({ z: 0 });
    });

    test("record with enum keys rejects unknown keys", () => {
        const byColor = s.record(s.enum_(["red"]), s.number());
        expect(byColor.parseOrThrow({ red: 1 })).toEqual({ red: 1 });
        expect(() => byColor.parseOrThrow({ blue: 1 })).toThrow("blue (key): Expected enum.");
    });

    test("record with number keys converts numeric strings", () => {
        const byId = s.record(s.number(), s.string());
        expect(byId.parseOrThrow({ "1": "one" })).toEqual({ 1: "one" });
        expect(() => byId.parseOrThrow({ x: "?" })).toThrow("x (key)");
    });
});

describe("unions", () => {
    const Shape = s.union("type", {
        circle: s.object({ radius: s.number() }),
        square: s.object({ sideLength: s.property("side_length", s.number()) }),
    });

    test("discriminated union dispatches on the discriminant", () => {
        expect(Shape.parseOrThrow({ type: "square", side_length: 2 })).toEqual({ type: "square", sideLength: 2 });
        expect(Shape.jsonOrThrow({ type: "circle", radius: 1 })).toEqual({ type: "circle", radius: 1 });
    });

    test("rejects a missing or unknown discriminant", () => {
        expect(() => Shape.parseOrThrow({ radius: 1 })).toThrow('Missing discriminant ("type")');
        expect(() => Shape.parseOrThrow({ type: "triangle" })).toThrow("type: Expected enum.");
        expect(() => Shape.parseOrThrow("circle")).toThrow("Expected object. Received");
    });

    test("allowUnrecognizedUnionMembers passes unknown members through", () => {
        expect(Shape.parseOrThrow({ type: "triangle", sides: 3 }, { allowUnrecognizedUnionMembers: true })).toEqual({
            type: "triangle",
            sides: 3,
        });
    });

    test("discriminant() renames the discriminant key", () => {
        const Pet = s.union(s.discriminant("petType", "pet_type"), { dog: s.object({}) });
        expect(Pet.parseOrThrow({ pet_type: "dog" })).toEqual({ petType: "dog" });
        expect(Pet.jsonOrThrow({ petType: "dog" })).toEqual({ pet_type: "dog" });
    });

    test("undiscriminated union returns the first matching member", () => {
        const IdOrName = s.undiscriminatedUnion([s.number(), s.object({ name: s.string() })]);
        expect(IdOrName.parseOrThrow(5)).toBe(5);
        expect(IdOrName.parseOrThrow({ name: "n" })).toEqual({ name: "n" });
        expect(() => IdOrName.parseOrThrow(true)).toThrow(ParseError);
        expect(IdOrName.jsonOrThrow({ name: "n" })).toEqual({ name: "n" });
    });
});

describe("schema utils", () => {
    test("optional, nullable and optionalNullable", () => {
        expect(s.string().optional().parseOrThrow(undefined)).toBeUndefined();
        expect(s.string().optional().parseOrThrow(null)).toBeUndefined();
        expect(s.string().optional().jsonOrThrow(undefined)).toBeNull();
        expect(s.string().optional().jsonOrThrow(undefined, { omitUndefined: true })).toBeUndefined();
        expect(s.string().nullable().parseOrThrow(null)).toBeNull();
        expect(() => s.string().nullable().parseOrThrow(5)).toThrow("Expected string. Received 5.");
        expect(s.string().nullable().jsonOrThrow(null)).toBeNull();
        expect(s.string().optionalNullable().parseOrThrow(null)).toBeNull();
        expect(s.string().optionalNullable().parseOrThrow(undefined)).toBeUndefined();
        expect(s.string().optionalNullable().jsonOrThrow("x")).toBe("x");
        expect(s.string().optional().getType()).toBe("optional");
        expect(s.string().nullable().getType()).toBe("nullable");
    });

    test("transform maps parsed values and reverses on json", () => {
        const upper = s
            .string()
            .transform({ transform: (v) => v.toUpperCase(), untransform: (v: string) => v.toLowerCase() });
        expect(upper.parseOrThrow("abc")).toBe("ABC");
        expect(upper.jsonOrThrow("ABC")).toBe("abc");
        expect(() => upper.parseOrThrow(1)).toThrow(ParseError);
    });

    test("skipValidation passes invalid data through untouched and warns", () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(Address.parseOrThrow({ street: 5 }, { skipValidation: true })).toEqual({ street: 5 });
        expect(s.list(s.number()).parseOrThrow(["x"], { skipValidation: true })).toEqual(["x"]);
        expect(() => s.list(s.number()).parseOrThrow(["x"])).toThrow(ParseError);
        expect(warn).toHaveBeenCalledWith("Failed to validate.\n  - street: Expected string. Received 5.");
        warn.mockRestore();
    });

    test("lazy and lazyObject resolve schemas on first use (recursive types)", () => {
        interface RawNode {
            value: number;
            children?: RawNode[] | null;
        }
        interface ParsedNode {
            value: number;
            children?: ParsedNode[];
        }
        const NodeSchema: s.ObjectSchema<RawNode, ParsedNode> = s.lazyObject(() =>
            s.object({ value: s.number(), children: s.list(NodeSchema).optional() }),
        );
        expect(NodeSchema.parseOrThrow({ value: 1, children: [{ value: 2 }] })).toEqual({
            value: 1,
            children: [{ value: 2 }],
        });
        expect(() => NodeSchema.parseOrThrow({ value: 1, children: [{ value: "x" }] })).toThrow(
            "children -> [0] -> value",
        );
        const LazyNum = s.lazy(() => s.number());
        expect(LazyNum.parseOrThrow(3)).toBe(3);
        expect(LazyNum.jsonOrThrow(4)).toBe(4);
    });

    test("JsonError and ParseError format each validation error with its path", () => {
        const err = new JsonError([
            { path: ["a", "b"], message: "bad" },
            { path: [], message: "worse" },
        ]);
        expect(err.message).toBe("a -> b: bad; worse");
        expect(err).toBeInstanceOf(Error);
        expect(new ParseError([{ path: ["x"], message: "m" }]).message).toBe("x: m");
    });
});
