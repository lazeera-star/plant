import dns from 'node:dns/promises';
import net from 'node:net';

export const ALLOWED_IMAGE_PROXY_HOSTS = new Set<string>([
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
]);

export const ALLOWED_IMAGE_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const MAX_PROXY_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_SAME_HOST_REDIRECTS = 2;
const FETCH_TIMEOUT_MS = 8_000;

export class ImageProxyError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ImageProxyError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const val = ipv4ToInt(ip);
  if (val === null) return true;
  const first = (val >>> 24) & 0xff;
  const second = (val >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8
  if (first === 10) return true; // 10.0.0.0/8
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 CGNAT
  if (first === 127) return true; // 127.0.0.0/8 loopback
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
  if (first === 192 && second === 0 && ((val >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 168) return true; // 192.168.0.0/16
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15
  if (first >= 224) return true; // multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpv4(dotted);
        }
      }
      return true;
    }
    // Unique local addresses fc00::/7 (fc.. / fd..)
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
    // Multicast ff00::/8
    if (ip.startsWith('ff')) return true;
    return false;
  }
  // Unparseable IP strings are treated as unsafe
  return true;
}

export function isBlockedLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return true;
  }
  // Reject integer/octal/hex numeric IP encodings (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
    return true;
  }
  return false;
}

export function validateAllowlistedImageUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ImageProxyError(400, 'INVALID_IMAGE_URL', 'Image URL is malformed.');
  }

  if (parsed.protocol !== 'https:') {
    throw new ImageProxyError(
      403,
      'DISALLOWED_IMAGE_PROTOCOL',
      'Only HTTPS URLs on allowlisted image hosts are permitted.',
    );
  }

  if (parsed.username || parsed.password) {
    throw new ImageProxyError(403, 'DISALLOWED_IMAGE_URL', 'Image URL must not include credentials.');
  }

  if (parsed.port && parsed.port !== '443') {
    throw new ImageProxyError(403, 'DISALLOWED_IMAGE_PORT', 'Non-standard ports are not allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (isBlockedLocalHostname(host)) {
    throw new ImageProxyError(
      403,
      'PRIVATE_HOST_BLOCKED',
      'Private, local, or IP-literal image hosts are not allowed.',
    );
  }

  if (!ALLOWED_IMAGE_PROXY_HOSTS.has(host)) {
    throw new ImageProxyError(
      403,
      'HOST_NOT_ALLOWLISTED',
      `Image host "${host}" is not on the allowlist.`,
    );
  }

  return parsed;
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export async function assertPublicDnsResolution(
  hostname: string,
  lookupFn?: DnsLookupFn,
): Promise<void> {
  const resolveAll: DnsLookupFn =
    lookupFn ??
    ((host) => dns.lookup(host, { all: true, verbatim: true }) as Promise<Array<{ address: string; family: number }>>);

  let records: Array<{ address: string; family: number }>;
  try {
    records = await resolveAll(hostname);
  } catch {
    throw new ImageProxyError(502, 'IMAGE_DNS_FAILED', 'Unable to resolve image host.');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new ImageProxyError(502, 'IMAGE_DNS_FAILED', 'Image host resolved to no addresses.');
  }

  for (const rec of records) {
    if (!rec?.address || isPrivateOrReservedIp(rec.address)) {
      throw new ImageProxyError(
        403,
        'PRIVATE_IP_BLOCKED',
        'Image host resolved to a private or local network address.',
      );
    }
  }
}

export function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/png':
      return (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case 'image/webp':
      return (
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'image/gif': {
      const header = buf.subarray(0, 6).toString('ascii');
      return header === 'GIF87a' || header === 'GIF89a';
    }
    default:
      return false;
  }
}

async function readResponseWithSizeCap(resp: Response, maxBytes: number): Promise<Buffer> {
  const declaredLength = Number(resp.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new ImageProxyError(
      413,
      'IMAGE_TOO_LARGE',
      `Image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
    );
  }

  if (!resp.body) {
    const ab = await resp.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new ImageProxyError(
        413,
        'IMAGE_TOO_LARGE',
        `Image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
      );
    }
    return Buffer.from(ab);
  }

  const reader = resp.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ImageProxyError(
          413,
          'IMAGE_TOO_LARGE',
          `Image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        );
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

export interface SafeImageProxyResult {
  buffer: Buffer;
  contentType: string;
  byteLength: number;
}

export async function fetchSafeAllowlistedImage(
  rawUrl: string,
  options?: {
    maxBytes?: number;
    timeoutMs?: number;
    fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>;
    dnsLookup?: DnsLookupFn;
  },
): Promise<SafeImageProxyResult> {
  const maxBytes = options?.maxBytes ?? MAX_PROXY_IMAGE_BYTES;
  const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;
  const doFetch = options?.fetcher ?? ((input, init) => fetch(input, init));

  let currentUrl = validateAllowlistedImageUrl(rawUrl);
  const initialHost = currentUrl.hostname.toLowerCase();

  for (let hop = 0; hop <= MAX_SAME_HOST_REDIRECTS; hop += 1) {
    await assertPublicDnsResolution(currentUrl.hostname, options?.dnsLookup);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: Response;
    try {
      resp = await doFetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'PLANTIFY-Botanical-App/1.0 (https://plantify.app; plant-care)',
          Accept: 'image/jpeg,image/png,image/webp,image/gif',
        },
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof ImageProxyError) throw err;
      throw new ImageProxyError(502, 'IMAGE_FETCH_FAILED', 'Unable to fetch image from upstream host.');
    }

    // Handle redirects manually: block ANY redirect to a different host or non-allowlisted target
    if (resp.status >= 300 && resp.status < 400) {
      clearTimeout(timer);
      const location = resp.headers.get('location');
      if (!location || hop >= MAX_SAME_HOST_REDIRECTS) {
        throw new ImageProxyError(403, 'REDIRECT_BLOCKED', 'Image redirect was blocked.');
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new ImageProxyError(403, 'REDIRECT_BLOCKED', 'Malformed redirect target blocked.');
      }
      const validatedNext = validateAllowlistedImageUrl(nextUrl.toString());
      if (validatedNext.hostname.toLowerCase() !== initialHost) {
        throw new ImageProxyError(
          403,
          'CROSS_HOST_REDIRECT_BLOCKED',
          'Redirects to other hosts are not allowed.',
        );
      }
      currentUrl = validatedNext;
      continue;
    }

    try {
      if (!resp.ok) {
        throw new ImageProxyError(
          resp.status === 404 ? 404 : 502,
          'IMAGE_UPSTREAM_ERROR',
          'Image could not be retrieved from the allowlisted host.',
        );
      }

      const rawContentType = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIME_TYPES.has(rawContentType)) {
        throw new ImageProxyError(
          415,
          'INVALID_IMAGE_TYPE',
          'Only JPEG, PNG, WebP, and GIF images are allowed.',
        );
      }

      const buffer = await readResponseWithSizeCap(resp, maxBytes);
      if (!matchesImageMagicBytes(buffer, rawContentType)) {
        throw new ImageProxyError(
          415,
          'INVALID_IMAGE_CONTENT',
          'Upstream response did not match a valid image file signature.',
        );
      }

      return {
        buffer,
        contentType: rawContentType,
        byteLength: buffer.byteLength,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ImageProxyError(403, 'REDIRECT_BLOCKED', 'Too many image redirects.');
}
