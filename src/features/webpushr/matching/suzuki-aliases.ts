import type { ProductAliasEntry } from "./matching-model";

/**
 * Optional preset-specific Suzuki alias dictionary.
 * Kept strictly separated from the provider-neutral deterministic matcher.
 * Distinct model variants (e.g. Ertiga vs Ertiga Hybrid, XL7 vs XL7 Hybrid,
 * Jimny 3 Door vs Jimny 5 Door) are represented as separate canonical entries.
 */
export const SUZUKI_PRODUCT_ALIASES: readonly ProductAliasEntry[] = [
  {
    canonical: "grand vitara",
    variantMarkers: [],
    aliases: ["grand vitara", "grandvitara", "gv"],
  },
  {
    canonical: "fronx",
    variantMarkers: [],
    aliases: ["fronx", "suzuki fronx"],
  },
  {
    canonical: "ertiga hybrid",
    variantMarkers: ["hybrid"],
    aliases: [
      "all new ertiga hybrid",
      "ertiga gx hybrid",
      "ertiga gl hybrid",
      "ertiga cruise hybrid",
      "ertiga hybrid",
      "ertigahybrid",
      "ane hybrid",
    ],
  },
  {
    canonical: "ertiga",
    variantMarkers: ["base"],
    aliases: ["all new ertiga", "ertiga", "ane"],
  },
  {
    canonical: "xl7 hybrid",
    variantMarkers: ["hybrid"],
    aliases: ["new xl7 hybrid", "xl7 hybrid", "xl7hybrid", "xl 7 hybrid"],
  },
  {
    canonical: "xl7",
    variantMarkers: ["base"],
    aliases: ["new xl7", "xl7", "xl 7"],
  },
  {
    canonical: "jimny 5 door",
    variantMarkers: ["5 door"],
    aliases: ["jimny 5 door", "jimny 5door", "jimny5door", "jimny 5d", "jimny 5 pintu"],
  },
  {
    canonical: "jimny 3 door",
    variantMarkers: ["3 door"],
    aliases: ["jimny 3 door", "jimny 3door", "jimny3door", "jimny 3d", "jimny 3 pintu"],
  },
  {
    canonical: "jimny",
    variantMarkers: [],
    aliases: ["jimny"],
  },
  {
    canonical: "s-presso",
    variantMarkers: [],
    aliases: ["s presso", "spresso", "s-presso"],
  },
  {
    canonical: "baleno",
    variantMarkers: [],
    aliases: ["new baleno", "baleno"],
  },
  {
    canonical: "ignis",
    variantMarkers: [],
    aliases: ["ignis"],
  },
  {
    canonical: "carry",
    variantMarkers: [],
    aliases: ["new carry", "carry", "carry pick up", "carry pickup"],
  },
  {
    canonical: "apv",
    variantMarkers: [],
    aliases: ["apv", "new apv"],
  },
  {
    canonical: "burgman street",
    variantMarkers: [],
    aliases: ["burgman street", "burgman"],
  },
  {
    canonical: "line up product",
    variantMarkers: [],
    aliases: ["line up product", "lineup product", "lup"],
  },
];
