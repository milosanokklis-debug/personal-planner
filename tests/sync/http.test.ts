import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchUserUrl, fetchWithRetry, HttpError } from "@/lib/integrations/http";

const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const res = (status: number, body = "", headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchWithRetry", () => {
  it("AC-2.1 429 Retry-After:1 then 200 returns 200 after waiting 1s", async () => {
    fetchMock.mockResolvedValueOnce(res(429, "", { "Retry-After": "1" })).mockResolvedValueOnce(res(200, "ok"));
    const p = fetchWithRetry("https://example.com/", {}, {});
    await vi.advanceTimersByTimeAsync(900);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    const r = await p;
    expect(r.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("AC-2.1 honours Retry-After as an HTTP-date", async () => {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const date = new Date("2026-01-01T00:00:02Z").toUTCString();
    fetchMock.mockResolvedValueOnce(res(503, "", { "Retry-After": date })).mockResolvedValueOnce(res(200));
    const p = fetchWithRetry("https://example.com/", {}, {});
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await p).status).toBe(200);
  });

  it("AC-2.2 5xx retried at most 3 times then typed HttpError", async () => {
    fetchMock.mockImplementation(async () => res(503));
    const p = fetchWithRetry("https://example.com/", {}, {});
    const assertion = expect(p).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(120_000);
    await assertion;
    await p.catch((e) => expect(e).toBeInstanceOf(HttpError));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("AC-2.2 4xx is not retried", async () => {
    fetchMock.mockResolvedValue(res(404));
    await expect(fetchWithRetry("https://example.com/", {}, {})).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("fetchUserUrl", () => {
  it("AC-2.1 returns body text and rewrites webcal:// to https://", async () => {
    fetchMock.mockResolvedValueOnce(res(200, "BEGIN:VCALENDAR"));
    const t = await fetchUserUrl("webcal://example.com/a.ics", { lookup: pub });
    expect(t).toBe("BEGIN:VCALENDAR");
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://example.com/a.ics");
  });

  it.each(["http://example.com/a.ics", "file:///etc/passwd"])("AC-2.2 refuses %s", async (u) => {
    await expect(fetchUserUrl(u, { lookup: pub })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["127.0.0.1", 4], ["10.1.2.3", 4], ["172.16.5.5", 4], ["172.31.255.1", 4], ["192.168.1.1", 4],
    ["169.254.169.254", 4], ["0.0.0.0", 4], ["::1", 6], ["fd00::1", 6], ["fc00::1", 6],
    ["::", 6], ["::ffff:127.0.0.1", 6],
  ])("AC-2.2 refuses host resolving to %s before any fetch", async (address, family) => {
    await expect(
      fetchUserUrl("https://evil.example/a.ics", { lookup: async () => [{ address, family }] }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-2.2 refuses when any resolved address is private", async () => {
    const lookup = async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.1", family: 4 }];
    await expect(fetchUserUrl("https://mixed.example/", { lookup })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-2.2 uses manual redirects and follows a public redirect", async () => {
    fetchMock
      .mockResolvedValueOnce(res(302, "", { Location: "https://example.org/b.ics" }))
      .mockResolvedValueOnce(res(200, "final"));
    expect(await fetchUserUrl("https://example.com/a.ics", { lookup: pub })).toBe("final");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("AC-2.2 refuses a redirect to a private host", async () => {
    const lookup = async (h: string) =>
      h === "internal.example" ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }];
    fetchMock.mockResolvedValueOnce(res(302, "", { Location: "https://internal.example/x" }));
    await expect(fetchUserUrl("https://example.com/a.ics", { lookup })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("AC-2.2 allows at most 3 redirects", async () => {
    fetchMock.mockImplementation(async () => res(302, "", { Location: "https://example.com/next" }));
    await expect(fetchUserUrl("https://example.com/a.ics", { lookup: pub })).rejects.toThrow();
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("AC-2.2 enforces a 5MB body cap", async () => {
    fetchMock.mockResolvedValueOnce(res(200, "a".repeat(5 * 1024 * 1024 + 1)));
    await expect(fetchUserUrl("https://example.com/big.ics", { lookup: pub })).rejects.toThrow();
  });

  it("AC-2.2 aborts after a 10s timeout", async () => {
    fetchMock.mockImplementation(
      (_u: unknown, init: RequestInit) =>
        new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))),
    );
    const p = fetchUserUrl("https://example.com/slow.ics", { lookup: pub });
    const assertion = expect(p).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(10_500);
    await assertion;
  });
});
