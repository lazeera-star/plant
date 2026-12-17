import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const geminiMock = vi.hoisted(() => ({
  generateContent: vi.fn(),
  embedContent: vi.fn(),
}));

const supabaseCacheMock = vi.hoisted(() => ({
  lookupSupabaseCachedPlant: vi.fn(),
  persistSupabaseCareCache: vi.fn(),
}));

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: geminiMock.generateContent,
        embedContent: geminiMock.embedContent,
      };
    },
  };
});

vi.mock('../server/supabaseCache.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/supabaseCache.ts')>();
  return {
    ...actual,
    lookupSupabaseCachedPlant: supabaseCacheMock.lookupSupabaseCachedPlant,
    persistSupabaseCareCache: supabaseCacheMock.persistSupabaseCareCache,
  };
});

import {
  configureGeminiRuntimeForTests,
  extractGroundedWebSources,
  isSearchGroundingInCooldown,
  resetGeminiCircuitBreaker,
} from '../server/geminiConfig.ts';
import { researchPlantWithGemini } from '../server/gemini.ts';
import { SearchProviderService } from '../server/searchProvider.ts';
import {
  clearImageIdentificationCache,
  diagnosePlantWithVision,
  identifyPlantWithVision,
  verifyIdentificationCandidateWithSearch,
} from '../server/vision.ts';

const SAMPLE_BASE64_JPEG =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEB';

describe('Live Google Search Grounding & Vision Citation Pipeline', () => {
  const prevApiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key-1234567890';
    geminiMock.generateContent.mockReset();
    geminiMock.embedContent.mockReset();
    supabaseCacheMock.lookupSupabaseCachedPlant.mockReset().mockResolvedValue(null);
    supabaseCacheMock.persistSupabaseCareCache.mockReset().mockResolvedValue(undefined);
    clearImageIdentificationCache();
    resetGeminiCircuitBreaker();
    configureGeminiRuntimeForTests({
      sleep: async () => {},
      random: () => 0.5,
    });
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = prevApiKey;
    resetGeminiCircuitBreaker();
    configureGeminiRuntimeForTests();
  });

  it('extractGroundedWebSources handles direct URLs, Vertex redirects, groundingSupports snippets, url_citation, dedup, and SSRF filtering', () => {
    const fakeResponse = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: 'Monstera deliciosa prefers bright indirect light and watering when top soil dries.',
                annotations: [
                  {
                    type: 'url_citation',
                    url_citation: {
                      title: 'RHS Monstera Cultivation Guide',
                      url: 'https://www.rhs.org.uk/plants/monstera',
                    },
                  },
                  {
                    type: 'url_citation',
                    url_citation: {
                      title: 'Blocked Localhost SSRF',
                      url: 'http://127.0.0.1:8080/internal',
                    },
                  },
                ],
              },
            ],
          },
          groundingMetadata: {
            webSearchQueries: ['Monstera deliciosa care guide', 'Monstera watering frequency'],
            groundingChunks: [
              {
                web: {
                  uri: 'https://extension.example.edu/houseplants/monstera',
                  title: 'Extension Houseplant Guide',
                },
              },
              {
                web: {
                  uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEabc123',
                  title: 'Monstera Care — Royal Botanic Gardens',
                },
              },
              {
                web: {
                  uri: 'https://www.rhs.org.uk/plants/monstera',
                  title: 'Duplicate RHS Link',
                },
              },
              {
                web: {
                  uri: 'http://169.254.169.254/latest/meta-data',
                  title: 'Metadata SSRF Target',
                },
              },
            ],
            groundingSupports: [
              {
                segment: {
                  text: 'Allow the top 5 cm of soil to dry before watering Monstera thoroughly.',
                },
                groundingChunkIndices: [0, 1],
              },
            ],
          },
        },
      ],
    };

    const result = extractGroundedWebSources(fakeResponse, { maxSources: 6 });

    expect(result.webSearchQueries).toEqual([
      'Monstera deliciosa care guide',
      'Monstera watering frequency',
    ]);

    const urls = result.sources.map((s) => s.url);
    expect(urls).toEqual([
      'https://extension.example.edu/houseplants/monstera',
      'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEabc123',
      'https://www.rhs.org.uk/plants/monstera',
    ]);
    // Blocked unsafe SSRF URLs must never appear
    expect(urls.some((u) => u.includes('127.0.0.1') || u.includes('169.254.169.254'))).toBe(false);

    // Normal URL strips leading www. for publisher
    expect(result.sources[0].publisher).toBe('extension.example.edu');
    expect(result.sources[0].snippet).toContain('Allow the top 5 cm of soil to dry');

    // Vertex redirect extracts publisher from chunk title instead of raw vertexaisearch hostname
    expect(result.sources[1].publisher).toBe('Royal Botanic Gardens');
    expect(result.sources[1].snippet).toContain('Allow the top 5 cm of soil to dry');

    // Annotation url_citation deduplicated and preserves clean hostname
    expect(result.sources[2].publisher).toBe('rhs.org.uk');
  });

  it('diagnosePlantWithVision verifies detected plant issues with live Google Search and degrades cleanly on 429 cooldown', async () => {
    // 1. Visual diagnosis response (structured JSON)
    geminiMock.generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        isPlantDetected: true,
        issueDetected: true,
        likelyIssue: 'Spider Mites on Foliage',
        category: 'pests',
        confidence: 0.88,
        severity: 'moderate',
        affectedArea: 'Leaf undersides',
        observations: ['Fine stippling on upper leaves', 'Delicate webbing near petioles'],
        treatmentSteps: [
          {
            stepNumber: 1,
            title: 'Rinse foliage gently',
            action: 'Shower leaf undersides with lukewarm water to dislodge mites.',
            timeframe: 'Today',
          },
        ],
        scheduleAdjustment: {
          action: 'increase_pest_checks',
          newPestInspectionDays: 3,
          summary: 'Inspect undersides every 3 days for two weeks.',
        },
        summaryExplanation: 'Fine stippling and webbing indicate spider mite activity.',
      }),
    });

    // 2. Live Google Search verification for diagnosis
    geminiMock.generateContent.mockResolvedValueOnce({
      text: 'Apply diluted cold-pressed neem oil in the evening after testing one leaf and keep foliage out of harsh midday sun to prevent phytotoxicity.',
      candidates: [
        {
          groundingMetadata: {
            groundingChunks: [
              {
                web: {
                  uri: 'https://ipm.ucanr.edu/spider-mites',
                  title: 'UC IPM Spider Mite Management',
                },
              },
              {
                web: {
                  uri: 'http://127.0.0.1/local-trap',
                  title: 'Unsafe SSRF link',
                },
              },
            ],
          },
        },
      ],
    });

    const groundedDiag = await diagnosePlantWithVision({
      images: [{ base64: SAMPLE_BASE64_JPEG, mimeType: 'image/jpeg' }],
      language: 'en',
      plantContext: {
        commonName: 'Areca Palm',
        scientificName: 'Dypsis lutescens',
      },
    });

    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);
    const secondCallConfig = geminiMock.generateContent.mock.calls[1]?.[0]?.config;
    expect(secondCallConfig?.tools).toEqual([{ googleSearch: {} }]);

    expect(groundedDiag.dataSourceTier).toBe('grounded_research');
    expect(groundedDiag.sourceBadge).toBe('Verified via Google Search');
    expect(groundedDiag.searchProvider).toContain('-google-search');
    expect(groundedDiag.researchSources).toHaveLength(1);
    expect(groundedDiag.researchSources[0].url).toBe('https://ipm.ucanr.edu/spider-mites');
    expect(groundedDiag.summaryExplanation).toContain('neem oil');

    // Now test graceful degradation when Google Search grounding hits 429 quota
    geminiMock.generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        isPlantDetected: true,
        issueDetected: true,
        likelyIssue: 'Powdery Mildew',
        category: 'fungal',
        confidence: 0.84,
        severity: 'moderate',
        affectedArea: 'Upper leaves',
        observations: ['White powdery coating'],
        treatmentSteps: [
          {
            stepNumber: 1,
            title: 'Prune heavily coated leaves',
            action: 'Remove badly affected leaves and improve air circulation.',
            timeframe: 'Today',
          },
        ],
        scheduleAdjustment: {
          action: 'none',
          summary: 'Keep foliage dry while watering at soil level.',
        },
        summaryExplanation: 'White powdery patches match early powdery mildew.',
      }),
    });
    geminiMock.generateContent
      .mockRejectedValueOnce({
        status: 429,
        message: 'RESOURCE_EXHAUSTED: Search quota temporarily exhausted.',
      })
      .mockRejectedValueOnce({
        status: 429,
        message: 'RESOURCE_EXHAUSTED: Search quota temporarily exhausted.',
      });

    const fallbackDiag = await diagnosePlantWithVision({
      images: [{ base64: SAMPLE_BASE64_JPEG, mimeType: 'image/jpeg' }],
      language: 'en',
    });

    expect(fallbackDiag.isPlantDetected).toBe(true);
    expect(fallbackDiag.likelyIssue).toBe('Powdery Mildew');
    expect(fallbackDiag.dataSourceTier).toBe('general_knowledge');
    expect(fallbackDiag.researchSources).toEqual([]);
    expect(isSearchGroundingInCooldown()).toBe(true);
  });

  it('identifyPlantWithVision deep-clones cached results and verifyIdentificationCandidateWithSearch returns grounded citations', async () => {
    geminiMock.generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        isPlantDetected: true,
        identified: true,
        plant_name: 'Snake Plant',
        commonName: 'Snake Plant',
        localizedCommonName: 'Snake Plant',
        scientificName: 'Dracaena trifasciata',
        family: 'Asparagaceae',
        confidence: 0.94,
        watering_frequency_days: 14,
        explanation: 'Upright variegated sword-shaped leaves match Dracaena trifasciata.',
      }),
    });

    const first = await identifyPlantWithVision({
      images: [{ base64: SAMPLE_BASE64_JPEG, mimeType: 'image/jpeg' }],
      language: 'en',
    });
    first.researchSources.push({
      title: 'Mutated URL',
      url: 'https://mutated.example.com',
      publisher: 'mutated.example.com',
    });

    const second = await identifyPlantWithVision({
      images: [{ base64: SAMPLE_BASE64_JPEG, mimeType: 'image/jpeg' }],
      language: 'en',
    });
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(1);
    expect(second.researchSources).toEqual([]);

    geminiMock.generateContent.mockResolvedValueOnce({
      text: 'Dracaena trifasciata has stiff sword-like leaves with horizontal banding and tolerates low to bright indirect light.',
      candidates: [
        {
          groundingMetadata: {
            groundingChunks: [
              {
                web: {
                  uri: 'https://plants.ces.ncsu.edu/plants/dracaena-trifasciata',
                  title: 'NC State Extension — Dracaena trifasciata',
                },
              },
            ],
          },
        },
      ],
    });

    const verify = await verifyIdentificationCandidateWithSearch({
      commonName: 'Snake Plant',
      scientificName: 'Dracaena trifasciata',
      characteristics: ['Stiff upright variegated leaves'],
      language: 'en',
    });

    expect(verify.sources).toHaveLength(1);
    expect(verify.sources[0].publisher).toBe('plants.ces.ncsu.edu');
    expect(verify.verifiedSummary).toContain('Dracaena trifasciata');
    expect(verify.searchProvider).toContain('-google-search');
  });

  it('SearchProviderService prefers live Google Search when preferLiveSearch is true over un-cited supabase_cache and falls back safely on failure', async () => {
    const provider = new SearchProviderService();

    const uncitedSupaHit = {
      id: 'supa-uncited-1',
      commonName: 'Peace Lily',
      scientificName: 'Spathiphyllum wallisii',
      lightNeeds: 'medium' as const,
      lightDescription: 'Medium indirect light',
      waterFrequencyDays: 5,
      humidity: '50%–65%',
      temperatureRange: '18°C–27°C',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 60,
      pestInspectionDays: 14,
      toxicityToPets: 'Mildly toxic to cats and dogs.',
      petSafe: false,
      difficulty: 'easy' as const,
      indoorOutdoor: 'indoor' as const,
      imageUrl: '/images/catalog/foliage.svg',
      careSummary: 'Saved care summary.',
      source: 'supabase_cache' as const,
    };

    supabaseCacheMock.lookupSupabaseCachedPlant.mockResolvedValueOnce(uncitedSupaHit);

    // Step 3b live Google Search + Step 3c JSON extraction
    geminiMock.generateContent
      .mockResolvedValueOnce({
        text: 'Peace Lily (Spathiphyllum wallisii) prefers medium to low indirect light and evenly moist soil every 5-7 days.',
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                {
                  web: {
                    uri: 'https://hgic.clemson.edu/factsheet/peace-lily',
                    title: 'Clemson HGIC Peace Lily Care',
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          found: true,
          commonName: 'Peace Lily',
          scientificName: 'Spathiphyllum wallisii',
          family: 'Araceae',
          category: 'Indoor Foliage',
          lightNeeds: 'medium',
          lightDescription: 'Medium indirect light',
          waterFrequencyDays: 6,
          wateringGuidance: 'Water when topsoil begins to dry slightly.',
          humidity: '50%–65%',
          temperatureRange: '18°C–27°C',
          fertilizingIntervalDays: 30,
          fertilizerType: 'Balanced liquid fertilizer',
          pruningIntervalDays: 60,
          pestInspectionDays: 14,
          petSafe: false,
          toxicityToPets: 'Toxic to cats and dogs due to calcium oxalate crystals.',
          difficulty: 'easy',
          indoorOutdoor: 'indoor',
          soilType: 'Well-draining indoor potting mix',
          careSummary: 'Thrives indoors with bright to medium indirect light and consistent moisture.',
        }),
      });

    const verified = await provider.searchPlantWithFallback({
      rawQuery: 'Peace Lily Spathiphyllum',
      language: 'en',
      preferLiveSearch: true,
    });

    expect(verified.dataSourceTier).toBe('grounded_research');
    expect(verified.sources).toHaveLength(1);
    expect(verified.sources[0].url).toBe('https://hgic.clemson.edu/factsheet/peace-lily');
    expect(verified.item.waterFrequencyDays).toBe(6);

    // Next test: un-cited supabase_cache + live search failure => falls back to supaHit cleanly
    supabaseCacheMock.lookupSupabaseCachedPlant.mockResolvedValueOnce(uncitedSupaHit);
    geminiMock.generateContent.mockRejectedValueOnce({
      status: 429,
      message: 'RESOURCE_EXHAUSTED',
    });

    const degraded = await provider.searchPlantWithFallback({
      rawQuery: 'Spathiphyllum wallisii fallback test',
      language: 'en',
      preferLiveSearch: true,
    });
    expect(degraded.dataSourceTier).toBe('supabase_cache');
    expect(degraded.item.commonName).toBe('Peace Lily');
  });

  it('researchPlantWithGemini preserves groundingSupports snippets and referenceUrls', async () => {
    geminiMock.generateContent
      .mockResolvedValueOnce({
        text: 'Aloe vera thrives in bright indirect to full morning sun and needs infrequent deep watering.',
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                {
                  web: {
                    uri: 'https://extension.arizona.edu/aloe-vera-care',
                    title: 'University of Arizona Aloe Care',
                  },
                },
              ],
              groundingSupports: [
                {
                  segment: {
                    text: 'Allow soil to dry completely between deep waterings to prevent root rot.',
                  },
                  groundingChunkIndices: [0],
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          plantName: 'Aloe Vera',
          scientificName: 'Aloe barbadensis miller',
          family: 'Asphodelaceae',
          wateringIntervalDays: 14,
          wateringGuidance: 'Soak deeply and let soil dry completely between waterings.',
          sunlight: 'Bright indirect to morning sun',
          soil: 'Gritty cactus and succulent potting mix',
          fertilizingIntervalDays: 60,
          pruningIntervalDays: 90,
          pestInspectionDays: 21,
          humidity: '30%–50%',
          temperatureRange: '16°C–30°C',
          fertilizerType: 'Diluted balanced succulent fertilizer',
          petSafe: false,
          toxicityWarnings: ['Mildly toxic to cats and dogs if ingested.'],
          careSummary: 'Drought-tolerant succulent needing bright light and sharp drainage.',
        }),
      });

    const res = await researchPlantWithGemini({
      plantQuery: 'Aloe vera',
      referenceUrls: ['https://extension.arizona.edu/aloe-vera-care'],
      language: 'en',
    });

    expect(res.researchSources).toHaveLength(1);
    expect(res.researchSources[0].url).toBe('https://extension.arizona.edu/aloe-vera-care');
    expect(res.researchSources[0].extractedSummary).toContain('Allow soil to dry completely');
  });
});
