// Shared by the Electron host and the bundled Node service. Preserve the v1
// envelope and key location used by private cloud and plugin credentials.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const prefix = "enc:v1:";
let cached;

function resetSecretBoxCache() {
  cached = undefined;
}

function profileKey(file, create) {
  const env = process.env.ARIA_SECRET_KEY?.trim();
  if (env) return crypto.createHash("sha256").update(env, "utf8").digest();
  if (cached?.file === file) return cached.key;
  let key;
  try {
    key = Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64");
  } catch (error) {
    if (!create || error.code !== "ENOENT") throw error;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    key = crypto.randomBytes(32);
    try {
      fs.writeFileSync(file, key.toString("base64") + "\n", { flag: "wx", mode: 0o600 });
    } catch (writeError) {
      if (writeError.code !== "EEXIST") throw writeError;
      // A different worker created the key first. Never overwrite that key.
      return profileKey(file, false);
    }
  }
  if (key.length !== 32) throw new Error("Invalid Aria profile key");
  cached = { file, key };
  return key;
}

function encryptSecret(value, file) {
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", profileKey(file, true), iv);
  const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return prefix + [iv, cipher.getAuthTag(), bytes].map(b => b.toString("base64")).join(":");
}

function decryptSecret(stored, file) {
  if (!stored || !stored.startsWith(prefix)) return stored;
  const parts = stored.slice(prefix.length).split(":");
  if (parts.length !== 3) throw new Error("Malformed encrypted secret envelope");
  const [iv, tag, bytes] = parts.map(part => Buffer.from(part, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", profileKey(file, false), iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(bytes), decipher.final()]).toString("utf8");
}

function readProfileAuth(record, dir) {
  if (!Object.hasOwn(record, "encryptedAuth")) return record;
  if (!record.encryptedAuth?.startsWith(prefix)) throw new Error("Invalid profile credentials");
  const auth = JSON.parse(decryptSecret(record.encryptedAuth, path.join(dir, ".secret-key")));
  const { encryptedAuth, ...plain } = record;
  const { turnCredential, ...accounts } = auth;
  if (turnCredential !== undefined) {
    plain.ariaRoomConfig = { ...plain.ariaRoomConfig, turnCredential };
  }
  return { ...plain, ...accounts };
}

function sealProfileAuth(record, dir) {
  const { encryptedAuth, ...disk } = record;
  const auth = {};
  for (const field of ["neteaseCookie", "qqCookie", "bilibiliCookie", "youtubeCookie", "youtubeOauth"]) {
    if (disk[field] != null) {
      auth[field] = disk[field];
      delete disk[field];
    }
  }
  if (disk.ariaRoomConfig?.turnCredential != null) {
    const { turnCredential, ...room } = disk.ariaRoomConfig;
    auth.turnCredential = turnCredential;
    disk.ariaRoomConfig = room;
  }
  if (Object.keys(auth).length) {
    disk.encryptedAuth = encryptSecret(JSON.stringify(auth), path.join(dir, ".secret-key"));
  }
  return disk;
}

module.exports = { encryptSecret, decryptSecret, resetSecretBoxCache, readProfileAuth, sealProfileAuth };
