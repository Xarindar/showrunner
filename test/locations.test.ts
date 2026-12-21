import test from "node:test";
import assert from "node:assert/strict";
import { locationMapHref, locationMatches, locationSuggestions } from "../lib/locations";
import { printShippingRegion } from "../lib/prints/shipping-address";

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
