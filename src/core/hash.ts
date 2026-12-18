import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

// Synchronous SHA-256 that runs on Bun and in browsers (WebCrypto is async-only).
// Output matches node:crypto, so stored hashes from earlier versions stay valid.

const toBytes = (d: string | Uint8Array): Uint8Array =>
  typeof d === "string" ? utf8ToBytes(d) : d;

export function sha256Hex(data: string | Uint8Array): string {
  return bytesToHex(sha256(toBytes(data)));
}

export function createSha256(): { update(d: string | Uint8Array): void; hex(): string } {
  const h = sha256.create();
  return {
    update(d) {
      h.update(toBytes(d));
    },
    hex() {
      return bytesToHex(h.digest());
    },
  };
}
