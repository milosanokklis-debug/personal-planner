// The mock device's receiver: the opening half of `@ops-hub/client/seal`, repeated here because the check-site copy of
// the mock hub has no node_modules. mock-hub-copy.test.ts seals with the real client, so a changed format fails there.
const P256 = { name: "ECDH", namedCurve: "P-256" };
const POINT = 65;
const IV = 12;
const enc = new TextEncoder();
const label = "ops-hub sealed credential v1";

/** A one-time receiver: its public key to publish, and `open`, which rejects anything not sealed to it for `f`. */
export async function receiver() {
  const pair = await crypto.subtle.generateKey(P256, false, ["deriveBits"]);
  const mine = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    publicKey: mine.toString("base64"),
    open: async (sealed: string, f: { command: string; device: string; name: string }) => {
      const all = Buffer.from(sealed, "base64");
      const theirs = all.subarray(0, POINT);
      const their = await crypto.subtle.importKey("raw", theirs, P256, false, []);
      const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: their }, pair.privateKey, 256);
      const hkdf = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
      const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: Buffer.concat([theirs, mine]), info: enc.encode(label) },
        hkdf, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      const additionalData = enc.encode(JSON.stringify([label, f.command, f.device, f.name]));
      const value = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.subarray(POINT, POINT + IV), additionalData }, key, all.subarray(POINT + IV));
      return new TextDecoder().decode(value);
    },
  };
}
