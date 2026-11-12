import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertPublicUrl, fetchJsonPages } from "@/lib/integrations/http";

const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const priv = async () => [{ address: "10.0.0.5", family: 4 }];

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });

describe("assertPublicUrl", () => {
  it("AC-7.5 rejects the fec0::/10 site-local literal", async () => {
    await expect(assertPublicUrl("https://[fec0::1]/", pub)).rejects.toThrow();
  });
  it("AC-7.5 rejects IPv4-mapped private IPv6", async () => {
    await expect(assertPublicUrl("https://[::ffff:10.0.0.1]/", pub)).rejects.toThrow();
  });
  it("AC-7.5 rejects a hostname that resolves to a private address", async () => {
    await expect(assertPublicUrl("https://evil.example.com/", priv)).rejects.toThrow();
  });
  it("AC-7.5 rejects non-https", async () => {
    await expect(assertPublicUrl("http://lms.example.edu/", pub)).rejects.toThrow();
  });
  it("AC-7.5 accepts a public host, trims and normalizes webcal://", async () => {
    const u = await assertPublicUrl("  webcal://lms.example.edu/feed.ics ", pub);
    expect(u.protocol).toBe("https:");
    expect(u.host).toBe("lms.example.edu");
  });
});

describe("fetchJsonPages", () => {
  it("AC-7.2 sends Bearer and follows same-host Link next, concatenating pages", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json([1, 2], { Link: '<https://lms.example.edu/api/v1/x?page=2>; rel="next"' }),
      )
      .mockResolvedValueOnce(json([3]));
    const out = await fetchJsonPages("https://lms.example.edu/api/v1/x", { token: "tok", lookup: pub });
    expect(out).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      const h = new Headers((call[1] as RequestInit).headers);
      expect(h.get("Authorization")).toBe("Bearer tok");
    }
  });

  it("AC-7.2 refuses a next link to a different host and never calls it", async () => {
    fetchMock.mockResolvedValueOnce(
      json([1], { Link: '<https://other.example.net/api/v1/x?page=2>; rel="next"' }),
    );
    await expect(
      fetchJsonPages("https://lms.example.edu/api/v1/x", { token: "tok", lookup: pub }),
    ).rejects.toThrow();
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("other.example.net"))).toBe(false);
  });

  it("AC-7.2 refuses a private first URL without calling fetch", async () => {
    await expect(
      fetchJsonPages("https://lms.example.edu/api/v1/x", { token: "tok", lookup: priv }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
