import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { readBoundedText, RequestBodyTooLarge } from "../lib/api/bounded-body";
import { locationMapHref, locationMatches, locationSuggestions, lookupLocationMatches } from "../lib/locations";
import { containsLikelyCardNumber } from "../lib/payments/card-input";
import { shippingAddressSuggestions } from "../lib/prints/shipping-address-lookup";
import { printShippingRegion } from "../lib/prints/shipping-address";

test("shipping fields flag likely card numbers and preserve formatted phone numbers and addresses", () => {
  assert.equal(containsLikelyCardNumber("4111 1111 1111 1111"), true);
  assert.equal(containsLikelyCardNumber("Apt 4111-1111-1111-1111"), true);
  assert.equal(containsLikelyCardNumber("４１１１１１１１１１１１１１１１ 63900"), true);
  assert.equal(containsLikelyCardNumber("4111 1111 1111 1112"), false);
  assert.equal(containsLikelyCardNumber("12345 W Route 66, Example City, MO 63900-0106"), false);
  assert.equal(containsLikelyCardNumber("SW1A 1AA"), false);
  assert.equal(containsLikelyCardNumber("+1 (651) 555-0106", "phone"), false);
  assert.equal(containsLikelyCardNumber("+442079460958", "phone"), false);
  assert.equal(containsLikelyCardNumber("371449635398431", "phone"), true);
});

test("address suggestion boundary discards likely card numbers without looking them up", async () => {
  const require = createRequire(import.meta.url);
  const exports = {} as typeof import("../app/api/prints/address-suggestions/route");
  const source = ts.transpileModule(readFileSync("app/api/prints/address-suggestions/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let searches = 0;
  const mocks: Record<string, unknown> = {
    "@/lib/api/bounded-body": { readBoundedText, RequestBodyTooLarge },
    "@/lib/public-rate-limit": { publicRateLimitMessage: async () => "" },
    "@/lib/payments/card-input": { containsLikelyCardNumber },
    "@/lib/prints/shipping-address-lookup": { shippingAddressSuggestions: async () => { searches++; return []; } },
  };
  runInNewContext(source, { exports, Response, require: (id: string) => mocks[id] ?? require(id) });
  const request = (fields: Record<string, string>) => new Request("https://shop.example.test/api/prints/address-suggestions", {
    method: "POST", body: JSON.stringify({ country: "US", query: "42 West Pine", ...fields }),
  });
  for (const field of ["query", "city", "state", "zip"]) {
    const response = await exports.POST(request({ [field]: "4111 1111 1111 1111" }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { suggestions: [] });
  }
  assert.equal(searches, 0);
  assert.equal((await exports.POST(request({ zip: "63900-0106" }))).status, 200);
  assert.equal(searches, 1);
});

test("the shared Photon lookup never sends likely card numbers to the provider", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json({ features: [] }));
  assert.deepEqual(await lookupLocationMatches("4111 1111 1111 1111"), []);
  assert.equal(request.mock.callCount(), 0);
  await lookupLocationMatches("42 W Pine St");
  assert.equal(request.mock.callCount(), 1);
});

test("location suggestions build addresses, deduplicate and reject invalid provider data", () => {
  const feature = { properties: { name: "Studio", housenumber: "12", street: "Main St", city: "Chicago", state: "Illinois", country: "United States" } };
  assert.deepEqual(locationSuggestions({ features: [feature, feature] }), ["Studio, 12 Main St, Chicago, Illinois, United States"]);
  assert.deepEqual(locationSuggestions({ features: [{ properties: { name: 12 } }] }), []);
  assert.deepEqual(locationSuggestions({ features: [{ properties: {} }] }), []);
  assert.deepEqual(locationSuggestions(null), []);
});

test("map links safely encode the saved location", () => {
  const url = new URL(locationMapHref("Studio & garden #2, Chicago"));
  assert.equal(url.origin, "https://www.google.com");
  assert.equal(url.searchParams.get("api"), "1");
  assert.equal(url.searchParams.get("query"), "Studio & garden #2, Chicago");
});

test("shipping lookups suggest street addresses and fill the region accepted by checkout", () => {
  const street = { name: "Studio", housenumber: "12", street: "Main St", city: "Chicago", state: "Illinois", postcode: "60601" };
  const features = [street, { ...street, name: "Second listing" }, { name: "Illinois", state: "Illinois" }]
    .map(properties => ({ properties }));
  assert.deepEqual(locationMatches({ features }, true), [
    { label: "12 Main St, Chicago, Illinois, 60601", address: "12 Main St", city: "Chicago", state: "Illinois", zip: "60601" },
  ]);
  assert.deepEqual(locationMatches({ features }, true, "13"), []);
  assert.equal(locationMatches({ features }, true, "12")[0]?.zip, "60601");
  assert.equal(printShippingRegion("US", "Illinois"), "IL");
  assert.equal(printShippingRegion("US", "MO"), "MO");
  assert.equal(printShippingRegion("CA", "Québec"), "QC");
  assert.equal(printShippingRegion("CA", "unknown"), "");
  assert.equal(printShippingRegion("DE", "Berlin"), "Berlin");
});

test("US shipping lookup accepts a full address and drops unrelated streets with the same number", async t => {
  const calls: URL[] = [];
  let censusAvailable = true;
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    calls.push(input);
    if (input.hostname === "geocoding.geo.census.gov") {
      return Response.json({ result: { addressMatches: censusAvailable ? [{
        matchedAddress: "123 W EXAMPLE ST, EXAMPLE CITY, MO, 63900",
        addressComponents: { city: "EXAMPLE CITY", state: "MO", zip: "63900" },
      }] : [] } });
    }
    return Response.json({ features: [{ properties: {
      street: "South Unrelated Road", housenumber: "123", city: "Different City", state: "Missouri", postcode: "63800",
    } }] });
  });

  const input = { country: "US", query: "123 W  Example st Example City MO", state: null };
  const matches = await shippingAddressSuggestions(input);
  assert.equal(matches[0]?.address, "123 W EXAMPLE ST");
  assert.equal(matches[0]?.zip, "63900");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get("address"), "123 W Example st Example City MO");
  censusAvailable = false;
  assert.deepEqual(await shippingAddressSuggestions(input), []);
});

test("street-only input uses mapped streets but never invents house numbers", async t => {
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    if (url.hostname === "geocoding.geo.census.gov") {
      const found = url.searchParams.get("address")?.includes("Example City");
      return Response.json({ result: { addressMatches: found ? [{ matchedAddress: "42 W PINE ST, EXAMPLE CITY, MO, 63900",
        addressComponents: { city: "EXAMPLE CITY", state: "MO", zip: "63900" } }] : [] } });
    }
    const streets = ["Other City", "Example City"].map(city => ({ properties: { name: "West Pine Street", city, state: "Missouri" } }));
    return Response.json({ features: url.searchParams.get("layer") === "street" ? streets : [] });
  });
  const search = (query: string) => shippingAddressSuggestions({ query, country: "US" });
  assert.deepEqual((await search("42 W Pine St")).map(row => row.city), ["EXAMPLE CITY"]);
  assert.deepEqual(await search("44 W Pine St"), []);
  assert.deepEqual(await search("42 W Oak St"), []);
});
