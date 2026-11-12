import { createDecipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decrypt, deriveKey, encrypt } from "@/lib/crypto";

const ENV = "TOKEN_ENCRYPTION_KEY";
let original: string | undefined;

beforeEach(() => {
  original = process.env[ENV];
  process.env[ENV] = randomBytes(32).toString("base64");
});

afterEach(() => {
  if (original === undefined) delete process.env[ENV];
  else process.env[ENV] = original;
});

describe("encrypt/decrypt", () => {
  it("AC-4.1 valid key: round-trips and blob starts with v1:", () => {
    const blob = encrypt("secret-token");
    expect(blob.startsWith("v1:")).toBe(true);
    expect(blob.split(":")).toHaveLength(4);
    expect(decrypt(blob)).toBe("secret-token");
  });

  it("AC-4.1 IV decodes to 12 bytes and tag to 16 bytes", () => {
    const parts = encrypt("secret-token").split(":");
    expect(parts).toHaveLength(4);
    expect(Buffer.from(parts[1], "base64")).toHaveLength(12);
    expect(Buffer.from(parts[2], "base64")).toHaveLength(16);
  });

  it("AC-4.1 blob is AES-256-GCM under the raw env key", () => {
    const blob = encrypt("secret-token");
    const parts = blob.split(":");
    expect(parts).toHaveLength(4);
    const [, iv, tag, ct] = parts;
    const d = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(process.env.TOKEN_ENCRYPTION_KEY!, "base64"),
      Buffer.from(iv, "base64"),
    );
    d.setAuthTag(Buffer.from(tag, "base64"));
    const out = Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]);
    expect(out.toString("utf8")).toBe("secret-token");
  });

  it("AC-4.2 same plaintext encrypted twice gives different blobs", () => {
    expect(encrypt("same")).not.toBe(encrypt("same"));
  });

  it("AC-4.3 blob with one changed ciphertext byte throws on decrypt", () => {
    const blob = encrypt("tamper me please");
    expect(blob.startsWith("v1:")).toBe(true);
    expect(blob.split(":")).toHaveLength(4);
    const [v, iv, tag, ct] = blob.split(":");
    const bytes = Buffer.from(ct, "base64");
    bytes[0] ^= 0xff;
    const tampered = [v, iv, tag, bytes.toString("base64")].join(":");
    expect(() => decrypt(tampered)).toThrow();
  });

  it.each([
    ["IV", 1],
    ["tag", 2],
  ])("AC-4.3 blob with one changed %s byte throws on decrypt", (_n, idx) => {
    const blob = encrypt("tamper me please");
    expect(blob.startsWith("v1:")).toBe(true);
    const parts = blob.split(":");
    expect(parts).toHaveLength(4);
    const bytes = Buffer.from(parts[idx], "base64");
    expect(bytes.length).toBeGreaterThan(0);
    bytes[0] ^= 0xff;
    parts[idx] = bytes.toString("base64");
    expect(() => decrypt(parts.join(":"))).toThrow();
  });

  it("AC-4.3 wrong key throws", () => {
    const blob = encrypt("secret-token");
    expect(blob.startsWith("v1:")).toBe(true);
    process.env[ENV] = randomBytes(32).toString("base64");
    expect(() => decrypt(blob)).toThrow();
  });

  it("AC-4.4 key missing: encrypt throws naming TOKEN_ENCRYPTION_KEY", () => {
    delete process.env[ENV];
    expect(() => encrypt("x")).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it("AC-4.4 key not 32 bytes: throws naming var, without leaking the key", () => {
    const bad = randomBytes(16).toString("base64");
    process.env[ENV] = bad;
    let message = "";
    try {
      encrypt("x");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("TOKEN_ENCRYPTION_KEY");
    expect(message).not.toContain(bad);
    expect(message).not.toContain(Buffer.from(bad, "base64").toString("hex"));
  });
});

describe("deriveKey", () => {
  it("deriveKey-returns a 32-byte Buffer", () => {
    const k = deriveKey("session");
    expect(Buffer.isBuffer(k)).toBe(true);
    expect(k.length).toBe(32);
  });

  it("deriveKey-is stable per purpose", () => {
    const a = deriveKey("session");
    const b = deriveKey("session");
    expect(a.length).toBe(32);
    expect(b.length).toBe(32);
    expect(a.equals(b)).toBe(true);
  });

  it("deriveKey-differs between purposes", () => {
    expect(deriveKey("session").equals(deriveKey("csrf"))).toBe(false);
  });

  it("deriveKey-same purpose under a different master key differs", () => {
    const a = deriveKey("session");
    expect(a.length).toBe(32);
    process.env[ENV] = randomBytes(32).toString("base64");
    const b = deriveKey("session");
    expect(b.length).toBe(32);
    expect(a.equals(b)).toBe(false);
  });

  it("deriveKey-derived key is not the raw master key", () => {
    const k = deriveKey("session");
    expect(k.length).toBe(32);
    expect(k.equals(Buffer.from(process.env[ENV] as string, "base64"))).toBe(false);
  });
});
