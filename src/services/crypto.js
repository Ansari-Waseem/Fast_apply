import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;

/**
 * Derives a 32-byte key from ENCRYPTION_KEY (64-char hex or arbitrary passphrase).
 */
function deriveKey(rawKey) {
  if (!rawKey || typeof rawKey !== "string" || !rawKey.trim()) {
    throw new Error("ENCRYPTION_KEY is required for secret encryption");
  }
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest().subarray(0, KEY_BYTES);
}

/**
 * Encrypts a plaintext secret using AES-256-GCM.
 * Returns a versioned string: "v1:<ivHex>:<authTagHex>:<cipherHex>".
 */
export function encryptSecret(plainText, encryptionKey = process.env.ENCRYPTION_KEY) {
  if (plainText === null || plainText === undefined || plainText === "") return null;
  const key = deriveKey(encryptionKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts a secret produced by encryptSecret().
 */
export function decryptSecret(payload, encryptionKey = process.env.ENCRYPTION_KEY) {
  if (payload === null || payload === undefined || payload === "") return null;
  if (typeof payload !== "string" || !payload.startsWith("v1:")) {
    throw new Error("Invalid encrypted secret format");
  }
  const [, ivHex, tagHex, dataHex] = payload.split(":");
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Malformed encrypted secret payload");
  }
  const key = deriveKey(encryptionKey);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Generates a random 64-char hex encryption key for .env setup.
 */
export function generateEncryptionKey() {
  return crypto.randomBytes(KEY_BYTES).toString("hex");
}
