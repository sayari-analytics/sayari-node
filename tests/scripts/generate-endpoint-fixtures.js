#!/usr/bin/env node
/**
 * Regenerates tests/fixtures/endpoints.ts from the Fern-generated resource
 * clients: HTTP verb, path template, documented typed errors per status, and
 * a valid invocation taken from each method's first @example.
 *
 * Usage (from the repo root):
 *   node tests/scripts/generate-endpoint-fixtures.js . tests/fixtures/endpoints.ts
 *   npx prettier --write tests/fixtures/endpoints.ts
 *
 * Fails loudly when a method cannot be catalogued, so new endpoints are never
 * silently left out of the sweep in tests/sdk-endpoints.test.ts.
 */
const fs = require("fs"),
    path = require("path");
if (process.argv.length < 4) {
    console.error("usage: generate-endpoint-fixtures.js <repo-root> <output.ts>");
    process.exit(2);
}
const root = process.argv[2];
const resDir = path.join(root, "src/api/resources");
const out = [];
for (const res of fs.readdirSync(resDir).sort()) {
    const f = path.join(resDir, res, "client/Client.ts");
    if (!fs.existsSync(f)) continue;
    const src = fs.readFileSync(f, "utf8");
    const re = /public async (\w+)\(/g;
    const starts = [];
    let m;
    while ((m = re.exec(src))) starts.push({ name: m[1], idx: m.index });
    starts.forEach((s, i) => {
        const end = i + 1 < starts.length ? starts[i + 1].idx : src.indexOf("protected async _getAuthorizationHeader");
        const body = src.slice(s.idx, end);
        const docStart = src.lastIndexOf("/**", s.idx);
        const doc = src.slice(docStart, s.idx);
        const http = /method: "(\w+)"/.exec(body)[1];
        const pm = /environments\.SayariEnvironment\.Production,\s*([`"][^\n]*[`"]),?\s*\n/.exec(body);
        let tpl = pm[1];
        const pathParams = [];
        tpl = tpl
            .slice(1, -1)
            .replace(/\$\{encodeURIComponent\((?:serializers\.\w+\.jsonOrThrow\()?(\w+)\)?\)\}/g, (_, p) => {
                pathParams.push(p);
                return `{${p.replace(/_$/, "")}}`;
            });
        if (tpl.includes("${")) throw new Error("unhandled path expression " + tpl);
    const timeoutMatch = /SayariTimeoutError\(\s*"Timeout exceeded when calling ([^"]+)\.",?\s*\)/.exec(body);
    if (!timeoutMatch) throw new Error(`no timeout message found for ${res}.${s.name}`);
    const apiRoute = timeoutMatch[1];
    const returnsBody = /if \(_response\.ok\) \{\s*return serializers\./.test(body);
        const statuses = [];
        const cre = /case (\d+):\s*throw new Sayari\.(\w+)\(/g;
        let c;
        while ((c = cre.exec(body))) statuses.push([Number(c[1]), c[2]]);
        const ex = /@example\n((?:[ \t]*\*[ \t]{5}.*\n)+)/.exec(doc);
        let call = null;
        if (ex) {
            const lines = [];
            for (const l of ex[1].split("\n")) {
                if (!/^\s*\*\s{5}/.test(l)) break;
                lines.push(l.replace(/^\s*\*\s{5}/, ""));
            }
            call = lines.join("\n").trim().replace(/;$/, "");
        }
        const hasBody = /\n {12}body: /.test(body);
        const sig = body.slice(body.indexOf("(") + 1, body.indexOf("): Promise"));
        const paramCount = splitTop(sig).filter((x) => x.trim()).length;
        out.push({ res, name: s.name, http, tpl, pathParams, statuses, call, hasBody, paramCount, returnsBody, apiRoute });
    });
}
let ts = `/**
 * Endpoint catalogue for the mocked SDK test suite.
 *
 * One entry per public method on every Fern-generated resource client. Each
 * entry records the HTTP contract (verb + path template), the status codes the
 * API definition documents as typed errors (status -> Sayari error class name),
 * and a valid invocation taken from the method's documented @example.
 *
 * Regenerate when the Fern definition changes so the sweep keeps covering every
 * endpoint; tests/sdk-endpoints.test.ts asserts that this list is exhaustive.
 */
import { SayariClient } from "../../src";

export interface EndpointCase {
    resource: string;
    method: string;
    httpMethod: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    /** Path template; \`{param}\` segments are URL-encoded path parameters. */
    path: string;
    sendsBody: boolean;
    /** False for endpoints that resolve to void and ignore the response body. */
    returnsBody: boolean;
    /** Route as named by the API definition, e.g. "GET /v1/entity/{id}". */
    apiRoute: string;
    errors: Record<number, string>;
    invoke: (client: SayariClient, requestOptions: { maxRetries?: number; timeoutInSeconds?: number }) => Promise<unknown>;
}

export const ENDPOINTS: EndpointCase[] = [\n`;
const missing = [];
for (const e of out) {
    if (!e.call) {
        missing.push(`${e.res}.${e.name}`);
        continue;
    }
    // append requestOptions as the trailing argument
    let call = e.call.replace(/^await /, "");
    const prefix = `client.${e.res}.${e.name}(`;
    if (!call.startsWith(prefix)) {
        missing.push(`${e.res}.${e.name} (prefix ${call.slice(0, 60)})`);
        continue;
    }
    const argsSrc = call.slice(prefix.length, -1).trim();
    const args = argsSrc ? splitTop(argsSrc).map((a) => a.trim()) : [];
    while (args.length < e.paramCount - 1) args.push("undefined");
    if (args.length !== e.paramCount - 1) {
        missing.push(e.res + "." + e.name + ": example arity does not match signature");
        continue;
    }
    args.push("opts");
    ts += `    {
        resource: ${JSON.stringify(e.res)},
        method: ${JSON.stringify(e.name)},
        httpMethod: ${JSON.stringify(e.http)},
        path: ${JSON.stringify(e.tpl.startsWith("/") ? e.tpl : "/" + e.tpl)},
        sendsBody: ${e.hasBody},
        returnsBody: ${e.returnsBody},
        apiRoute: ${JSON.stringify(e.apiRoute)},
        errors: { ${e.statuses.map(([s, n]) => `${s}: ${JSON.stringify(n)}`).join(", ")} },
        invoke: (client, opts) => ${prefix}${args.join(", ")}),
    },\n`;
}
ts += `];\n`;
if (missing.length > 0) {
    console.error("Could not catalogue:\n  " + missing.join("\n  "));
    process.exit(1);
}
fs.writeFileSync(process.argv[3], ts);
console.error(`Wrote ${out.length} endpoints to ${process.argv[3]}`);

function splitTop(str) {
    const parts = [];
    let depth = 0,
        cur = "",
        q = null;
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (q) {
            cur += ch;
            if (ch === q && str[i - 1] !== "\\") q = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            q = ch;
            cur += ch;
            continue;
        }
        if ("([{<".includes(ch)) depth++;
        if (")]}>".includes(ch)) depth--;
        if (ch === "," && depth === 0) {
            parts.push(cur);
            cur = "";
            continue;
        }
        cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    return parts;
}
