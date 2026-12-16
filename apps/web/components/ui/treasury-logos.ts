/**
 * Self-hosted brand logos & sovereign flags for CoinGecko Public Treasuries entities.
 * Every referenced slug maps to a verified PNG under `apps/web/public/brand/treasuries/`.
 */

export const TREASURY_FLAG_CODES: ReadonlySet<string> = new Set([
  "ae",
  "bg",
  "bt",
  "cn",
  "de",
  "fi",
  "gb",
  "kp",
  "sv",
  "us",
  "ve",
]);

/** Exact CoinGecko ticker symbol -> self-hosted PNG basename under `/brand/treasuries/`. */
export const TREASURY_LOGO_BY_SYMBOL: Readonly<Record<string, string>> = {
  // Solana public treasuries (all 24)
  "FWDI.US": "fwdi",
  "DFDV.US": "dfdv",
  "UPXI.US": "upxi",
  "HSDT.US": "hsdt",
  "GLXY.US": "glxy",
  "YDKG.US": "ydkg",
  "HODL.CN": "hodl_cn",
  "PHX.AD": "phx_ad",
  "BTGO.US": "btgo",
  "DEFI.NE": "defi_ne",
  "KIDZ.US": "kidz",
  "3664.T": "wize_jp",
  "SLAI.US": "slai",
  "TORR.V": "torr_v",
  "NDA.V": "nda_v",
  "EXOD.US": "exod",
  "DCC.AX": "dcc_ax",
  "8267.HK": "linekong",
  "BTC.BK": "brooker",
  DEVS: "devs",
  "LGHL.US": "lghl",
  "JPEG.NE": "jpeg_ne",
  "3825.T": "remixpoint",
  "SKYA.US": "skya",

  // Bitcoin public treasuries
  "MSTR.US": "mstr",
  "ASST.US": "asst",
  "XXI.US": "xxi",
  "3350.T": "metaplanet",
  "CEPO.US": "cepo",
  "BLSH.US": "blsh",
  "MARA.US": "mara",
  SPCX: "spcx",
  "COIN.US": "coin",
  "HUT.US": "hut",
  "CLSK.US": "clsk",
  "TSLA.US": "tsla",
  "DJT.US": "djt",
  "XYZ.US": "xyz",
  "ABTC.US": "abtc",
  "GDC.US": "gdc",
  "GEMI.US": "gemi",
  "BRR.US": "brr",
  "NAKA.US": "naka",
  "434.HK": "boyaa",
  "OBTC3.SA": "obtc3",
  "ADE.DE": "ade_de",
  "ALCPB.PA": "alcpb",
  "EMPD.US": "empd",
  "DDC.US": "ddc",
  "RIOT.US": "riot",
  "SWC.L": "swc_l",
  "FUFU.US": "fufu",
  "CAN.US": "can",
  "3659.T": "nexon",
  "CIFR.US": "cifr",
  "3189.T": "anap",
  "NEDSE.AS": "nedse",
  "GPUS.US": "gpus",
  H100: "h100",
  "CANG.US": "cang",
  "USBC.US": "usbc",
  "CORZ.US": "corz",
  "FIG.US": "fig",
  "FLD.US": "fld",
  "SOS.US": "sos",
  "6574.T": "convano",
  "AKER.OL": "aker",
  "CASH3.SA": "cash3",
  "MELI.BA": "meli",
  "ARLP.US": "arlp",
  "SRAG.DU": "srag",
  "FIGR.US": "figr",
  "PRE.US": "pre",
  "UUU.DE": "uuu_de",
  "VIRT.US": "virt",
  "DMGI.V": "dmgi",
  "PWCM.US": "pwcm",
  "ANGX.US": "angx",
  "CPOP.US": "cpop",
  "NCTY.US": "ncty",
  "LQWD.V": "lqwd",
  "PNIX.AQ": "pnix",
  "112040.KQ": "wemade",
  "RUM.US": "rum",
  "288330.KQ": "parataxis",
  "BMNR.US": "bmnr",
  "MATA.V": "mata",
  "HIVE.US": "hive",
  "FRMO.US": "frmo",
  "GNS.US": "gns",
  "K33.ST": "k33",
  "BTF.WA": "btf_wa",
  "HKHC.US": "hkhc",
  "042420.KQ": "neowiz",

  // Ethereum public treasuries
  "SBET.US": "sbet",
  "ETHM.US": "ethm",
  "BTBT.US": "btbt",
  "BTCS.US": "btcs",
  "FRMM.US": "frmm",
  "FGNX.US": "fgnx",
  "290560.KQ": "parataxis",
  "ORBS.US": "orbs",
  "ICG.US": "icg",
  "KR1.L": "kr1",
  "2338.T": "quantum_jp",
  "4833.T": "def_jp",
  "7138.T": "torico_jp",
  "CRCL.US": "crcl",
  "DGX.V": "dgx",
  "IPW.US": "ipw",
  "NMAD.US": "nmad",
  "BLU.L": "blu_l",
  "PHUN.US": "phun",
};

/** Fallback normalized company-name prefix lookup when ticker changes or is absent. */
export const TREASURY_LOGO_BY_NAME: Readonly<Record<string, string>> = {
  "forward industries": "fwdi",
  "defi development": "dfdv",
  upexi: "upxi",
  "solana company": "hsdt",
  "galaxy digital": "glxy",
  "sol strategies": "hodl_cn",
  "phoenix group": "phx_ad",
  bitgo: "btgo",
  "defi technologies": "defi_ne",
  exodus: "exod",
  strategy: "mstr",
  microstrategy: "mstr",
  strive: "asst",
  "twenty one capital": "xxi",
  metaplanet: "metaplanet",
  bullish: "blsh",
  "mara holdings": "mara",
  "space exploration technologies": "spcx",
  coinbase: "coin",
  "hut 8": "hut",
  cleanspark: "clsk",
  tesla: "tsla",
  block: "xyz",
  gemini: "gemi",
  riot: "riot",
  circle: "crcl",
  bitmine: "bmnr",
  sharplink: "sbet",
  "the ether machine": "ethm",
  "bit digital": "btbt",
  parataxis: "parataxis",
  mercadolibre: "meli",
  figma: "fig",
  rumble: "rum",
};

export interface TreasuryLogoInput {
  readonly entityType: "companies" | "governments";
  readonly name: string;
  readonly symbol: string | null;
  readonly country: string | null;
}

/** Resolves a self-hosted PNG path under `/brand/treasuries/`, or null for monogram fallback. */
export function resolveTreasuryLogoPath(
  entity: TreasuryLogoInput,
): { readonly src: string; readonly isFlag: boolean } | null {
  if (entity.entityType === "governments") {
    const cc = entity.country?.trim().toLowerCase() ?? "";
    if (TREASURY_FLAG_CODES.has(cc)) {
      return { src: `/brand/treasuries/flag-${cc}.png`, isFlag: true };
    }
    return null;
  }
  const sym = entity.symbol?.trim().toUpperCase() ?? "";
  const bySym = sym !== "" ? TREASURY_LOGO_BY_SYMBOL[sym] : undefined;
  if (bySym !== undefined) return { src: `/brand/treasuries/${bySym}.png`, isFlag: false };

  const norm = entity.name.trim().toLowerCase();
  for (const [prefix, slug] of Object.entries(TREASURY_LOGO_BY_NAME)) {
    if (norm === prefix || norm.startsWith(`${prefix} `)) {
      return { src: `/brand/treasuries/${slug}.png`, isFlag: false };
    }
  }
  return null;
}

/** Crisp 1-2 letter uppercase initials fallback for unmapped corporate entities. */
export function treasuryInitials(name: string, symbol: string | null): string {
  const words = name
    .replace(/\(.*?\)/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  const sym = symbol?.split(".")[0]?.replace(/[^A-Za-z0-9]/g, "") ?? "";
  if (sym.length >= 2) return sym.slice(0, 2).toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}
