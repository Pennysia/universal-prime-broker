import { describe, expect, it } from "vitest";
import { clientKey, isLoopback, parseIp, parseIpv6, UNKNOWN_CLIENT } from "./client-ip";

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
});
