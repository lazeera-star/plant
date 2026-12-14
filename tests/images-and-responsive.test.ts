import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backfillCatalogImages } from '../scripts/fetch-plant-images.ts';
import {
  extractWikimediaFileTitleFromUrl,
  fetchCommonsBatchMetadata,
  isAcceptableWikimediaImageUrl,
  resolvePlantImageServer,
} from '../server/plantImages.ts';
import { securityHeadersMiddleware } from '../server/security.ts';
import { BotanicalFallbackIllustration, PlantImage } from '../src/components/PlantImage.tsx';
import { PlantCatalogBrowser } from '../src/components/PlantCatalogBrowser.tsx';
import { PlantProfileView } from '../src/components/PlantProfileView.tsx';
import { PLANTS_CATALOG_SEED } from '../src/data/plantsCatalogSeed.ts';
import i18n from '../src/i18n/index.ts';
import {
  clearClientPlantImageCache,
  getImmediatePlantImage,
  isUsablePhotoUrl,
  lookupBackfilledCatalogImage,
  resolvePlantImage,
} from '../src/lib/plantImageResolver.ts';
import type { Plant, PlantCatalogItem } from '../src/types.ts';

afterEach(() => {
  clearClientPlantImageCache();
  vi.restoreAllMocks();
});

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(ROOT, relPath), 'utf8');
}

describe('Unified <PlantImage> cascade, attributes, & Wikimedia attribution', () => {
  it('follows strict priority: userPhotoUrl -> catalogImageUrl -> curated/Wikipedia/Commons -> botanical SVG', async () => {
    // 1. User's own scan photo always wins
    const tier1 = await resolvePlantImage(
      'Desert Rose',
      'Adenium obesum',
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAA==',
      { catalogImageUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c1/Adenium.jpg', skipServer: true },
    );
    expect(tier1.source).toBe('user_photo');
    expect(tier1.imageUrl.startsWith('data:image/jpeg;base64,')).toBe(true);

    // 2. When user photo is excluded via onError fallback, cascades to catalogImageUrl
    const tier2 = await resolvePlantImage(
      'Desert Rose',
      'Adenium obesum',
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAA==',
      {
        catalogImageUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c1/Adenium.jpg',
        excludeUrls: ['data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAA=='],
        skipServer: true,
      },
    );
    expect(tier2.source).toBe('catalog_url');
    expect(tier2.imageUrl).toBe('https://upload.wikimedia.org/wikipedia/commons/c/c1/Adenium.jpg');

    // 3. When both user photo & catalog URL are excluded for a non-curated custom plant, falls back to Wikipedia/Commons
    const mockedFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('/api/rest_v1/page/summary/Rare_Endemic_Fern')) {
        return new Response(
          JSON.stringify({
            title: 'Rare Endemic Fern',
            content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Rare_Endemic_Fern' } },
            thumbnail: {
              source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1a/Rare_Endemic_Fern.jpg/640px-Rare_Endemic_Fern.jpg',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('', { status: 404 });
    });

    const tier3 = await resolvePlantImage(
      'Rare Endemic Fern',
      'Rare Endemic Fern',
      'https://broken.example.com/scan.jpg',
      {
        catalogImageUrl: 'https://broken.example.com/catalog.jpg',
        excludeUrls: [
          'https://broken.example.com/scan.jpg',
          'https://broken.example.com/catalog.jpg',
        ],
        skipServer: true,
        fetcher: mockedFetch,
      },
    );
    expect(tier3.source).toBe('wikipedia');
    expect(tier3.imageUrl).toContain('thumb.wikimedia.org');

    // 4. When Wikipedia/Commons also fail or are excluded, cascades cleanly to botanical_svg
    const tier4 = await resolvePlantImage(
      'Completely Unknown Hybrid',
      'Hybrida incognita',
      undefined,
      {
        category: 'Succulent & Cactus',
        skipServer: true,
        fetcher: vi.fn(async () => new Response('', { status: 404 })),
      },
    );
    expect(tier4.source).toBe('botanical_svg');
    expect(tier4.imageUrl).toBe('/images/catalog/succulent.svg');
  });

  it('accepts thumb.wikimedia.org URLs and blocks SVG icons while permitting botanical names like orange and maple', () => {
    expect(
      isAcceptableWikimediaImageUrl(
        'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/25/Citrus_sinensis.jpg/640px-Citrus_sinensis.jpg',
      ),
    ).toBe(true);
    expect(
      isAcceptableWikimediaImageUrl(
        'https://upload.wikimedia.org/wikipedia/commons/3/34/Orange_blossom_branch.jpg',
      ),
    ).toBe(true);
    expect(
      isAcceptableWikimediaImageUrl(
        'https://upload.wikimedia.org/wikipedia/commons/5/55/Maple_leaf_canopy.jpg',
      ),
    ).toBe(true);
    expect(
      isAcceptableWikimediaImageUrl(
        'https://upload.wikimedia.org/wikipedia/commons/a/a1/Wiki_plant_icon.svg',
      ),
    ).toBe(false);
    expect(
      isAcceptableWikimediaImageUrl(
        'https://upload.wikimedia.org/wikipedia/commons/a/a1/Range_map_ficus.png',
      ),
    ).toBe(false);
  });

  it('extracts Wikimedia file title and batch-fetches Commons author + license metadata', async () => {
    const sampleUrl =
      'https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/Rosa_chinensis_flower.jpg/640px-Rosa_chinensis_flower.jpg';
    const fileTitle = extractWikimediaFileTitleFromUrl(sampleUrl);
    expect(fileTitle).toBe('File:Rosa chinensis flower.jpg');

    const mockFetcher = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              '42': {
                title: 'File:Rosa chinensis flower.jpg',
                imageinfo: [
                  {
                    descriptionurl: 'https://commons.wikimedia.org/wiki/File:Rosa_chinensis_flower.jpg',
                    extmetadata: {
                      Artist: { value: '<a href="https://commons.wikimedia.org">Botanist Jane</a>' },
                      LicenseShortName: { value: 'CC BY-SA 4.0' },
                      LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0/' },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const meta = await fetchCommonsBatchMetadata([fileTitle!], mockFetcher);
    expect(meta['File:Rosa chinensis flower.jpg']?.author).toBe('Botanist Jane');
    expect(meta['File:Rosa chinensis flower.jpg']?.license).toBe('CC BY-SA 4.0');
    expect(meta['File:Rosa chinensis flower.jpg']?.attribution).toContain('Photo by Botanist Jane');
  });

  it('renders <PlantImage> with lazy loading, fixed aspect ratio, skeleton placeholder, and alt text', () => {
    const htmlWithCatalog = renderToStaticMarkup(
      React.createElement(PlantImage, {
        commonName: 'Aloe Vera',
        scientificName: 'Aloe barbadensis miller',
        catalogImageUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/b5/Aloe_vera.jpg',
        alt: 'Aloe Vera succulent photograph',
        aspectClassName: 'aspect-[4/3]',
      }),
    );

    expect(htmlWithCatalog).toContain('loading="lazy"');
    expect(htmlWithCatalog).toContain('aspect-[4/3]');
    expect(htmlWithCatalog).toContain('data-testid="plant-image-skeleton"');
    expect(htmlWithCatalog).toContain('alt="Aloe Vera succulent photograph"');

    // Also verifies synchronous getImmediatePlantImage priority order
    const imm = getImmediatePlantImage(
      'Aloe Vera',
      'Aloe barbadensis miller',
      'https://example.com/user-scan.jpg',
      'https://example.com/catalog.jpg',
    );
    expect(imm?.source).toBe('user_photo');

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(BotanicalFallbackIllustration, {
        variant: 'succulent',
        label: 'Succulent plant illustration',
      }),
    );
    expect(fallbackHtml).toContain('data-testid="plant-image-fallback-svg"');
    expect(fallbackHtml).toContain('aria-label="Succulent plant illustration"');
  });

  it('displays photo author and license attribution on PlantProfileView and includes attribution markup in PlantCatalogBrowser', () => {
    const samplePlant: Plant = {
      id: 'pl-attr-1',
      ownerId: 'u-1',
      commonName: 'Desert Rose',
      scientificName: 'Adenium obesum',
      confirmedLocation: 'Balcony',
      indoorOutdoor: 'outdoor',
      growthStage: 'mature',
      createdAt: '2026-12-01T00:00:00Z',
      photoDataUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Adenium_obesum.jpg',
      imageAuthor: 'Jane Botanist',
      imageLicense: 'CC BY-SA 4.0',
      imageAttribution: 'Photo by Jane Botanist · CC BY-SA 4.0',
      imageAttributionUrl: 'https://commons.wikimedia.org/wiki/File:Adenium_obesum.jpg',
    };

    const sampleProfile = {
      ownerId: 'u-1',
      plantId: 'pl-attr-1',
      wateringIntervalDays: 5,
      sunlight: 'Full direct sunlight',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 90,
      pestInspectionDays: 14,
    };

    const profileHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(PlantProfileView, {
          plant: samplePlant,
          profile: sampleProfile,
          tasks: [],
          healthEntries: [],
          language: 'en',
          onBack: () => {},
          onUpdateProfile: async () => {},
          onRefreshResearch: async () => {},
          onDeletePlant: async () => {},
          onAddHealthEntry: async () => {},
          onToggleHealthResolved: async () => {},
          onDeleteHealthEntry: async () => {},
          onCompleteTask: async () => {},
        }),
      ),
    );

    expect(profileHtml).toContain('data-testid="plant-photo-attribution"');
    expect(profileHtml).toContain('Photo by Jane Botanist');
    expect(profileHtml).toContain('CC BY-SA 4.0');

    const catalogItem: PlantCatalogItem = {
      id: 'cat-attr-1',
      commonName: 'Desert Rose',
      scientificName: 'Adenium obesum',
      category: 'Flowering',
      lightNeeds: 'bright_direct',
      lightDescription: 'Full direct sunlight',
      waterFrequencyDays: 5,
      humidity: 'Low',
      temperatureRange: '20-38°C',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 90,
      toxicityToPets: 'Toxic if ingested',
      petSafe: false,
      difficulty: 'moderate',
      indoorOutdoor: 'outdoor',
      imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Adenium_obesum.jpg',
      imageAuthor: 'Jane Botanist',
      imageLicense: 'CC BY-SA 4.0',
      imageAttribution: 'Photo by Jane Botanist · CC BY-SA 4.0',
      imageAttributionUrl: 'https://commons.wikimedia.org/wiki/File:Adenium_obesum.jpg',
      careSummary: 'Bright sculptural blooms for sunny balconies.',
      source: 'seed',
    };

    const catalogHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(PlantCatalogBrowser, {
          language: 'en',
          catalogItems: [catalogItem],
          liveSearchBusy: false,
          liveSearchError: null,
          onClearSearchError: () => {},
          onSearchCatalog: async () => ({ item: catalogItem, cached: true }),
          onAddMultiplePlants: async () => [],
          onDone: () => {},
          onBack: () => {},
        }),
      ),
    );

    expect(catalogHtml).toContain('Desert Rose');
    expect(catalogHtml).toContain('loading="lazy"');
    expect(catalogHtml).toContain('aspect-[4/3]');
    expect(readProjectFile('src/components/PlantCatalogBrowser.tsx')).toContain(
      'data-testid="catalog-photo-attribution"',
    );
  });
});

describe('Backfill manifest coverage, script, & CSP security', () => {
  it('backfills catalog plants via Wikipedia/Commons with rate-limiting and reports exact remaining missing count', async () => {
    // Verify live seeded catalog + committed backfill manifest coverage
    const total = PLANTS_CATALOG_SEED.length;
    expect(total).toBeGreaterThanOrEqual(230);

    const missingInSeed = PLANTS_CATALOG_SEED.filter((item) => {
      const hasSeedUrl = isUsablePhotoUrl(item.imageUrl);
      const imm = getImmediatePlantImage(item.commonName, item.scientificName, undefined, item.imageUrl);
      return !hasSeedUrl && (!imm || imm.source === 'botanical_svg');
    });

    // At most 2 obscure cultivars out of 237 remain without a Wikimedia/curated photo
    expect(missingInSeed.length).toBeLessThanOrEqual(2);
    expect(lookupBackfilledCatalogImage('Strawberry', 'Fragaria ananassa')?.imageUrl).toContain(
      'wikimedia.org',
    );

    // Exercise backfillCatalogImages helper in dryRun mode with mocked Wikipedia + 429 retry
    let attempts = 0;
    const mockFetcher = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('Test_fern')) {
        attempts += 1;
        if (attempts === 1) {
          return new Response('', { status: 429, headers: { 'Retry-After': '0' } });
        }
        return new Response(
          JSON.stringify({
            title: 'Test fern',
            thumbnail: {
              source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Test_fern.jpg/640px-Test_fern.jpg',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('', { status: 404 });
    });

    const sampleItems: PlantCatalogItem[] = [
      {
        id: 't1',
        commonName: 'Test Fern',
        scientificName: 'Test fern',
        category: 'Fern',
        lightNeeds: 'medium',
        lightDescription: 'Indirect light',
        waterFrequencyDays: 3,
        humidity: 'High',
        temperatureRange: '18-26°C',
        fertilizingIntervalDays: 30,
        pruningIntervalDays: 60,
        toxicityToPets: 'Non-toxic',
        petSafe: true,
        difficulty: 'easy',
        indoorOutdoor: 'indoor',
        imageUrl: '/images/catalog/fern_palm.svg',
        careSummary: 'Test fern',
        source: 'seed',
      },
      {
        id: 't2',
        commonName: 'Unknown Plant',
        scientificName: 'Unknownus bogus',
        category: 'Indoor',
        lightNeeds: 'medium',
        lightDescription: 'Indirect light',
        waterFrequencyDays: 5,
        humidity: 'Medium',
        temperatureRange: '18-28°C',
        fertilizingIntervalDays: 30,
        pruningIntervalDays: 60,
        toxicityToPets: 'Non-toxic',
        petSafe: true,
        difficulty: 'easy',
        indoorOutdoor: 'indoor',
        imageUrl: '/images/catalog/foliage.svg',
        careSummary: 'Missing image specimen',
        source: 'seed',
      },
    ];

    const result = await backfillCatalogImages({
      items: sampleItems,
      manifestPath: path.resolve(ROOT, 'tests/.tmp-nonexistent-manifest.json'),
      fetcher: mockFetcher,
      minIntervalMs: 0,
      forceRefresh: true,
      dryRun: true,
    });

    expect(result.summary.totalCatalog).toBe(2);
    expect(result.summary.newlyBackfilled).toBe(1);
    expect(result.summary.stillMissingCount).toBe(1);
    expect(result.summary.stillMissingNames[0]).toContain('Unknown Plant');
    expect(attempts).toBe(2);
  });

  it('serves CSP img-src allowing upload.wikimedia.org and thumb.wikimedia.org', () => {
    const headers: Record<string, string> = {};
    const resMock = {
      setHeader(name: string, val: string) {
        headers[name] = val;
      },
    } as unknown as Parameters<typeof securityHeadersMiddleware>[1];

    const next = vi.fn();
    securityHeadersMiddleware({} as Parameters<typeof securityHeadersMiddleware>[0], resMock, next);

    expect(next).toHaveBeenCalledOnce();
    expect(headers['Content-Security-Policy']).toContain('https://upload.wikimedia.org');
    expect(headers['Content-Security-Policy']).toContain('https://thumb.wikimedia.org');

    const swSource = readProjectFile('src/sw.ts');
    expect(swSource).toContain('upload.wikimedia.org');
    expect(swSource).toContain('thumb.wikimedia.org');
  });

  it('uses <PlantImage> everywhere instead of raw plant <img> tags', () => {
    const filesUsingPlantImage = [
      'src/components/DailyPlannerView.tsx',
      'src/components/PostageStampPlantCard.tsx',
      'src/components/CalendarView.tsx',
      'src/components/DashboardView.tsx',
      'src/components/PlantProfileView.tsx',
      'src/components/PlantCatalogBrowser.tsx',
      'src/components/IdentifyPlantView.tsx',
    ];

    for (const file of filesUsingPlantImage) {
      const content = readProjectFile(file);
      expect(content).toContain('<PlantImage');
    }

    // Ensure raw <img> is not accidentally reintroduced in DailyPlannerView, CalendarView, DashboardView, PostageStampPlantCard, IdentifyPlantView, PlantCatalogBrowser
    for (const strictNoRawImgFile of [
      'src/components/DailyPlannerView.tsx',
      'src/components/PostageStampPlantCard.tsx',
      'src/components/CalendarView.tsx',
      'src/components/DashboardView.tsx',
      'src/components/PlantCatalogBrowser.tsx',
      'src/components/IdentifyPlantView.tsx',
    ]) {
      const content = readProjectFile(strictNoRawImgFile);
      expect(content).not.toMatch(/<img\b/);
    }
  });
});

describe('Responsive mobile-first polish (320px - 1440px & landscape)', () => {
  it('replaces vh viewport utilities with dvh across src/ and enables resize/safe-area/scroll protections', () => {
    const indexHtml = readProjectFile('index.html');
    expect(indexHtml).toContain('viewport-fit=cover');
    expect(indexHtml).toContain('interactive-widget=resizes-content');

    const css = readProjectFile('src/index.css');
    expect(css).toContain('overflow-x: clip');
    expect(css).toContain('scroll-padding-bottom: 120px');
    expect(css).toContain('.px-safe');
    expect(css).toContain('.pb-safe');
    expect(css).toContain('.pt-safe');
    expect(css).toContain('font-size: 16px !important');
    expect(css).toContain('@media (max-height: 480px) and (orientation: landscape)');

    // Scan src/ files to ensure no static min-h-screen / h-screen / 85vh remain
    const srcFiles = [
      'src/App.tsx',
      'src/components/AuthGate.tsx',
      'src/components/ErrorBoundary.tsx',
      'src/components/PlantProfileView.tsx',
      'src/components/MobileBottomSheet.tsx',
    ];
    for (const file of srcFiles) {
      const source = readProjectFile(file);
      expect(source).not.toMatch(/\b(min-h-screen|h-screen)\b/);
      expect(source).not.toContain('85vh');
    }
  });

  it('uses reflowing 1->2->3/4 col grids, mobile header 320px overflow guards, and desktop sidebar/container', () => {
    const appSource = readProjectFile('src/App.tsx');
    expect(appSource).toContain('min-h-[100dvh]');
    expect(appSource).toContain('max-w-7xl');
    expect(appSource).toContain('px-3 sm:px-5 lg:px-8');
    expect(appSource).toContain('data-testid="mobile-header-greeting"');
    expect(appSource).toContain('px-safe');

    const catalogSource = readProjectFile('src/components/PlantCatalogBrowser.tsx');
    expect(catalogSource).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4');

    const collectionSource = readProjectFile('src/components/PlantsCollectionView.tsx');
    expect(collectionSource).toContain('grid-cols-1 sm:grid-cols-2');
    expect(collectionSource).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3');

    const calendarSource = readProjectFile('src/components/CalendarView.tsx');
    expect(calendarSource).toContain('p-2.5 sm:p-4');
    expect(calendarSource).toContain('max-w-full sm:max-w-[180px]');
  });

  it('prevents fixed bottom banner/toast overlap, narrow card clipping, and 320px horizontal crowding', () => {
    const css = readProjectFile('src/index.css');
    expect(css).toContain('.offline-above-nav');
    expect(css).toContain('.toast-above-offline');
    expect(css).toContain('[data-testid="mobile-bottom-nav"] button');

    const offlineIndicator = readProjectFile('src/components/PWAInstallButton.tsx');
    expect(offlineIndicator).toContain('offline-above-nav');
    expect(offlineIndicator).toContain('data-testid="offline-indicator"');

    const undoToast = readProjectFile('src/components/WaterUndoToast.tsx');
    expect(undoToast).toContain('toast-above-offline');
    expect(undoToast).toContain('offsetAboveOffline');

    const appSource = readProjectFile('src/App.tsx');
    expect(appSource).toContain('flex-wrap sm:flex-nowrap');
    expect(appSource).toContain('offsetAboveOffline=');

    const stampCard = readProjectFile('src/components/PostageStampPlantCard.tsx');
    expect(stampCard).toContain('h-[520px] min-[375px]:h-[504px] sm:h-[468px]');
    expect(stampCard).toContain('h-[144px] min-[375px]:h-[156px] sm:h-[172px]');

    const dashboardSource = readProjectFile('src/components/DashboardView.tsx');
    expect(dashboardSource).toContain('grid-cols-1 min-[360px]:grid-cols-2');
    expect(dashboardSource).toContain('flex-col min-[375px]:flex-row');
    expect(dashboardSource).toContain('flex-col min-[400px]:flex-row');

    const onboardingSource = readProjectFile('src/components/RoutineOnboarding.tsx');
    expect(onboardingSource).toContain('grid-cols-1 min-[420px]:inline-flex');
    expect(onboardingSource).toContain('w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[110px]');

    const voiceSource = readProjectFile('src/components/VoiceAssistantModal.tsx');
    expect(voiceSource).toContain('order-first sm:order-none w-full');

    const caretakerSource = readProjectFile('src/components/EmergencyCaretakerPanel.tsx');
    expect(caretakerSource).toContain('flex-wrap items-center justify-between gap-x-3 gap-y-1');

    for (const file of [
      'src/components/IdentifyPlantView.tsx',
      'src/components/SettingsSecurityView.tsx',
    ]) {
      const content = readProjectFile(file);
      expect(content).not.toMatch(/(?<!sm:)min-w-\[2[0-9]{2}px\]/);
    }
  });
});

// Touch unused import check safely
void resolvePlantImageServer;
