import { z } from "zod";

const line = z.string().trim().min(1).max(100);

const regionNames: Record<string, Record<string, string>> = {
  US: {
    AA: "Armed Forces Americas", AE: "Armed Forces Europe", AK: "Alaska", AL: "Alabama",
    AP: "Armed Forces Pacific", AR: "Arkansas", AS: "American Samoa", AZ: "Arizona",
    CA: "California", CO: "Colorado", CT: "Connecticut", DC: "District of Columbia",
    DE: "Delaware", FL: "Florida", GA: "Georgia", GU: "Guam", HI: "Hawaii",
    IA: "Iowa", ID: "Idaho", IL: "Illinois", IN: "Indiana", KS: "Kansas", KY: "Kentucky",
    LA: "Louisiana", MA: "Massachusetts", MD: "Maryland", ME: "Maine", MI: "Michigan",
    MN: "Minnesota", MO: "Missouri", MP: "Northern Mariana Islands", MS: "Mississippi",
    MT: "Montana", NC: "North Carolina", ND: "North Dakota", NE: "Nebraska",
    NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NV: "Nevada", NY: "New York",
    OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", PR: "Puerto Rico",
    RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
    TX: "Texas", UT: "Utah", VA: "Virginia", VI: "United States Virgin Islands",
    VT: "Vermont", WA: "Washington", WI: "Wisconsin", WV: "West Virginia", WY: "Wyoming",
  },
  CA: {
    AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
    NL: "Newfoundland and Labrador", NS: "Nova Scotia", NT: "Northwest Territories",
    NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec",
    SK: "Saskatchewan", YT: "Yukon",
  },
};

export const printShippingRegions: Record<string, string[]> = Object.fromEntries(
  Object.entries(regionNames).map(([country, regions]) => [country, Object.keys(regions)]),
);

export function printShippingRegion(country: string, state: string) {
  const regions = regionNames[country];
  if (!regions) return state;
  const name = state.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  if (name === "washington, d.c." && country === "US") return "DC";
  return Object.entries(regions).find(([code, label]) => code.toLowerCase() === name || label.toLowerCase() === name)?.[0] ?? "";
}

export const printShippingAddress = z.object({
  name: line,
  phone: z.string().trim().max(40).optional(),
  addr1: line,
  addr2: z.string().trim().max(100),
  city: line,
  state: line,
  zip: line,
  country: z.string().regex(/^[A-Z]{2}$/),
});

export type PrintShippingAddress = z.infer<typeof printShippingAddress>;
