import crypto from 'node:crypto';
import net from 'node:net';
import type { Request, Response, NextFunction } from 'express';

let jwtSecret =
  process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

export function hasEnvJwtSecret(): boolean {
  return Boolean(process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16);
}

export function configureJwtSecret(secret: string): void {
  if (secret && secret.trim().length >= 16) {
    jwtSecret = secret.trim();
  }
}

const ACCESS_TOKEN_TTL_SECONDS = 60 * 30; // 30 minutes

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, original);
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface AccessTokenPayload {
  sub: number;
  email: string;
  isAdmin: boolean;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signAccessToken(user: { id: number; email: string; isAdmin: boolean }): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      isAdmin: user.isAdmin,
      iat: now,
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
    }),
  );
  const signature = crypto
    .createHmac('sha256', jwtSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expected = crypto
      .createHmac('sha256', jwtSecret)
      .update(`${header}.${payload}`)
      .digest();
    const actual = Buffer.from(signature, 'base64url');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null;
    }
    const parsed = JSON.parse(base64UrlDecode(payload)) as AccessTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp < now) {
      return null;
    }
    if (typeof parsed.sub !== 'number' || typeof parsed.email !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isPrivateIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateSafeExternalUrl(rawUrl: string, allowHosts?: string[]): { ok: true; url: URL } | { ok: false; reason: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, reason: 'Only http and https URLs are allowed.' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      return { ok: false, reason: 'Local and internal hostnames are not permitted.' };
    }
    const ipType = net.isIP(hostname.replace(/^\[|\]$/g, ''));
    if (ipType === 4 && isPrivateIpv4(hostname)) {
      return { ok: false, reason: 'Private or loopback IPv4 addresses are not permitted.' };
    }
    if (ipType === 6) {
      const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
      if (
        normalized === '::1' ||
        normalized.startsWith('fe80:') ||
        normalized.startsWith('fc') ||
        normalized.startsWith('fd')
      ) {
        return { ok: false, reason: 'Private or link-local IPv6 addresses are not permitted.' };
      }
    }
    if (allowHosts && allowHosts.length > 0) {
      const matched = allowHosts.some(
        (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`),
      );
      if (!matched) {
        return { ok: false, reason: `Host ${hostname} is outside the allowed ATS host list.` };
      }
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'Invalid URL format.' };
  }
}

export function sanitizeHrefUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '#';
  const result = validateSafeExternalUrl(rawUrl);
  return result.ok ? result.url.toString() : '#';
}

export function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${req.ip || 'unknown'}:${req.baseUrl}${req.path}`;
    const existing = hits.get(key);
    if (!existing || existing.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (existing.count >= options.maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait before retrying.',
        retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000),
      });
      return;
    }
    existing.count += 1;
    next();
  };
}
