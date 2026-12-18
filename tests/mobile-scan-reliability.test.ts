import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compressImageFile,
  loadCapturedPhotosFromSession,
  MAX_OUTPUT_DIMENSION,
  MAX_OUTPUT_IMAGE_BYTES,
  saveCapturedPhotosToSession,
  type PersistedScanPhoto,
} from '../src/lib/imageUtils.ts';
import { classifyGeminiError } from '../server/geminiErrors.ts';

const geminiMock = vi.hoisted(() => ({
  generateContent: vi.fn(),
}));

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  class MockGoogleGenAI {
    models = {
      generateContent: geminiMock.generateContent,
    };
  }
  return {
    ...actual,
    GoogleGenAI: MockGoogleGenAI,
  };
});

import {
  callGemini,
  clearGeminiFailureLogsForTests,
  configureGeminiRuntimeForTests,
  GEMINI_MODELS,
  getRecentGeminiFailureLogs,
  resetGeminiCircuitBreaker,
  resolveThinkingConfigForModel,
} from '../server/geminiConfig.ts';

describe('Mobile Photo Resize Utility (compressImageFile)', () => {
  const origDocument = globalThis.document;
  const origCreateImageBitmap = globalThis.createImageBitmap;
  const origURL = globalThis.URL;

  afterEach(() => {
    globalThis.document = origDocument;
    globalThis.createImageBitmap = origCreateImageBitmap;
    globalThis.URL = origURL;
    vi.restoreAllMocks();
  });

  it('resizes a large 4000x3000 photo via createImageBitmap to <= 1024px and < 500KB without drawing full-res to canvas', async () => {
    const bitmapCalls: Array<{ opts?: ImageBitmapOptions }> = [];
    const canvasDims: Array<{ w: number; h: number }> = [];
    const sampleSmallJpegBase64 = Buffer.alloc(18_000, 0xaa).toString('base64');

    globalThis.createImageBitmap = vi.fn(async (_src: ImageBitmapSource, opts?: ImageBitmapOptions) => {
      bitmapCalls.push({ opts });
      if (opts && typeof opts.resizeWidth === 'number' && typeof opts.resizeHeight === 'number') {
        return {
          width: opts.resizeWidth,
          height: opts.resizeHeight,
          close: vi.fn(),
        } as unknown as ImageBitmap;
      }
      return {
        width: 4000,
        height: 3000,
        close: vi.fn(),
      } as unknown as ImageBitmap;
    }) as unknown as typeof createImageBitmap;

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: (_img: unknown, _x: number, _y: number, w: number, h: number) => {
          canvasDims.push({ w, h });
        },
        getImageData: () => ({
          data: new Uint8ClampedArray([120, 180, 90, 255]),
        }),
      }),
      toDataURL: () => `data:image/jpeg;base64,${sampleSmallJpegBase64}`,
    };

    globalThis.document = {
      createElement: (tag: string) => (tag === 'canvas' ? fakeCanvas : {}),
    } as unknown as Document;

    const largePhoto = new File([new Uint8Array(2 * 1024 * 1024)], 'phone-shot.jpg', {
      type: 'image/jpeg',
    });

    const result = await compressImageFile(largePhoto);

    expect(result.width).toBeLessThanOrEqual(MAX_OUTPUT_DIMENSION);
    expect(result.height).toBeLessThanOrEqual(MAX_OUTPUT_DIMENSION);
    expect(result.width).toBe(1024);
    expect(result.height).toBe(768);
    expect(result.bytes).toBeLessThan(MAX_OUTPUT_IMAGE_BYTES);
    expect(result.mimeType).toBe('image/jpeg');
    expect(bitmapCalls[1]?.opts).toMatchObject({
      resizeWidth: 1024,
      resizeHeight: 768,
      imageOrientation: 'from-image',
    });
    // Canvas was never given full 4000x3000 dimensions
    expect(canvasDims.every((d) => d.w <= 1024 && d.h <= 1024)).toBe(true);
  });

  it('rejects files over 30MB and images over 50 megapixels with friendly messages', async () => {
    const hugeFile = {
      name: 'huge.jpg',
      type: 'image/jpeg',
      size: 31 * 1024 * 1024,
    } as unknown as File;

    await expect(compressImageFile(hugeFile)).rejects.toThrow(/30MB/i);

    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 10000,
      height: 6000, // 60 MP
      close: vi.fn(),
    })) as unknown as typeof createImageBitmap;

    const fiftyPlusMpFile = new File([new Uint8Array(1024)], 'ultra-res.jpg', {
      type: 'image/jpeg',
    });
    await expect(compressImageFile(fiftyPlusMpFile)).rejects.toThrow(/50 megapixels/i);
  });

  it('asks the user for a JPEG when a HEIC photo cannot be decoded', async () => {
    globalThis.createImageBitmap = vi.fn(async () => {
      throw new Error('Unsupported HEIC');
    }) as unknown as typeof createImageBitmap;

    const origImage = globalThis.Image;
    class FailingImage {
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    globalThis.Image = FailingImage as unknown as typeof Image;
    globalThis.URL = {
      ...origURL,
      createObjectURL: () => 'blob:heic-test',
      revokeObjectURL: () => undefined,
    } as unknown as typeof URL;

    try {
      const heicFile = new File([new Uint8Array(1024)], 'IMG_0042.HEIC', {
        type: 'image/heic',
      });
      await expect(compressImageFile(heicFile)).rejects.toThrow(/HEIC.*JPEG/i);
    } finally {
      globalThis.Image = origImage;
    }
  });
});

describe('Captured Photo sessionStorage Reload Persistence', () => {
  it('restores captured photos from sessionStorage across a simulated page reload (capped at 2)', () => {
    const backing = new Map<string, string>();
    const mockSessionStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      clear: () => backing.clear(),
      key: () => null,
      length: 0,
    } as unknown as Storage;

    const fakeBase64 = Buffer.from('mock-plant-jpeg-bytes-123456').toString('base64');
    const photos: PersistedScanPhoto[] = [
      {
        id: 'photo-1',
        dataUrl: `data:image/jpeg;base64,${fakeBase64}`,
        base64: fakeBase64,
        mimeType: 'image/jpeg',
        bytes: 28,
        width: 1024,
        height: 768,
        organ: 'leaf',
      },
      {
        id: 'photo-2',
        dataUrl: `data:image/jpeg;base64,${fakeBase64}`,
        base64: fakeBase64,
        mimeType: 'image/jpeg',
        bytes: 28,
        width: 800,
        height: 600,
        organ: 'flower',
      },
    ];

    saveCapturedPhotosToSession(photos, mockSessionStorage);

    // Simulate reload: read back fresh from the same sessionStorage instance
    const restored = loadCapturedPhotosFromSession(mockSessionStorage);
    expect(restored).toHaveLength(2);
    expect(restored[0].id).toBe('photo-1');
    expect(restored[0].organ).toBe('leaf');
    expect(restored[1].id).toBe('photo-2');
    expect(restored[1].organ).toBe('flower');
  });
});

describe('Gemini Wrapper Fallback, Thinking Config, & Structured Failure Logging', () => {
  const origEnv = { ...process.env };
  let fakeNow = 1_750_000_000_000;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-mobile-scan-gemini-key';
    fakeNow = 1_750_000_000_000;
    geminiMock.generateContent.mockReset();
    resetGeminiCircuitBreaker();
    clearGeminiFailureLogsForTests();
    configureGeminiRuntimeForTests({
      sleep: async (ms: number) => {
        fakeNow += ms;
      },
      random: () => 0.5,
      now: () => fakeNow,
    });
  });

  afterEach(() => {
    process.env = { ...origEnv };
    geminiMock.generateContent.mockReset();
    resetGeminiCircuitBreaker();
    clearGeminiFailureLogsForTests();
    configureGeminiRuntimeForTests();
  });

  it('classifies timeouts as TIMEOUT instead of NETWORK_ERROR', () => {
    const timeoutErr = new Error('Gemini 3a_vision_identify timed out after 30000ms');
    timeoutErr.name = 'TimeoutError';
    expect(classifyGeminiError(timeoutErr).code).toBe('TIMEOUT');

    const abortErr = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    expect(classifyGeminiError(abortErr).code).toBe('TIMEOUT');

    const netErr = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNRESET' },
    });
    expect(classifyGeminiError(netErr).code).toBe('NETWORK_ERROR');
  });

  it('never sends thinkingBudget or minimal to gemini-4-hydrogen, and allows minimal only on gemini-3.5-flash-lite', () => {
    const hydrogen = resolveThinkingConfigForModel(
      GEMINI_MODELS.primary,
      { thinkingConfig: { thinkingBudget: 512, thinking_budget: 256, thinkingLevel: 'minimal' } },
      { 'gemini-4-hydrogen': 'minimal' },
    );
    const tcHydrogen = hydrogen.config.thinkingConfig as Record<string, unknown>;
    expect(tcHydrogen.thinkingLevel).toBe('low');
    expect(tcHydrogen.thinkingBudget).toBeUndefined();
    expect(tcHydrogen.thinking_budget).toBeUndefined();

    const flashLite = resolveThinkingConfigForModel(
      GEMINI_MODELS.flashLite,
      {},
      { 'gemini-4-hydrogen': 'low', 'gemini-3.5-flash-lite': 'minimal' },
    );
    expect((flashLite.config.thinkingConfig as Record<string, unknown>).thinkingLevel).toBe('minimal');
  });

  it('falls back to gemini-3.5-flash-lite on a mocked network error and records safe diagnostic metadata without image data', async () => {
    const networkFailure = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNRESET' },
    });
    geminiMock.generateContent
      .mockImplementationOnce(async () => {
        fakeNow += 420;
        throw networkFailure;
      })
      .mockResolvedValueOnce({ text: '{"commonName":"Tulsi","scientificName":"Ocimum tenuiflorum"}' });

    const secretBase64Payload = 'SECRET_BASE64_IMAGE_CONTENT_NEVER_LOGGED_1234567890';
    const result = await callGemini({
      step: '3a_vision_identify',
      mode: 'multimodal',
      maxRetries: 1,
      perAttemptTimeoutMs: 30_000,
      deadlineMs: 65_000,
      thinkingLevelByModel: {
        'gemini-4-hydrogen': 'low',
        'gemini-3.5-flash-lite': 'minimal',
      },
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: secretBase64Payload } },
            { text: 'Identify this plant' },
          ],
        },
      ],
    });

    expect(result.model).toBe(GEMINI_MODELS.flashLite);
    expect(result.usedFallbackModel).toBe(true);
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);

    const firstCall = geminiMock.generateContent.mock.calls[0]?.[0] as {
      model: string;
      config: { thinkingConfig?: Record<string, unknown> };
    };
    const secondCall = geminiMock.generateContent.mock.calls[1]?.[0] as {
      model: string;
      config: { thinkingConfig?: Record<string, unknown> };
    };
    expect(firstCall.model).toBe('gemini-4-hydrogen');
    expect(firstCall.config.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(secondCall.model).toBe('gemini-3.5-flash-lite');
    expect(secondCall.config.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });

    const failureLogs = getRecentGeminiFailureLogs();
    expect(failureLogs).toHaveLength(1);
    expect(failureLogs[0]).toMatchObject({
      model: 'gemini-4-hydrogen',
      step: '3a_vision_identify',
      code: 'NETWORK_ERROR',
      errorName: 'TypeError',
      errorCauseCode: 'ECONNRESET',
      elapsedMs: 420,
      thinkingSetting: 'level:low',
    });
    expect(failureLogs[0].requestBodyBytes).toBeGreaterThan(secretBase64Payload.length);
    expect(JSON.stringify(failureLogs)).not.toContain(secretBase64Payload);
  });
});
