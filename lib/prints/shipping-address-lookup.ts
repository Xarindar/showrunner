import { z } from "zod";
import { lookupLocationMatches } from "@/lib/locations";
import { printShippingRegion, printShippingRegions } from "./shipping-address";

type Search = { query: string; country: string; city?: string | null; state?: string | null; zip?: string | null };

const censusResponse = z.object({
  result: z.object({
    addressMatches: z.array(z.object({
      matchedAddress: z.string(),
      addressComponents: z.object({ city: z.string(), state: z.string(), zip: z.string() }),
    })),
  }),
});

const houseNumber = /^(\d+[a-z]?)\s/i;
const postalCode = /\b\d{5}(?:-\d{4})?$/;
const streetWords: Record<string, string> = {
  north: "n", south: "s", east: "e", west: "w",
  northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw",
  avenue: "ave", boulevard: "blvd", circle: "cir", court: "ct", drive: "dr",
  highway: "hwy", lane: "ln", place: "pl", road: "rd", street: "st", terrace: "ter",
};

function normalized(value: string) {
  return value.toLowerCase().replaceAll(".", "").replace(/[^a-z0-9-]+/g, " ").trim()
    .split(" ").map(word => streetWords[word] ?? word).join(" ");
}

async function censusMatch(query: string, number: string) {
  const url = new URL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress");
  url.search = new URLSearchParams({ address: query, benchmark: "Public_AR_Current", format: "json" }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
  if (!response.ok) return [];
  const parsed = censusResponse.safeParse(await response.json());
  if (!parsed.success) return [];

  return parsed.data.result.addressMatches.flatMap(({ matchedAddress, addressComponents }) => {
    const address = matchedAddress.split(",")[0].trim();
    const { city, state, zip } = addressComponents;
    if (houseNumber.exec(address)?.[1].toLowerCase() !== number || !city || !state || !postalCode.test(zip)) return [];
    return [{ label: matchedAddress, address, city, state, zip }];
  }).slice(0, 5);
}

// Many US streets are mapped without individual house points. Resolve a few
// plausible streets, then require an actual Census range match for the number.
async function streetMatches(query: string, number: string, city?: string | null, state?: string | null) {
  const street = query.replace(houseNumber, "");
  if (street.length < 4) return [];
  const url = new URL("https://photon.komoot.io/api/");
  url.search = new URLSearchParams({ q: [street, city, state].filter(Boolean).join(" "), countrycode: "US", layer: "street", limit: "15", lang: "en" }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
  if (!response.ok) throw new Error("Street lookup unavailable");
  const candidates = z.object({ features: z.array(z.object({ properties: z.object({
    name: z.string().optional(), city: z.string().optional(), state: z.string().optional(), postcode: z.string().optional(),
  }) })).max(20) }).parse(await response.json());
  const streets = new Map<string, string>();
  for (const { properties: p } of candidates.features) {
    const region = printShippingRegion("US", p.state || "");
    if (!p.name || !p.city || !region || !normalized(p.name).startsWith(normalized(street)) ||
        (city && normalized(p.city) !== normalized(city)) || (state && region !== printShippingRegion("US", state))) continue;
    const address = number + " " + p.name;
    const full = [address, p.city, region, p.postcode].filter(Boolean).join(", ");
    streets.set(full, normalized(address));
    if (streets.size === 3) break;
  }
  const matches = await Promise.all([...streets].map(async ([full, address]) =>
    (await censusMatch(full, number).catch(() => [])).filter(match => normalized(match.address) === address)));
  return [...new Map(matches.flat().map(match => [match.label, match])).values()].slice(0, 5);
}

export async function shippingAddressSuggestions({ query, country, city, state, zip }: Search) {
  query = query.trim().replace(/\s+/g, " ");
  const number = houseNumber.exec(query)?.[1].toLowerCase();
  const locality = [city, state, zip].filter(Boolean).join(" ");
  const scope = [query, locality].filter(Boolean).join(", ");
  const lastWord = query.split(" ").at(-1)?.toUpperCase() ?? "";
  const inlineLocality = postalCode.test(query) || (query.split(" ").length >= 5 && printShippingRegions.US.includes(lastWord));

  // Census resolves US street ranges. Use it only for queries with enough locality to avoid ambiguous matches.
  if (country === "US" && number && (inlineLocality || (city && state) || zip)) {
    const matches = (await censusMatch(inlineLocality ? query : scope, number).catch(() => []))
      .filter(match => normalized(query).startsWith(normalized(match.address)) &&
        (inlineLocality || (!city || normalized(match.city) === normalized(city))) &&
        (inlineLocality || (!state || match.state === printShippingRegion(country, state))) &&
        (inlineLocality || (!zip || match.zip.startsWith(zip))));
    if (matches.length) return matches;
  }

  const canSearchStreets = country === "US" && number && !inlineLocality && !zip && !(city && state);
  const results = await lookupLocationMatches(scope.length <= 200 ? scope : query, country, number).catch(error => {
    if (!canSearchStreets) throw error;
    return [];
  });
  const matches = results.flatMap(match => {
    const region = printShippingRegion(country, match.state);
    if (match.address.length > 100) return [];
    if (country === "US") {
      const label = [match.address, match.city, region, match.zip].join(" ");
      // Photon can return the right house number on an unrelated street.
      if (!normalized(label).startsWith(normalized(query)) ||
        (city && normalized(match.city) !== normalized(city)) ||
        (state && region !== printShippingRegion(country, state)) ||
        (zip && !match.zip.startsWith(zip))) return [];
    }
    return [{ ...match, state: region }];
  });
  if (matches.length || !canSearchStreets || !number) return matches;
  return streetMatches(query, number, city, state);
}
