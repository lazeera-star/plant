import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import { GEMINI_MODEL, GEMINI_MODELS } from '../server/geminiConfig.ts';
import {
  clearServerPlantImageCache,
  isAcceptableWikimediaImageUrl,
  resolvePlantImageServer,
} from '../server/plantImages.ts';
import {
  getDisplayCommonName,
  getPlainLanguageCareGuide,
  getScientificDetailsExplanation,
} from '../src/lib/botanicalPlainLanguage.ts';

afterEach(() => {
  clearServerPlantImageCache();
  vi.restoreAllMocks();
});

describe('Free-Tier Gemini model configuration', () => {
  it('uses ONLY active Free-Tier eligible Gemini models (gemini-4-hydrogen primary, gemini-3.5-flash-lite fallback)', () => {
    expect(GEMINI_MODEL).toBe('gemini-4-hydrogen');
    expect(GEMINI_MODELS.primary).toBe('gemini-4-hydrogen');
    expect(GEMINI_MODELS.flashLite).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_MODELS.multimodalChain).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    expect(GEMINI_MODELS.textOnlyChain).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  });
});

describe('resolvePlantImageServer priority and filtering', () => {
  it('prioritizes user captured/uploaded photo first', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await resolvePlantImageServer({
      commonName: 'Snake Plant',
      scientificName: 'Dracaena trifasciata',
      userPhotoUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD',
    });

    expect(result.source).toBe('user_photo');
    expect(result.imageUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uses curated local studio photo for popular houseplants before hitting external APIs', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await resolvePlantImageServer({
      commonName: 'Money Plant',
      scientificName: 'Epipremnum aureum',
    });

    expect(result.source).toBe('curated');
    expect(result.imageUrl).toContain('plant_golden_pothos');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('queries Wikipedia REST API by scientific name first and returns valid JPEG thumbnail', async () => {
    const calledUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('/api/rest_v1/page/summary/Calathea_orbifolia')) {
        return new Response(
          JSON.stringify({
            title: 'Calathea orbifolia',
            thumbnail: {
              source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Calathea_orbifolia.jpg/640px-Calathea_orbifolia.jpg',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('', { status: 404 });
    });

    const result = await resolvePlantImageServer({
      commonName: 'Prayer Plant Orbifolia',
      scientificName: 'Calathea orbifolia',
      category: 'Aroid & Tropical',
    });

    expect(result.source).toBe('wikipedia');
    expect(result.imageUrl).toContain('Calathea_orbifolia.jpg');
    expect(calledUrls[0]).toContain('/api/rest_v1/page/summary/Calathea_orbifolia');
  });

  it('filters out SVG/icon/map results and falls back to Wikimedia Commons search', async () => {
    expect(
      isAcceptableWikimediaImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/a1/Plant_icon.svg'),
    ).toBe(false);
    expect(
      isAcceptableWikimediaImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/a1/India_range_map.png'),
    ).toBe(false);
    expect(
      isAcceptableWikimediaImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/a1/Adenium_obesum_flower.jpg'),
    ).toBe(true);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/rest_v1/page/summary/')) {
        // Return an SVG icon that must be rejected
        return new Response(
          JSON.stringify({
            title: 'Desert Rose',
            thumbnail: { source: 'https://upload.wikimedia.org/wikipedia/commons/1/11/Disambig_icon.svg' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('commons.wikimedia.org/w/api.php') && url.includes('list=search')) {
        return new Response(
          JSON.stringify({
            query: {
              search: [
                { title: 'File:Adenium_map.svg' },
                { title: 'File:Adenium_obesum_bloom.jpg' },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('commons.wikimedia.org/w/api.php') && url.includes('prop=imageinfo')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                '101': {
                  title: 'File:Adenium_obesum_bloom.jpg',
                  imageinfo: [
                    {
                      thumburl:
                        'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Adenium_obesum_bloom.jpg/640px-Adenium_obesum_bloom.jpg',
                    },
                  ],
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('', { status: 404 });
    });

    const result = await resolvePlantImageServer({
      commonName: 'Desert Rose',
      scientificName: 'Adenium obesum',
      category: 'Flowering',
    });

    expect(result.source).toBe('wikimedia_commons');
    expect(result.imageUrl).toContain('Adenium_obesum_bloom.jpg');
  });

  it('returns category SVG fallback cleanly when external networks fail', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network offline'));

    const result = await resolvePlantImageServer({
      commonName: 'Mystery Desert Cactus',
      scientificName: 'Echinopsis unknownus',
      category: 'Succulent & Cactus',
    });

    expect(result.source).toBe('botanical_svg');
    expect(result.imageUrl).toBe('/images/catalog/succulent.svg');
  });
});

describe('GET /api/plants/image route', () => {
  it('requires login, returns curated image JSON when authenticated, and validates missing query with 400 JSON', async () => {
    const origUrl = process.env.SUPABASE_URL;
    const origKey = process.env.SUPABASE_ANON_KEY;
    process.env.SUPABASE_URL = 'https://test-project.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'test-anon-key';

    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://test-project.supabase.co/auth/v1/user') {
        return new Response(
          JSON.stringify({ id: 'user-img-1', email: 'gardener@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return realFetch(input, init);
    });

    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const unauthResp = await realFetch(
        `http://127.0.0.1:${port}/api/plants/image?commonName=Snake+Plant`,
      );
      expect(unauthResp.status).toBe(401);

      const okResp = await realFetch(
        `http://127.0.0.1:${port}/api/plants/image?commonName=Snake+Plant&scientificName=Dracaena+trifasciata`,
        { headers: { Authorization: 'Bearer valid-plant-image-token' } },
      );
      expect(okResp.status).toBe(200);
      expect(okResp.headers.get('content-type')).toContain('application/json');
      const okJson = (await okResp.json()) as { ok: boolean; data?: { imageUrl: string; source: string } };
      expect(okJson.ok).toBe(true);
      expect(okJson.data?.source).toBe('curated');
      expect(okJson.data?.imageUrl).toContain('plant_snake_plant');

      const badResp = await realFetch(`http://127.0.0.1:${port}/api/plants/image`, {
        headers: { Authorization: 'Bearer valid-plant-image-token' },
      });
      expect(badResp.status).toBe(400);
      const badJson = (await badResp.json()) as { ok: boolean; error?: { code: string } };
      expect(badJson.ok).toBe(false);
      expect(badJson.error?.code).toBe('INVALID_QUERY');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (origUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = origUrl;
      if (origKey === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = origKey;
    }
  });
});

describe('Common Name First & Beginner Plain-Language Care Guides (EN & HI)', () => {
  it('always surfaces everyday Common Name first and strips parenthetical Latin suffixes', () => {
    expect(getDisplayCommonName('Money Plant (Epipremnum aureum)', 'Epipremnum aureum', 'en')).toBe(
      'Money Plant',
    );
    expect(getDisplayCommonName('Dracaena trifasciata', 'Dracaena trifasciata', 'en')).toBe('Snake Plant');
    expect(getDisplayCommonName('Dracaena trifasciata', 'Dracaena trifasciata', 'hi')).toBe(
      'स्नेक प्लांट (मदर-इन-लॉज़ टंग)',
    );
    expect(getDisplayCommonName('Ocimum tenuiflorum', 'Ocimum tenuiflorum', 'hi')).toBe('तुलसी');
  });

  it('explains scientific name, family, and origin in beginner-friendly English and Hindi', () => {
    const enDetails = getScientificDetailsExplanation({
      commonName: 'Peace Lily',
      scientificName: 'Spathiphyllum wallisii',
      family: 'Araceae',
      language: 'en',
    });
    expect(enDetails.scientificName).toBe('Spathiphyllum wallisii');
    expect(enDetails.familyLabel.toLowerCase()).toContain('arum');
    expect(enDetails.originLabel.toLowerCase()).toContain('colombia');
    expect(enDetails.nameMeaning.length).toBeGreaterThan(20);

    const hiDetails = getScientificDetailsExplanation({
      commonName: 'तुलसी',
      scientificName: 'Ocimum tenuiflorum',
      family: 'Lamiaceae',
      language: 'hi',
    });
    expect(hiDetails.scientificName).toBe('Ocimum tenuiflorum');
    expect(hiDetails.familyLabel).toContain('पुदीना');
    expect(hiDetails.originLabel).toContain('भारतीय');
  });

  it('produces plain-language watering, light, soil, and troubleshooting guides in EN and HI', () => {
    const enGuide = getPlainLanguageCareGuide({
      commonName: 'Snake Plant',
      wateringDays: 14,
      sunlight: 'Low to bright indirect light',
      language: 'en',
    });
    expect(enGuide.watering.toLowerCase()).toContain('14 days');
    expect(enGuide.troubleshooting.toLowerCase()).toContain('yellow');

    const hiGuide = getPlainLanguageCareGuide({
      commonName: 'तुलसी',
      wateringDays: 2,
      sunlight: 'Full direct sunlight',
      language: 'hi',
    });
    expect(hiGuide.watering).toContain('2');
    expect(hiGuide.light).toContain('धूप');
    expect(hiGuide.soil).toContain('मिट्टी');
  });
});
