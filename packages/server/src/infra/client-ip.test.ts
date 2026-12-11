import { describe, expect, it } from "vitest";
import {
  clientKey,
  createTrustedProxyMatcher,
  isLoopback,
  isTrustedProxy,
  parseIp,
  parseIpv6,
  UNKNOWN_CLIENT,
} from "./client-ip";

const xff = (value: string) => new Headers({ "x-forwarded-for": value });
const none = new Headers();

describe("parseIp", () => {
  it.each([
    ["1.2.3.4", "ip4:1.2.3.4"],
    ["::ffff:1.2.3.4", "ip4:1.2.3.4"],
    ["::ffff:0102:0304", "ip4:1.2.3.4"],
    ["[::1]", "ip6:0:0:0:0::/64"],
    ["2001:db8:1:2:3:4:5:6", "ip6:2001:db8:1:2::/64"],
    ["2001:db8:1:2::9", "ip6:2001:db8:1:2::/64"],
    ["fe80::1%en0", "ip6:fe80:0:0:0::/64"],
  ])("%s", (input, key) => {
    expect(clientKey(input, none, 0)).toBe(key);
  });

  it.each([
    "",
    "1.2.3",
    "256.1.1.1",
    "01.2.3.4",
    "1.2.3.4.5",
    "::1::2",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7",
    "gggg::1",
    "hello",
    "1.2.3.4:80",
  ])("refuses %j", (input) => {
    expect(parseIp(input)).toBeNull();
  });

  it("expands compressed IPv6", () => {
    expect(parseIpv6("::")).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseIpv6("1::")).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(parseIpv6("1:2:3:4:5:6:7::")).toEqual([1, 2, 3, 4, 5, 6, 7, 0]);
  });

  it("knows loopback in every spelling", () => {
    for (const text of ["127.0.0.1", "127.9.9.9", "::1", "::ffff:127.0.0.1"]) {
      const ip = parseIp(text);
      expect(ip !== null && isLoopback(ip), text).toBe(true);
    }
    const other = parseIp("10.0.0.1");
    expect(other !== null && isLoopback(other)).toBe(false);
  });
});

describe("clientKey", () => {
  it("keys IPv6 by /64, so addresses in one prefix share a bucket", () => {
    expect(clientKey("2001:db8:1:2::1", none, 0)).toBe(clientKey("2001:db8:1:2:ffff::9", none, 0));
    expect(clientKey("2001:db8:1:2::1", none, 0)).not.toBe(clientKey("2001:db8:1:3::1", none, 0));
  });

  it("ignores a spoofed X-Forwarded-For with zero trusted hops", () => {
    expect(clientKey("203.0.113.7", xff("1.1.1.1"), 0)).toBe("ip4:203.0.113.7");
    expect(clientKey("127.0.0.1", xff("1.1.1.1"), 0)).toBe("ip4:127.0.0.1");
  });

  it("ignores X-Forwarded-For from a non-loopback peer even with hops", () => {
    expect(clientKey("203.0.113.7", xff("1.1.1.1"), 1)).toBe("ip4:203.0.113.7");
  });

  it.each([
    // [peer, header, hops, key]
    ["127.0.0.1", "198.51.100.1", 1, "ip4:198.51.100.1"],
    ["::1", "198.51.100.1", 1, "ip4:198.51.100.1"],
    ["::ffff:127.0.0.1", "198.51.100.1", 1, "ip4:198.51.100.1"],
    // The client prepends a fake entry; the proxy appends the real one on the right.
    ["127.0.0.1", "6.6.6.6, 198.51.100.1", 1, "ip4:198.51.100.1"],
    ["127.0.0.1", "6.6.6.6, 198.51.100.1, 10.0.0.2", 2, "ip4:198.51.100.1"],
    ["127.0.0.1", "2001:db8:5:6::1", 1, "ip6:2001:db8:5:6::/64"],
    // Fewer entries than hops, or a malformed one: the peer, never a client-chosen key.
    ["127.0.0.1", "198.51.100.1", 2, "ip4:127.0.0.1"],
    ["127.0.0.1", "not-an-ip", 1, "ip4:127.0.0.1"],
    ["127.0.0.1", "", 1, "ip4:127.0.0.1"],
    ["127.0.0.1", "1.1.1.1,", 1, "ip4:127.0.0.1"],
  ])("trusted path: peer %s, XFF %j, hops %d → %s", (peer, header, hops, key) => {
    expect(clientKey(peer, xff(header), hops)).toBe(key);
  });

  it("falls back to the peer when the header is absent", () => {
    expect(clientKey("127.0.0.1", none, 1)).toBe("ip4:127.0.0.1");
  });

  it("puts an unparseable peer in one shared bucket", () => {
    expect(clientKey("", none, 0)).toBe(UNKNOWN_CLIENT);
    expect(clientKey("garbage", xff("1.1.1.1"), 1)).toBe(UNKNOWN_CLIENT);
  });

  it("trusts X-Forwarded-For from peers inside configured CIDRs", () => {
    const cidrs = ["10.0.0.0/8", "172.16.0.0/12", "fd00::/8"];
    expect(clientKey("10.2.3.4", xff("198.51.100.9"), 1, cidrs)).toBe("ip4:198.51.100.9");
    expect(clientKey("::ffff:10.2.3.4", xff("6.6.6.6, 198.51.100.9"), 1, cidrs)).toBe(
      "ip4:198.51.100.9",
    );
    expect(clientKey("172.31.255.254", xff("198.51.100.9, 10.0.0.2"), 2, cidrs)).toBe(
      "ip4:198.51.100.9",
    );
    expect(clientKey("fd12::1", xff("2001:db8:9:a::1"), 1, cidrs)).toBe("ip6:2001:db8:9:a::/64");
    // Loopback remains trusted alongside configured CIDRs.
    expect(clientKey("127.0.0.1", xff("198.51.100.9"), 1, cidrs)).toBe("ip4:198.51.100.9");
    expect(clientKey("::1", xff("198.51.100.9"), 1, cidrs)).toBe("ip4:198.51.100.9");
  });

  it("ignores spoofed X-Forwarded-For from untrusted peers or when hops is 0", () => {
    const cidrs = ["10.0.0.0/8", "fd00::/8"];
    // Outside CIDR: fails closed to peer.
    expect(clientKey("11.0.0.1", xff("198.51.100.9"), 1, cidrs)).toBe("ip4:11.0.0.1");
    expect(clientKey("203.0.113.5", xff("198.51.100.9"), 1, cidrs)).toBe("ip4:203.0.113.5");
    expect(clientKey("fe00::1", xff("198.51.100.9"), 1, cidrs)).toBe("ip6:fe00:0:0:0::/64");
    // Hops = 0 disables XFF even for trusted proxy CIDRs.
    expect(clientKey("10.0.0.1", xff("198.51.100.9"), 0, cidrs)).toBe("ip4:10.0.0.1");
    expect(clientKey("fd00::1", xff("198.51.100.9"), 0, cidrs)).toBe("ip6:fd00:0:0:0::/64");
    // Oversized XFF header fails closed to peer.
    const huge = `${"1.1.1.1, ".repeat(300)}198.51.100.9`;
    expect(clientKey("10.0.0.1", xff(huge), 1, cidrs)).toBe("ip4:10.0.0.1");
  });
});

describe("isTrustedProxy", () => {
  it("always trusts loopback addresses regardless of configured CIDRs", () => {
    for (const peer of ["127.0.0.1", "127.255.255.254", "::1", "[::1]", "::ffff:127.0.0.1"]) {
      expect(isTrustedProxy(peer, []), peer).toBe(true);
    }
    expect(isTrustedProxy("10.0.0.1", [])).toBe(false);
  });

  it("matches IPv4 CIDR boundaries accurately", () => {
    // /8 boundary
    expect(isTrustedProxy("10.0.0.0", ["10.0.0.0/8"])).toBe(true);
    expect(isTrustedProxy("10.255.255.255", ["10.0.0.0/8"])).toBe(true);
    expect(isTrustedProxy("9.255.255.255", ["10.0.0.0/8"])).toBe(false);
    expect(isTrustedProxy("11.0.0.0", ["10.0.0.0/8"])).toBe(false);
    // /12 boundary (172.16.0.0 - 172.31.255.255)
    expect(isTrustedProxy("172.16.0.0", ["172.16.0.0/12"])).toBe(true);
    expect(isTrustedProxy("172.31.255.255", ["172.16.0.0/12"])).toBe(true);
    expect(isTrustedProxy("172.15.255.255", ["172.16.0.0/12"])).toBe(false);
    expect(isTrustedProxy("172.32.0.0", ["172.16.0.0/12"])).toBe(false);
    // /25 non-octet-aligned boundary
    expect(isTrustedProxy("192.168.1.127", ["192.168.1.128/25"])).toBe(false);
    expect(isTrustedProxy("192.168.1.128", ["192.168.1.128/25"])).toBe(true);
    expect(isTrustedProxy("192.168.1.255", ["192.168.1.128/25"])).toBe(true);
    // /32 exact host match and non-zero host bits in CIDR
    expect(isTrustedProxy("198.51.100.7", ["198.51.100.7/32"])).toBe(true);
    expect(isTrustedProxy("198.51.100.8", ["198.51.100.7/32"])).toBe(false);
    expect(isTrustedProxy("10.9.9.9", ["10.1.2.3/8"])).toBe(true);
    // /0 matches all IPv4 but never IPv6
    expect(isTrustedProxy("203.0.113.1", ["0.0.0.0/0"])).toBe(true);
    expect(isTrustedProxy("2001:db8::1", ["0.0.0.0/0"])).toBe(false);
  });

  it("matches IPv6 CIDR boundaries accurately", () => {
    // /8 boundary
    expect(isTrustedProxy("fd00::", ["fd00::/8"])).toBe(true);
    expect(isTrustedProxy("fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", ["fd00::/8"])).toBe(true);
    expect(isTrustedProxy("fcff:ffff::1", ["fd00::/8"])).toBe(false);
    expect(isTrustedProxy("fe00::", ["fd00::/8"])).toBe(false);
    // /48 boundary
    expect(isTrustedProxy("2001:db8:abcd::", ["2001:db8:abcd::/48"])).toBe(true);
    expect(isTrustedProxy("2001:db8:abcd:ffff::1", ["2001:db8:abcd::/48"])).toBe(true);
    expect(isTrustedProxy("2001:db8:abce::", ["2001:db8:abcd::/48"])).toBe(false);
    expect(isTrustedProxy("2001:db8:abcc:ffff::1", ["2001:db8:abcd::/48"])).toBe(false);
    // /128 exact match, bracketed peer, and zone id
    expect(isTrustedProxy("[2001:db8::5]", ["2001:db8::5/128"])).toBe(true);
    expect(isTrustedProxy("2001:db8::6", ["2001:db8::5/128"])).toBe(false);
    expect(isTrustedProxy("fe80::1%en0", ["fe80::/10"])).toBe(true);
    // /0 matches all IPv6 but never IPv4
    expect(isTrustedProxy("2001:db8::1", ["::/0"])).toBe(true);
    expect(isTrustedProxy("203.0.113.1", ["::/0"])).toBe(false);
  });

  it("matches IPv4-mapped IPv6 consistently across IPv4 and mapped CIDRs", () => {
    expect(isTrustedProxy("::ffff:10.0.0.5", ["10.0.0.0/8"])).toBe(true);
    expect(isTrustedProxy("::ffff:0a00:0005", ["10.0.0.0/8"])).toBe(true);
    expect(isTrustedProxy("::ffff:11.0.0.5", ["10.0.0.0/8"])).toBe(false);
    expect(isTrustedProxy("10.0.0.5", ["::ffff:10.0.0.0/104"])).toBe(true);
    expect(isTrustedProxy("::ffff:10.0.0.5", ["::ffff:10.0.0.0/104"])).toBe(true);
    expect(isTrustedProxy("::ffff:11.0.0.5", ["::ffff:10.0.0.0/104"])).toBe(false);
    // IPv4-mapped peer does not accidentally match a pure IPv6 ::/0 CIDR.
    expect(isTrustedProxy("::ffff:203.0.113.1", ["::/0"])).toBe(false);
  });

  it("accepts a parsed Ip and fails closed on invalid peers or malformed CIDRs", () => {
    const parsed = parseIp("10.1.2.3");
    expect(parsed !== null && isTrustedProxy(parsed, ["10.0.0.0/8"])).toBe(true);
    expect(isTrustedProxy("not-an-ip", ["0.0.0.0/0", "::/0"])).toBe(false);
    const badCidrs = [
      "",
      "10.0.0.0",
      "10.0.0.0/",
      "10.0.0.0/33",
      "10.0.0.0/-1",
      "10.0.0.0/08",
      "10.0.0.0/8/8",
      "2001:db8::/129",
      "fe80::%en0/10",
      "bad/24",
    ];
    expect(isTrustedProxy("10.0.0.1", badCidrs)).toBe(false);
    expect(isTrustedProxy("2001:db8::1", badCidrs)).toBe(false);
  });
});

describe("createTrustedProxyMatcher", () => {
  it("compiles CIDRs once and reuses them across checks without re-reading the input", () => {
    let reads = 0;
    const raw = ["10.0.0.0/8", "fd00::/8", "bad/24"];
    const cidrs = new Proxy(raw, {
      get: (target, prop, recv) => {
        if (prop === "0" || prop === "1" || prop === "2") reads++;
        return Reflect.get(target, prop, recv);
      },
    });
    const matcher = createTrustedProxyMatcher(cidrs);
    expect(reads).toBe(3);

    expect(matcher("10.1.2.3")).toBe(true);
    expect(matcher("::ffff:10.1.2.3")).toBe(true);
    expect(matcher("fd12::1")).toBe(true);
    expect(matcher("127.0.0.1")).toBe(true);
    expect(matcher("203.0.113.5")).toBe(false);
    expect(matcher("fe00::1")).toBe(false);
    expect(matcher("not-an-ip")).toBe(false);
    expect(clientKey("10.1.2.3", xff("198.51.100.9"), 1, matcher)).toBe("ip4:198.51.100.9");
    expect(clientKey("203.0.113.5", xff("198.51.100.9"), 1, matcher)).toBe("ip4:203.0.113.5");
    expect(reads).toBe(3);
  });
});
