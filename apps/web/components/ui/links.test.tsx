import { existsSync } from "node:fs";
import { join } from "node:path";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import { accountUrl, isSafeHref, poolUrl, shortAddress, tokenUrl, txUrl } from "../../lib/ui/links";
import { markup, structure } from "../../lib/ui/testing";
import { CopyAddress } from "./CopyAddress";
import { ExternalLink } from "./ExternalLink";
import { isAllowedLogo, LOCAL_TOKEN_LOGOS, TokenLogo } from "./TokenLogo";

const SIG = base58Encode(new Uint8Array(64).fill(9));
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";
const SOL = "So11111111111111111111111111111111111111112";
const SCRIPT_URL = ["javascript", "alert(1)"].join(":");

describe("URL builders", () => {
  it.each([
    ["txUrl", txUrl(SIG), `https://solscan.io/tx/${SIG}`],
    ["txUrl, an address", txUrl(POOL), null],
    ["txUrl, a path", txUrl("../../evil"), null],
    ["accountUrl", accountUrl(POOL), `https://solscan.io/account/${POOL}`],
    ["accountUrl, a signature", accountUrl(SIG), null],
    ["tokenUrl", tokenUrl(SOL), `https://solscan.io/token/${SOL}`],
    ["tokenUrl, junk", tokenUrl("not a mint"), null],
    ["poolUrl", poolUrl(POOL), `https://www.geckoterminal.com/solana/pools/${POOL}`],
    ["poolUrl, a query", poolUrl(`${POOL}?x=1`), null],
  ])("%s", (_name, actual, expected) => {
    expect(actual).toBe(expected);
  });

  it("shortens addresses for table cells and copyable mint pills", () => {
    expect(shortAddress(SOL)).toBe("So11…1112");
    expect(shortAddress(SOL, 6)).toBe("So1111…111112");
    expect(shortAddress("short")).toBe("short");
    expect(shortAddress("short", 6)).toBe("short");
    expect(markup(<CopyAddress address={SOL} />)).toContain("So1111…111112");
  });

  it.each([
    ["https://www.coingecko.com/en/api/", true],
    ["http://www.coingecko.com", false],
    [SCRIPT_URL, false],
    ["https://user:pw@example.com", false],
    ["/relative", false],
  ])("isSafeHref(%s) = %s", (href, expected) => {
    expect(isSafeHref(href)).toBe(expected);
  });
});

describe("ExternalLink", () => {
  it("opens a new tab with no opener and no referrer", () => {
    expect(structure(<ExternalLink href="https://www.geckoterminal.com">GT</ExternalLink>)).toBe(
      '<a href="https://www.geckoterminal.com" target="_blank" rel="noopener noreferrer">GT</a>',
    );
  });

  it("renders plain text for a missing or unsafe href", () => {
    expect(structure(<ExternalLink href={null}>x</ExternalLink>)).toBe("<span>x</span>");
    expect(structure(<ExternalLink href={SCRIPT_URL}>x</ExternalLink>)).toBe("<span>x</span>");
  });
});

describe("TokenLogo", () => {
  const allowed = "https://coin-images.coingecko.com/coins/images/4128/large/solana.png";

  it.each([
    [allowed, true],
    ["https://assets.geckoterminal.com/x.png", true],
    ["https://evil.example/x.png", false],
    ["http://coin-images.coingecko.com/x.png", false],
    ["https://coin-images.coingecko.com.evil.example/x.png", false],
    ["https://u:p@coin-images.coingecko.com/x.png", false],
    ["data:image/png;base64,AAAA", false],
    [null, false],
  ])("isAllowedLogo(%s) = %s", (url, expected) => {
    expect(isAllowedLogo(url)).toBe(expected);
  });

  it("renders an img only for an allowed host", () => {
    expect(markup(<TokenLogo url={allowed} symbol="SOL" />)).toContain(`<img`);
    const refused = markup(<TokenLogo url="https://evil.example/x.png" symbol="sol" />);
    expect(refused).not.toContain("<img");
    expect(structure(<TokenLogo url="https://evil.example/x.png" symbol="sol" />)).toBe(
      '<span aria-hidden="true">S</span>',
    );
  });

  it("serves local PNGs only for self-hosted mints and falls back to CSP-allowed remote logos", () => {
    const tokensDir = join(import.meta.dirname, "../../public/tokens");
    for (const mint of LOCAL_TOKEN_LOGOS) {
      expect(existsSync(join(tokensDir, `${mint}.png`)), mint).toBe(true);
    }

    const localHtml = markup(<TokenLogo url={allowed} mint={SOL} symbol="SOL" />);
    expect(localHtml).toContain(`src="/tokens/${SOL}.png"`);
    expect(localHtml).not.toContain('referrerPolicy="no-referrer"');

    const jlpMint = "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4";
    const remoteHtml = markup(<TokenLogo url={allowed} mint={jlpMint} symbol="JLP" />);
    expect(remoteHtml).toContain(`src="${allowed}"`);
    expect(remoteHtml).toContain('referrerPolicy="no-referrer"');
  });
});
