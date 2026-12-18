import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveValidatedImageUpload } from '../server/security.ts';
import { buildSafeDefaultIdentification } from '../server/vision.ts';
import {
  clearOrchestratedScanCache,
  configureVisionProvidersForTests,
  consumeUserDailyScanQuota,
  DEFAULT_USER_DAILY_SCAN_LIMIT,
  evaluateCandidatePreselection,
  getCandidateConfidenceLabel,
  getUserScanDiagnostics,
  identifyPlantWithProviders,
  PLANTNET_ATTRIBUTION,
  PlantNetVisionProvider,
  recordScanDiagnostic,
  resetVisionProvidersForTests,
  type VisionProvider,
} from '../server/visionProviders.ts';

// Minimal valid 1x1 PNG and JPEG magic-byte buffers for tests
const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString('base64');

const VALID_JPEG_BASE64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]).toString('base64');

function mockResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  const headerMap = new Headers(headers || { 'content-type': 'application/json' });
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: headerMap,
  });
}

afterEach(() => {
  resetVisionProvidersForTests();
  vi.restoreAllMocks();
});

describe('Image Upload Magic-Byte Normalization (root cause fix)', () => {
  it('normalizes mismatched declared MIME (e.g. canvas PNG sent as image/jpeg) to verified magic-byte MIME', () => {
    const res = resolveValidatedImageUpload('image/jpeg', `data:image/jpeg;base64,${VALID_PNG_BASE64}`);
    expect(res).not.toBeNull();
    expect(res?.mimeType).toBe('image/png');
    expect(res?.bytes).toBeGreaterThan(0);
    expect(res?.base64).toBe(VALID_PNG_BASE64);
  });

  it('rejects non-image payloads masquerading as JPEG', () => {
    const htmlBase64 = Buffer.from('<html>not an image</html>').toString('base64');
    expect(resolveValidatedImageUpload('image/jpeg', htmlBase64)).toBeNull();
  });
});

describe('Candidate Preselection Margin Rule (score >= 0.75 AND lead >= 0.2)', () => {
  it('preselects top candidate when score >= 0.75 and lead over #2 >= 0.2', () => {
    const decision = evaluateCandidatePreselection([{ score: 0.85 }, { score: 0.5 }]);
    expect(decision.meetsThreshold).toBe(true);
    expect(decision.preselectedIndex).toBe(0);
    expect(decision.leadMargin).toBeCloseTo(0.35, 3);
  });

  it('does NOT preselect when top score >= 0.75 but lead over #2 is < 0.2', () => {
    const decision = evaluateCandidatePreselection([{ score: 0.82 }, { score: 0.7 }]);
    expect(decision.meetsThreshold).toBe(false);
    expect(decision.preselectedIndex).toBeNull();
    expect(decision.leadMargin).toBeCloseTo(0.12, 3);
  });

  it('does NOT preselect when top score < 0.75 even with a wide lead', () => {
    const decision = evaluateCandidatePreselection([{ score: 0.72 }, { score: 0.1 }]);
    expect(decision.meetsThreshold).toBe(false);
    expect(decision.preselectedIndex).toBeNull();
  });

  it('preselects a lone candidate with score >= 0.75', () => {
    const decision = evaluateCandidatePreselection([{ score: 0.78 }]);
    expect(decision.meetsThreshold).toBe(true);
    expect(decision.preselectedIndex).toBe(0);
    expect(decision.leadMargin).toBeCloseTo(0.78, 3);
  });

  it('maps human-friendly confidence labels without raw percentages', () => {
    expect(getCandidateConfidenceLabel(0.81)).toBe('Very likely');
    expect(getCandidateConfidenceLabel(0.74)).toBe('Possible');
  });
});

describe('PlantNetVisionProvider (Pl@ntNet v2 primary)', () => {
  it('returns NO_KEY cleanly when PLANTNET_API_KEY is missing', async () => {
    configureVisionProvidersForTests({ plantNetApiKeyOverride: null });
    const provider = new PlantNetVisionProvider();
    const out = await provider.identify({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'leaf' }],
      language: 'en',
    });
    expect(out.httpStatusOrCategory).toBe('NO_KEY');
    expect(out.errorCode).toBe('PLANTNET_KEY_MISSING');
    expect(out.candidates).toEqual([]);
  });

  it('sends up to 3 images with organs and maps top 5 results + attribution', async () => {
    const seenUrls: string[] = [];
    const seenOrgans: FormDataEntryValue[] = [];
    const seenImagesCount: number[] = [];

    configureVisionProvidersForTests({
      plantNetApiKeyOverride: 'secret-plantnet-key-12345',
      fetcher: async (input, init) => {
        seenUrls.push(String(input));
        const body = init?.body as FormData;
        seenOrgans.push(...body.getAll('organs'));
        seenImagesCount.push(body.getAll('images').length);
        return mockResponse(200, {
          results: [
            {
              score: 0.88,
              species: {
                scientificNameWithoutAuthor: 'Ocimum tenuiflorum',
                commonNames: ['Holy Basil', 'Tulsi'],
                family: { scientificNameWithoutAuthor: 'Lamiaceae' },
              },
            },
            {
              score: 0.41,
              species: {
                scientificNameWithoutAuthor: 'Ocimum basilicum',
                commonNames: ['Sweet Basil'],
                family: { scientificNameWithoutAuthor: 'Lamiaceae' },
              },
            },
          ],
        });
      },
    });

    const provider = new PlantNetVisionProvider();
    const out = await provider.identify({
      images: [
        { base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'auto' },
        { base64: VALID_PNG_BASE64, mimeType: 'image/png', organ: 'leaf' },
        { base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'flower' },
        { base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'fruit' }, // 4th image should be capped to 3
      ],
      language: 'en',
    });

    expect(seenUrls[0]).toContain('https://my-api.plantnet.org/v2/identify/all');
    expect(seenImagesCount[0]).toBe(3);
    expect(seenOrgans).toEqual(['auto', 'leaf', 'flower']);
    expect(out.parsePassed).toBe(true);
    expect(out.httpStatusOrCategory).toBe('200');
    expect(out.attribution).toEqual(PLANTNET_ATTRIBUTION);
    expect(out.candidates).toHaveLength(2);
    expect(out.candidates[0]).toMatchObject({
      scientificName: 'Ocimum tenuiflorum',
      family: 'Lamiaceae',
      score: 0.88,
    });
    expect(JSON.stringify(out)).not.toContain('secret-plantnet-key-12345');
  });

  it('retries ONLY HTTP 429 with backoff and succeeds if retry recovers', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    configureVisionProvidersForTests({
      plantNetApiKeyOverride: 'secret-plantnet-key-12345',
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetcher: async () => {
        calls += 1;
        if (calls < 3) {
          return mockResponse(429, { message: 'Too Many Requests' });
        }
        return mockResponse(200, {
          results: [
            {
              score: 0.84,
              species: {
                scientificNameWithoutAuthor: 'Hibiscus rosa-sinensis',
                commonNames: ['Hibiscus'],
                family: { scientificNameWithoutAuthor: 'Malvaceae' },
              },
            },
          ],
        });
      },
    });

    const provider = new PlantNetVisionProvider();
    const out = await provider.identify({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'flower' }],
      language: 'en',
    });

    expect(calls).toBe(3);
    expect(sleeps).toHaveLength(2);
    expect(out.parsePassed).toBe(true);
    expect(out.candidates[0].scientificName).toBe('Hibiscus rosa-sinensis');
  });

  it('does NOT retry HTTP 500 and returns 5xx category immediately for fallback', async () => {
    let calls = 0;
    configureVisionProvidersForTests({
      plantNetApiKeyOverride: 'secret-plantnet-key-12345',
      fetcher: async () => {
        calls += 1;
        return mockResponse(503, { error: 'Service Unavailable' });
      },
    });

    const provider = new PlantNetVisionProvider();
    const out = await provider.identify({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'auto' }],
      language: 'en',
    });

    expect(calls).toBe(1);
    expect(out.parsePassed).toBe(false);
    expect(out.httpStatusOrCategory).toBe('5xx_503');
    expect(out.errorCode).toBe('PLANTNET_5XX');
  });
});

describe('identifyPlantWithProviders Orchestrator', () => {
  it('uses Pl@ntNet primary, enriches with catalog Hindi name & photo, and sets attribution', async () => {
    const mockPrimary: VisionProvider = {
      name: 'plantnet',
      identify: vi.fn(async () => ({
        provider: 'plantnet' as const,
        providerModel: 'plantnet-v2:all',
        httpStatusOrCategory: '200',
        latencyMs: 240,
        parsePassed: true,
        attribution: PLANTNET_ATTRIBUTION,
        candidates: [
          {
            scientificName: 'Momordica charantia',
            commonNames: ['Bitter Gourd', 'Karela'],
            family: 'Cucurbitaceae',
            score: 0.89,
          },
          {
            scientificName: 'Lagenaria siceraria',
            commonNames: ['Bottle Gourd'],
            family: 'Cucurbitaceae',
            score: 0.32,
          },
        ],
      })),
    };
    const mockFallback: VisionProvider = {
      name: 'gemini',
      identify: vi.fn(),
    };

    configureVisionProvidersForTests({
      primaryProviderOverride: mockPrimary,
      fallbackProviderOverride: mockFallback,
      explainPostIdOverride: async () => ({
        explanation: 'Karela thrives in warm Indian sun with regular watering and trellis support.',
        care_tips: 'Water consistently at the base in the morning.',
        health_status: 'Looks healthy and vibrant.',
        recommended_task: 'Check soil moisture tomorrow morning.',
        backgroundHints: {
          detectedEnvironment: 'balcony' as const,
          suggestedRoom: 'Balcony',
          windowProximity: 'outdoors' as const,
          lightEstimate: 'bright_direct' as const,
          observation: 'Bright natural daylight detected near balcony railing.',
        },
      }),
    });

    const result = await identifyPlantWithProviders({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'leaf' }],
      language: 'en',
      userId: 'user-karela-1',
    });

    expect(result.providerUsed).toBe('plantnet');
    expect(result.fallbackUsed).toBe(false);
    expect(result.bothProvidersFailed).toBe(false);
    expect(result.attribution).toEqual(PLANTNET_ATTRIBUTION);
    expect(result.preselectedCandidateIndex).toBe(0);
    expect(result.candidates[0].scientificName).toBe('Momordica charantia');
    expect(result.candidates[0].hindiName).toBe('करेला');
    expect(result.candidates[0].catalogPhotoUrl).toBeTruthy();
    expect(result.candidates[0].confidenceLabel).toBe('Very likely');
    expect(result.suggestedLocation).toBe('Balcony');
    expect(mockFallback.identify).not.toHaveBeenCalled();
  });

  it('falls back to Gemini when Pl@ntNet scores are all below 0.2', async () => {
    const geminiPayload = buildSafeDefaultIdentification({
      language: 'en',
      upstreamError: { code: '', message: '' },
    });
    geminiPayload.isPlantDetected = true;
    geminiPayload.commonName = 'Money Plant';
    geminiPayload.scientificName = 'Epipremnum aureum';

    const mockPrimary: VisionProvider = {
      name: 'plantnet',
      identify: vi.fn(async () => ({
        provider: 'plantnet' as const,
        httpStatusOrCategory: '200',
        latencyMs: 180,
        parsePassed: true,
        candidates: [
          {
            scientificName: 'Epipremnum aureum',
            commonNames: ['Money Plant'],
            family: 'Araceae',
            score: 0.14,
          },
        ],
      })),
    };
    const mockFallback: VisionProvider = {
      name: 'gemini',
      identify: vi.fn(async () => ({
        provider: 'gemini' as const,
        providerModel: 'gemini-4-hydrogen',
        httpStatusOrCategory: '200',
        latencyMs: 520,
        parsePassed: true,
        geminiPayload,
        candidates: [
          {
            scientificName: 'Epipremnum aureum',
            commonNames: ['Money Plant', 'Golden Pothos'],
            family: 'Araceae',
            score: 0.86,
            reason: 'Heart-shaped variegated leaves',
          },
          {
            scientificName: 'Philodendron hederaceum',
            commonNames: ['Heartleaf Philodendron'],
            family: 'Araceae',
            score: 0.42,
          },
        ],
      })),
    };

    configureVisionProvidersForTests({
      primaryProviderOverride: mockPrimary,
      fallbackProviderOverride: mockFallback,
    });

    const result = await identifyPlantWithProviders({
      images: [{ base64: VALID_PNG_BASE64, mimeType: 'image/png', organ: 'auto' }],
      language: 'en',
      userId: 'user-pothos-1',
    });

    expect(mockFallback.identify).toHaveBeenCalledTimes(1);
    expect(result.providerUsed).toBe('gemini');
    expect(result.fallbackUsed).toBe(true);
    expect(result.attribution).toBeUndefined();
    expect(result.candidates[0].scientificName).toBe('Epipremnum aureum');
    expect(result.preselectedCandidateIndex).toBe(0);
  });

  it('falls back to Gemini on Pl@ntNet 429 or 5xx', async () => {
    const geminiPayload = buildSafeDefaultIdentification({
      language: 'en',
      upstreamError: { code: '', message: '' },
    });
    geminiPayload.isPlantDetected = true;

    const mockPrimary: VisionProvider = {
      name: 'plantnet',
      identify: vi.fn(async () => ({
        provider: 'plantnet' as const,
        httpStatusOrCategory: '429',
        latencyMs: 90,
        parsePassed: false,
        candidates: [],
        errorCode: 'PLANTNET_RATE_LIMITED',
      })),
    };
    const mockFallback: VisionProvider = {
      name: 'gemini',
      identify: vi.fn(async () => ({
        provider: 'gemini' as const,
        httpStatusOrCategory: '200',
        latencyMs: 410,
        parsePassed: true,
        geminiPayload,
        candidates: [
          {
            scientificName: 'Aloe vera',
            commonNames: ['Aloe Vera'],
            family: 'Asphodelaceae',
            score: 0.68,
          },
          {
            scientificName: 'Agave americana',
            commonNames: ['Century Plant'],
            family: 'Asparagaceae',
            score: 0.45,
          },
        ],
      })),
    };

    configureVisionProvidersForTests({
      primaryProviderOverride: mockPrimary,
      fallbackProviderOverride: mockFallback,
    });

    const result = await identifyPlantWithProviders({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'auto' }],
      language: 'en',
      userId: 'user-aloe-1',
    });

    expect(result.providerUsed).toBe('gemini');
    expect(result.fallbackUsed).toBe(true);
    // Score 0.68 < 0.75 -> must NOT preselect
    expect(result.preselectedCandidateIndex).toBeNull();
    expect(result.candidates[0].confidenceLabel).toBe('Possible');
  });

  it('returns name-search fallback and retake tips when BOTH providers fail', async () => {
    const mockPrimary: VisionProvider = {
      name: 'plantnet',
      identify: vi.fn(async () => ({
        provider: 'plantnet' as const,
        httpStatusOrCategory: '5xx_502',
        latencyMs: 120,
        parsePassed: false,
        candidates: [],
        errorCode: 'PLANTNET_5XX',
      })),
    };
    const mockFallback: VisionProvider = {
      name: 'gemini',
      identify: vi.fn(async () => ({
        provider: 'gemini' as const,
        httpStatusOrCategory: '503_TRANSIENT_UPSTREAM',
        latencyMs: 310,
        parsePassed: false,
        candidates: [],
        errorCode: 'TRANSIENT_UPSTREAM',
      })),
    };

    configureVisionProvidersForTests({
      primaryProviderOverride: mockPrimary,
      fallbackProviderOverride: mockFallback,
    });

    const result = await identifyPlantWithProviders({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'auto' }],
      language: 'en',
      userId: 'user-fail-1',
    });

    expect(result.bothProvidersFailed).toBe(true);
    expect(result.showNameSearchFallback).toBe(true);
    expect(result.providerUsed).toBe('none');
    expect(result.candidates).toEqual([]);
    expect(result.preselectedCandidateIndex).toBeNull();
    expect(result.retakeTips.length).toBeGreaterThanOrEqual(3);
  });

  it('caches repeat scans by SHA-256 image hash without hitting providers twice', async () => {
    clearOrchestratedScanCache();
    const mockPrimary: VisionProvider = {
      name: 'plantnet',
      identify: vi.fn(async () => ({
        provider: 'plantnet' as const,
        httpStatusOrCategory: '200',
        latencyMs: 150,
        parsePassed: true,
        attribution: PLANTNET_ATTRIBUTION,
        candidates: [
          {
            scientificName: 'Murraya koenigii',
            commonNames: ['Curry Leaf'],
            family: 'Rutaceae',
            score: 0.91,
          },
        ],
      })),
    };

    configureVisionProvidersForTests({
      primaryProviderOverride: mockPrimary,
      explainPostIdOverride: null,
    });

    const first = await identifyPlantWithProviders({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'leaf' }],
      language: 'en',
      userId: 'user-cache-1',
    });
    const second = await identifyPlantWithProviders({
      images: [{ base64: VALID_JPEG_BASE64, mimeType: 'image/jpeg', organ: 'leaf' }],
      language: 'en',
      userId: 'user-cache-1',
    });

    expect(mockPrimary.identify).toHaveBeenCalledTimes(1);
    expect(first.diagnostic.providerUsed).toBe('plantnet');
    expect(second.diagnostic.providerUsed).toBe('cache');
    expect(second.diagnostic.httpStatusOrCategory).toBe('CACHE_HIT');
    expect(second.candidates[0].scientificName).toBe('Murraya koenigii');
  });
});

describe('Per-User Daily Scan Cap & Last-10 Diagnostics Ring Buffer', () => {
  it('enforces default 15 scans/day per user and resets on next UTC day', () => {
    let fakeNow = Date.UTC(2026, 5, 10, 12, 0, 0);
    configureVisionProvidersForTests({ now: () => fakeNow });

    for (let i = 1; i <= DEFAULT_USER_DAILY_SCAN_LIMIT; i++) {
      const q = consumeUserDailyScanQuota('user-quota-1');
      expect(q.allowed).toBe(true);
      expect(q.currentCount).toBe(i);
    }

    const blocked = consumeUserDailyScanQuota('user-quota-1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Another user still has fresh quota
    expect(consumeUserDailyScanQuota('user-quota-2').allowed).toBe(true);

    // Next UTC day resets quota
    fakeNow = Date.UTC(2026, 5, 11, 0, 1, 0);
    const reset = consumeUserDailyScanQuota('user-quota-1');
    expect(reset.allowed).toBe(true);
    expect(reset.currentCount).toBe(1);
  });

  it('keeps only the last 10 scan diagnostics per user without image data', () => {
    for (let i = 0; i < 14; i++) {
      recordScanDiagnostic('user-diag-1', {
        imageCount: 1,
        byteSizes: [1000 + i],
        totalBytes: 1000 + i,
        mimeTypes: ['image/jpeg'],
        organs: ['leaf'],
        providerUsed: 'plantnet',
        fallbackUsed: false,
        httpStatusOrCategory: '200',
        latencyMs: 100 + i,
        parsePassed: true,
        candidateCount: 3,
        topScore: 0.85,
      });
    }

    const logs = getUserScanDiagnostics('user-diag-1');
    expect(logs).toHaveLength(10);
    expect(logs[0].totalBytes).toBe(1013); // newest first
    expect(logs[9].totalBytes).toBe(1004);
    expect(JSON.stringify(logs)).not.toContain(VALID_JPEG_BASE64);
  });
});
