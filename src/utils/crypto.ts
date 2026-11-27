/**
 * Web Crypto utilities for credential hashing (PBKDF2-SHA256) and 4-digit break code generation.
 * Plaintext passwords are never stored in Firestore.
 */

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSaltHex(byteLength = 16): string {
  const saltBytes = new Uint8Array(byteLength);
  crypto.getRandomValues(saltBytes);
  return bytesToHex(saltBytes);
}

export async function hashCredentialPassword(
  password: string,
  saltHex?: string
): Promise<{ passwordHash: string; passwordSalt: string }> {
  const salt = saltHex ?? generateSaltHex(16);
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return {
    passwordHash: `pbkdf2_sha256$100000$${hashHex}`,
    passwordSalt: salt,
  };
}

export function generateFourDigitBreakCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const codeNum = arr[0] % 10000;
  return codeNum.toString().padStart(4, '0');
}

export function generateStrongPassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&!';
  const all = upper + lower + digits + symbols;

  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);

  const chars: string[] = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

export function normalizeIdentifier(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}
