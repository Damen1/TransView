import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'enc:v1:';
let cachedKey = null;

function getMasterKey(dataDir) {
  if (cachedKey) return cachedKey;

  if (process.env.TRANSVIEW_SECRET_KEY) {
    cachedKey = crypto
      .createHash('sha256')
      .update(process.env.TRANSVIEW_SECRET_KEY)
      .digest();
    return cachedKey;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, '.master.key');
  if (fs.existsSync(keyFile)) {
    const rawHex = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(rawHex)) {
      cachedKey = Buffer.from(rawHex, 'hex');
      return cachedKey;
    }
  }

  const freshKey = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, freshKey.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  cachedKey = freshKey;
  return cachedKey;
}

export function encryptSecret(plainText, dataDir) {
  if (!plainText || typeof plainText !== 'string') return '';
  const key = getMasterKey(dataDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(cipherText, dataDir) {
  if (!cipherText || typeof cipherText !== 'string') return '';
  if (!cipherText.startsWith(PREFIX)) {
    return cipherText;
  }
  try {
    const key = getMasterKey(dataDir);
    const parts = cipherText.slice(PREFIX.length).split(':');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
