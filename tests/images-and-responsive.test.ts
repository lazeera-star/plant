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
import {
  BotanicalStampArtwork,
  pickBotanicalArchetype,
} from '../src/components/BotanicalStampArtwork.tsx';
import { BotanicalFallbackIllustration, PlantImage } from '../src/components/PlantImage.tsx';
import { BotanicalAmbientBackground } from '../src/components/BotanicalAmbientBackground.tsx';
import {
  ALL_QUICK_LOG_CARE_TYPES,
  DashboardView,
  buildQuickCareTaskForToday,
  getQuickCareOptionsForPlant,
  toggleQuickCareSelection,
} from '../src/components/DashboardView.tsx';
import {
  DailyPlannerView,
  findNextSuitableFreeSlotIn14Days,
  resolveWeatherAdjustmentTask,
} from '../src/components/DailyPlannerView.tsx';
import { PlantCatalogBrowser } from '../src/components/PlantCatalogBrowser.tsx';
import { PlantProfileView } from '../src/components/PlantProfileView.tsx';
import { SelectableListMenu } from '../src/components/SelectableListMenu.tsx';
import { PLANTS_CATALOG_SEED } from '../src/data/plantsCatalogSeed.ts';
import { resolveRestoredWeatherLocation } from '../src/hooks/useSupabasePlantify.ts';
import i18n from '../src/i18n/index.ts';
import {
  clearClientPlantImageCache,
  getImmediatePlantImage,
  isUsablePhotoUrl,
  lookupBackfilledCatalogImage,
  resolvePlantImage,
} from '../src/lib/plantImageResolver.ts';
import type { Plant, PlantCatalogItem, UserSchedule, WeatherAdjustmentRecord } from '../src/types.ts';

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
    expect(appSource).not.toContain('data-testid="mobile-header-greeting"');
    expect(appSource).not.toContain('Good evening');
    expect(appSource).toContain('px-safe');

    const catalogSource = readProjectFile('src/components/PlantCatalogBrowser.tsx');
    expect(catalogSource).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4');

    const collectionSource = readProjectFile('src/components/PlantsCollectionView.tsx');
    expect(collectionSource).toContain('grid-cols-1 sm:grid-cols-2');
    expect(collectionSource).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3');

    const calendarSource = readProjectFile('src/components/CalendarView.tsx');
    expect(calendarSource).toContain('p-2.5 sm:p-4');
    expect(calendarSource).toContain('grid-cols-1 sm:grid-cols-2 gap-2.5');
    expect(calendarSource).toContain('SelectableListMenu');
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
    expect(stampCard).toContain('h-[536px] min-[375px]:h-[516px] sm:h-[468px]');
    expect(stampCard).toContain('h-[148px] min-[375px]:h-[158px] sm:h-[172px]');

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

  it('keeps Plant Profile, Schedule, Header, Bottom Nav, and Routine tabs accessible and non-overlapping in EN and Hindi', async () => {
    const profileSource = readProjectFile('src/components/PlantProfileView.tsx');
    expect(profileSource).toContain('data-testid="plant-profile-tablist"');
    expect(profileSource).toContain('flex-nowrap lg:flex-wrap items-center gap-1.5 sm:gap-2 p-1.5');
    expect(profileSource).toContain('snap-x snap-mandatory scroll-px-1.5 no-scrollbar');

    const plannerSource = readProjectFile('src/components/DailyPlannerView.tsx');
    expect(plannerSource).toContain('flex-nowrap lg:flex-wrap items-center gap-1.5 sm:gap-2 p-1.5');
    expect(plannerSource).toContain('snap-x snap-mandatory scroll-px-1.5 no-scrollbar');

    const calendarSource = readProjectFile('src/components/CalendarView.tsx');
    expect(calendarSource).toContain('testId="calendar-plant-filter"');
    expect(calendarSource).toContain('testId="calendar-type-filters"');
    expect(calendarSource).toContain('SelectableListMenu');

    const dashboardSource = readProjectFile('src/components/DashboardView.tsx');
    expect(dashboardSource).toContain('px-2.5 min-[375px]:px-4 py-2 text-xs font-semibold min-h-[44px] min-w-0 whitespace-nowrap');
    expect(dashboardSource).toContain('flex-1 min-[400px]:flex-initial');

    const identifySource = readProjectFile('src/components/IdentifyPlantView.tsx');
    expect(identifySource).toContain('inline-grid grid-cols-2 gap-1.5');
    expect(identifySource).toContain('px-2.5 min-[375px]:px-4 py-2 text-xs font-semibold min-h-[48px] min-w-0 whitespace-nowrap');

    const appSource = readProjectFile('src/App.tsx');
    expect(appSource).toContain('grid grid-cols-4 items-stretch gap-1 px-2 py-1');
    expect(appSource).toContain('min-h-[52px] min-w-0 px-1 py-1.5 gap-1');

    const routineSource = readProjectFile('src/components/RoutineOnboarding.tsx');
    expect(routineSource).not.toContain('min-h-[38px]');
    expect(routineSource).not.toContain('min-h-[36px]');

    // Render PlantProfileView in Hindi to verify 6 sub-tabs render with role="tab" & snap-start
    const prevLang = i18n.language;
    await i18n.changeLanguage('hi');
    try {
      const samplePlant: Plant = {
        id: 'pl-hi-tabs',
        ownerId: 'u-1',
        commonName: 'Tulsi',
        scientificName: 'Ocimum tenuiflorum',
        confirmedLocation: 'Balcony',
        indoorOutdoor: 'outdoor',
        growthStage: 'mature',
        createdAt: '2026-12-01T00:00:00Z',
      };
      const hiProfileHtml = renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n },
          React.createElement(PlantProfileView, {
            plant: samplePlant,
            profile: {
              ownerId: 'u-1',
              plantId: 'pl-hi-tabs',
              wateringIntervalDays: 2,
              sunlight: 'Bright sunlight',
              fertilizingIntervalDays: 30,
              pruningIntervalDays: 45,
              pestInspectionDays: 14,
            },
            tasks: [],
            healthEntries: [],
            language: 'hi',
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

      expect(hiProfileHtml).toContain('role="tablist"');
      expect(hiProfileHtml.match(/role="tab"/g)?.length).toBe(6);
      expect(hiProfileHtml).toContain('snap-start');
    } finally {
      await i18n.changeLanguage(prevLang);
    }
  });

  it('persists saved location, moves full weather & sound into Settings, places theme toggle beside EN/हिन्दी in header, streamlines Botanical Studio & bottom Lv.1 tracker, adds Voice search to Catalog, and renders unique botanical stamps', () => {
    const restoredFromPrefs = resolveRestoredWeatherLocation(
      {
        homeCity: 'Bengaluru',
        weatherLocation: {
          label: 'Bengaluru',
          lat: 12.9716,
          lon: 77.5946,
          source: 'gps',
          updatedAt: '2026-12-17T00:00:00Z',
        },
      },
      null,
    );
    expect(restoredFromPrefs).toMatchObject({
      label: 'Bengaluru',
      lat: 12.9716,
      lon: 77.5946,
      source: 'gps',
    });

    const restoredFromCityOnly = resolveRestoredWeatherLocation({ homeCity: 'Pune' }, null);
    expect(restoredFromCityOnly?.label).toBe('Pune');
    expect(restoredFromCityOnly?.source).toBe('city');

    const dashboardHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(DashboardView, {
          language: 'en',
          plants: [],
          plantRows: [],
          dueTodayPlants: [],
          profileRow: null,
          careProfiles: {},
          tasks: [],
          schedule: null,
          todayStr: '2026-12-17',
          careCard: { stamps: 2, coins: 15, completedCards: 0, lastStampedAt: null },
          recentCoinBurst: null,
          homeCity: 'Bengaluru',
          weatherCache: {
            ownerId: 'u-1',
            locationLabel: 'Bengaluru',
            latitude: 12.9716,
            longitude: 77.5946,
            timezone: 'Asia/Kolkata',
            currentTempC: 26,
            currentHumidity: 62,
            currentPrecipitationChance: 10,
            currentUvIndex: 5,
            currentWeatherCode: 1,
            currentCondition: 'Partly cloudy',
            fetchedAt: '2026-12-17T05:00:00Z',
            expiresAt: '2026-12-17T06:00:00Z',
            daily: [],
          },
          levelInfo: {
            level: 1,
            titleEn: 'Seedling Sprout',
            titleHi: 'नन्हा अंकुर',
            totalXp: 25,
            currentLevelMinXp: 0,
            nextLevelMinXp: 100,
            xpIntoLevel: 25,
            xpNeededForNext: 100,
            progressPct: 25,
            isMaxLevel: false,
          },
          onNavigate: () => {},
          onOpenPlant: () => {},
          onCompleteTask: async () => {},
          onWaterPlantWithStamp: async () => {},
          onReassignRoom: () => {},
          onSaveCaretaker: async () => {},
        }),
      ),
    );
    expect(dashboardHtml).toContain('data-testid="dashboard-location-temp"');
    expect(dashboardHtml).toContain('Bengaluru · 26°C');
    expect(dashboardHtml).toContain('data-testid="studio-my-plants-btn"');
    expect(dashboardHtml).toContain('data-testid="studio-scan-plant-btn"');
    expect(dashboardHtml).toContain('data-testid="bottom-progress-tracker"');
    expect(dashboardHtml).toContain('Lv.1');
    expect(dashboardHtml).not.toContain('Garden Weather Metrics');
    expect(dashboardHtml).not.toContain('Set city');
    expect(dashboardHtml).not.toContain('Enter city name');

    const appSource = readProjectFile('src/App.tsx');
    expect(appSource).not.toContain('data-testid="header-level-chip"');
    expect(appSource).not.toContain('data-testid="header-sound-mute-toggle"');
    const headerSlice = appSource.slice(appSource.indexOf('<header'), appSource.indexOf('</header>'));
    expect(headerSlice).toContain('data-testid="dashboard-theme-toggle"');
    // Light/Dark button sits directly before the EN / हिन्दी toggle inside header
    const themeIdx = headerSlice.indexOf('data-testid="dashboard-theme-toggle"');
    const langIdx = headerSlice.indexOf("aria-label={t('settings.language')}");
    expect(themeIdx).toBeGreaterThan(-1);
    expect(langIdx).toBeGreaterThan(themeIdx);

    const settingsSource = readProjectFile('src/components/SettingsSecurityView.tsx');
    expect(settingsSource).toContain('data-testid="settings-location-section"');
    expect(settingsSource).toContain('data-testid="settings-weather-details"');
    expect(settingsSource).toContain('data-testid="settings-refresh-weather-btn"');
    expect(settingsSource).toContain('id="settings-city-input"');
    expect(settingsSource).toContain('data-testid="settings-use-gps-btn"');
    expect(settingsSource).toContain('space-y-3.5 sm:space-y-8');
    expect(settingsSource).toContain('p-3.5 sm:p-6');

    const dashboardSource = readProjectFile('src/components/DashboardView.tsx');
    expect(dashboardSource).toContain('space-y-3.5 sm:space-y-6');
    expect(dashboardSource).toContain('p-3.5 sm:p-5');
    expect(dashboardSource).toContain('stamp-album-scalloped');
    expect(dashboardSource).toContain('BotanicalStampArtwork');
    expect(dashboardSource).not.toContain('handleUseBrowserGps');
    expect(dashboardSource).not.toContain('onOpenVoiceHelper');

    const catalogSource = readProjectFile('src/components/PlantCatalogBrowser.tsx');
    expect(catalogSource).toContain('data-testid="catalog-voice-search-btn"');
    expect(catalogSource).toContain('startVoiceCapture');

    // Distinct botanical archetypes across species for unique illustrated postage stamps
    const archetypes = new Set([
      pickBotanicalArchetype('Monstera', 'Monstera deliciosa'),
      pickBotanicalArchetype('Tulsi', 'Ocimum tenuiflorum'),
      pickBotanicalArchetype('Snake Plant', 'Dracaena trifasciata'),
      pickBotanicalArchetype('Areca Palm', 'Dypsis lutescens'),
      pickBotanicalArchetype('Rose', 'Rosa chinensis'),
      pickBotanicalArchetype('Pothos', 'Epipremnum aureum'),
      pickBotanicalArchetype('Aloe Vera', 'Aloe vera'),
      pickBotanicalArchetype('Boston Fern', 'Nephrolepis exaltata'),
    ]);
    expect(archetypes.size).toBe(8);

    const stampHtml = renderToStaticMarkup(
      React.createElement(BotanicalStampArtwork, {
        commonName: 'Monstera',
        scientificName: 'Monstera deliciosa',
        testId: 'test-monstera-stamp',
      }),
    );
    expect(stampHtml).toContain('data-stamp-archetype="monstera"');
    expect(stampHtml).toContain('<svg');
  });

  it('uses clean SelectableListMenu list selectors instead of cramped multi-option chip strips', () => {
    const singleListHtml = renderToStaticMarkup(
      React.createElement(SelectableListMenu, {
        testId: 'test-plant-selector',
        ariaLabel: 'Filter by plant',
        value: 'all',
        onChange: () => {},
        options: [
          { value: 'all', label: 'All plants', count: 3 },
          { value: 'p1', label: 'Tulsi' },
          { value: 'p2', label: 'Monstera' },
        ],
      }),
    );
    expect(singleListHtml).toContain('data-testid="test-plant-selector"');
    expect(singleListHtml).toContain('aria-haspopup="listbox"');
    expect(singleListHtml).toContain('All plants');
    expect(singleListHtml).toContain('>3<');

    const multiListHtml = renderToStaticMarkup(
      React.createElement(SelectableListMenu, {
        multiple: true,
        testId: 'test-room-selector',
        ariaLabel: 'Filter by room',
        selectedValues: ['living_room', 'balcony'],
        allValue: 'all',
        onToggle: () => {},
        onClearAll: () => {},
        options: [
          { value: 'all', label: 'All', count: 5 },
          { value: 'living_room', label: 'Living Room', count: 2 },
          { value: 'balcony', label: 'Balcony', count: 1 },
        ],
      }),
    );
    expect(multiListHtml).toContain('data-testid="test-room-selector"');
    expect(multiListHtml).toContain('Living Room + 1');
    expect(multiListHtml).toContain('>3<');

    const selectableMenuSource = readProjectFile('src/components/SelectableListMenu.tsx');
    expect(selectableMenuSource).not.toMatch(/(?<!sm:)min-w-\[2[0-9]{2}px\]/);
    expect(selectableMenuSource).toContain('min-h-[48px]');
    expect(selectableMenuSource).toContain('role="listbox"');
    expect(selectableMenuSource).toContain('role="option"');

    for (const file of [
      'src/components/CalendarView.tsx',
      'src/components/DashboardView.tsx',
      'src/components/PlantsCollectionView.tsx',
      'src/components/PlantCatalogBrowser.tsx',
      'src/components/IdentifyPlantView.tsx',
      'src/components/PlantHistoryFrequencyChart.tsx',
    ]) {
      const content = readProjectFile(file);
      expect(content).toContain('SelectableListMenu');
      expect(content).not.toMatch(/(?<!sm:)min-w-\[2[0-9]{2}px\]/);
    }

    const assistantSource = readProjectFile('src/components/PlantAssistantView.tsx');
    expect(assistantSource).toContain('role="list"');
    expect(assistantSource).toContain('role="listitem"');
    expect(assistantSource).not.toContain('flex-nowrap lg:flex-wrap gap-2 overflow-x-auto');

    const voiceSource = readProjectFile('src/components/VoiceAssistantModal.tsx');
    expect(voiceSource).toContain('role="list"');
    expect(voiceSource).toContain('role="listitem"');
    expect(voiceSource).not.toContain('flex-nowrap lg:flex-wrap gap-2 overflow-x-auto');
  });

  it('removes the Browse by Plant Type tips block from catalog and adds a subtle, responsive 3D botanical background', () => {
    const catalogHtml = renderToStaticMarkup(
      React.createElement(PlantCatalogBrowser, {
        language: 'en',
        catalogItems: PLANTS_CATALOG_SEED.slice(0, 6),
        liveSearchBusy: false,
        liveSearchError: null,
        onClearSearchError: () => {},
        onSearchCatalog: async () => ({ item: PLANTS_CATALOG_SEED[0], cached: true }),
        onAddMultiplePlants: async () => [],
        onDone: () => {},
        onBack: () => {},
      }),
    );
    expect(catalogHtml).toContain('data-testid="catalog-category-filter"');
    expect(catalogHtml).not.toContain('Browse by Plant Type');
    expect(catalogHtml).not.toContain('Sun Hours');
    expect(catalogHtml).not.toContain('Watering Habit');
    expect(catalogHtml).not.toContain('Soil &amp; Pot');

    const catalogSource = readProjectFile('src/components/PlantCatalogBrowser.tsx');
    expect(catalogSource).not.toContain('activeCategoryTips');
    expect(catalogSource).not.toContain('getPlantTypeCareTips');

    const bgHtml = renderToStaticMarkup(
      React.createElement(BotanicalAmbientBackground, { theme: 'light' }),
    );
    expect(bgHtml).toContain('data-testid="botanical-ambient-background"');
    expect(bgHtml).toContain('aria-hidden="true"');
    expect(bgHtml).toContain('pointer-events-none');
    expect(bgHtml).toContain('fixed inset-0 z-0');
    expect(bgHtml).toContain('botanical-ambient-sway-a');

    const bgSource = readProjectFile('src/components/BotanicalAmbientBackground.tsx');
    expect(bgSource).not.toContain("'three'");
    expect(bgSource).not.toContain('"three"');
    expect(bgSource).not.toContain('RoomEnvironment');
    expect(bgSource).not.toContain('THREE.');
    expect(bgSource).not.toMatch(/(?<!sm:)min-w-\[2[0-9]{2}px\]/);

    const viteConfigSource = readProjectFile('vite.config.ts');
    expect(viteConfigSource).not.toContain("'three'");
    expect(viteConfigSource).not.toContain('RoomEnvironment');
    expect(viteConfigSource).not.toContain('three-vendor');
    expect(viteConfigSource).toContain('enabled: false');
    expect(viteConfigSource).toContain("'workbox-window'");

    const pkgSource = readProjectFile('package.json');
    expect(pkgSource).not.toContain('"three"');
    expect(pkgSource).not.toContain('"@types/three"');

    const cssSource = readProjectFile('src/index.css');
    expect(cssSource).toContain('@keyframes botanical-ambient-sway-a');
    expect(cssSource).toContain('.botanical-ambient-sway-a');
    expect(cssSource).toContain('animation: none !important;');

    const appSource = readProjectFile('src/App.tsx');
    expect(appSource).toContain("import { BotanicalAmbientBackground } from './components/BotanicalAmbientBackground'");
    expect(appSource).not.toContain("import('./components/BotanicalAmbientBackground')");
    expect(appSource).not.toContain('backdrop-blur-sm');
    expect(appSource).not.toContain('backdrop-blur-md');

    const mainSource = readProjectFile('src/main.tsx');
    expect(mainSource).toContain('vite:preloadError');
    expect(mainSource).toContain('import.meta.env.PROD');
    expect(mainSource).toContain('reg.unregister()');

    const swSource = readProjectFile('src/sw.ts');
    expect(swSource).toContain('NetworkFirst');
    expect(swSource).toContain('cleanupOutdatedCaches()');
    expect(swSource).toContain("request.mode === 'navigate'");
  });

  it('renders a Dashboard quick-action Log Care button and builds today watering/fertilizing tasks cleanly', () => {
    const samplePlant: Plant = {
      id: 'pl-quick-1',
      ownerId: 'u-1',
      commonName: 'Tulsi',
      scientificName: 'Ocimum tenuiflorum',
      confirmedLocation: 'Balcony',
      indoorOutdoor: 'outdoor',
      growthStage: 'mature',
      createdAt: '2026-12-01T00:00:00Z',
    };

    const existingFertTask = {
      id: 'task-fert-existing',
      ownerId: 'u-1',
      plantId: 'pl-quick-1',
      plantName: 'Tulsi',
      roomLocation: 'Balcony',
      taskType: 'fertilizing' as const,
      scheduledDate: '2026-12-17',
      recommendedTime: '09:00',
      estimatedMinutes: 5,
      instructions: 'Apply balanced liquid fertilizer',
      status: 'pending' as const,
      priority: 'medium' as const,
      needsExternalHelp: false,
      weatherAdjusted: false,
    };

    // Reuses active pending fertilizing task when present
    const reused = buildQuickCareTaskForToday({
      plant: samplePlant,
      displayName: 'Tulsi',
      taskType: 'fertilizing',
      today: '2026-12-17',
      existingTasks: [existingFertTask],
    });
    expect(reused.id).toBe('task-fert-existing');
    expect(reused.taskType).toBe('fertilizing');

    // Creates a clean ad-hoc fertilizing task for today when no pending task exists
    const created = buildQuickCareTaskForToday({
      plant: samplePlant,
      displayName: 'Tulsi',
      taskType: 'fertilizing',
      today: '2026-12-17',
      existingTasks: [],
      customNote: 'Used organic vermicompost',
    });
    expect(created.id).toBe('quick-fertilizing-pl-quick-1-2026-12-17');
    expect(created.taskType).toBe('fertilizing');
    expect(created.scheduledDate).toBe('2026-12-17');
    expect(created.plantId).toBe('pl-quick-1');
    expect(created.customNote).toBe('Used organic vermicompost');

    // Supports diverse plant care needs (misting, pruning, pest check, repotting, etc.)
    const pruningTask = buildQuickCareTaskForToday({
      plant: samplePlant,
      displayName: 'Tulsi',
      taskType: 'pruning',
      today: '2026-12-17',
      existingTasks: [],
    });
    expect(pruningTask.taskType).toBe('pruning');
    expect(pruningTask.estimatedMinutes).toBeGreaterThan(0);

    // Tailors care options per plant: tropical fern elevates misting vs succulent aloe deprioritizes misting
    const fernPlant: Plant = {
      ...samplePlant,
      id: 'pl-fern',
      commonName: 'Boston Fern',
      scientificName: 'Nephrolepis exaltata',
      indoorOutdoor: 'indoor',
    };
    const aloePlant: Plant = {
      ...samplePlant,
      id: 'pl-aloe',
      commonName: 'Aloe Vera',
      scientificName: 'Aloe barbadensis miller',
      indoorOutdoor: 'indoor',
    };
    const fernOptions = getQuickCareOptionsForPlant({
      plant: fernPlant,
      tasks: [],
      today: '2026-12-17',
      language: 'en',
    });
    const aloeOptions = getQuickCareOptionsForPlant({
      plant: aloePlant,
      tasks: [
        {
          ...existingFertTask,
          id: 'task-pest-aloe',
          plantId: 'pl-aloe',
          plantName: 'Aloe Vera',
          taskType: 'pest_inspection',
        },
      ],
      today: '2026-12-17',
      language: 'en',
    });

    expect(fernOptions.map((o) => o.taskType)).toHaveLength(ALL_QUICK_LOG_CARE_TYPES.length);
    const fernMist = fernOptions.find((o) => o.taskType === 'misting');
    const aloeMist = aloeOptions.find((o) => o.taskType === 'misting');
    const aloeSoil = aloeOptions.find((o) => o.taskType === 'soil_inspection');
    expect(fernMist?.recommended).toBe(true);
    expect(aloeMist?.recommended).toBe(false);
    expect(aloeMist?.hint.toLowerCase()).toContain('succulent');
    expect(aloeSoil?.recommended).toBe(true);
    // Due task for Aloe rises first
    expect(aloeOptions[0]?.taskType).toBe('pest_inspection');
    expect(aloeOptions[0]?.dueNow).toBe(true);

    // Multi-select toggle adds/removes multiple plant needs (watering, fertilizing, misting, pruning)
    let selectedNeeds = toggleQuickCareSelection(['watering'], 'fertilizing');
    selectedNeeds = toggleQuickCareSelection(selectedNeeds, 'misting');
    selectedNeeds = toggleQuickCareSelection(selectedNeeds, 'pruning');
    expect(selectedNeeds).toEqual(['watering', 'fertilizing', 'misting', 'pruning']);
    selectedNeeds = toggleQuickCareSelection(selectedNeeds, 'misting');
    expect(selectedNeeds).toEqual(['watering', 'fertilizing', 'pruning']);

    const dashboardSource = readProjectFile('src/components/DashboardView.tsx');
    expect(dashboardSource).toContain('role="checkbox"');
    expect(dashboardSource).toContain('data-testid="quick-log-selected-count"');

    const dashboardHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(DashboardView, {
          language: 'en',
          plants: [samplePlant],
          plantRows: [],
          dueTodayPlants: [],
          profileRow: null,
          careProfiles: {},
          tasks: [],
          schedule: null,
          todayStr: '2026-12-17',
          careCard: { stamps: 2, completedCards: 0, coins: 20, lastStampedAt: null },
          recentCoinBurst: null,
          onNavigate: () => {},
          onOpenPlant: () => {},
          onCompleteTask: async () => {},
          onWaterPlantWithStamp: async () => {},
          onReassignRoom: () => {},
          onSaveCaretaker: async () => {},
        }),
      ),
    );
    expect(dashboardHtml).toContain('data-testid="dashboard-quick-log-btn"');
    expect(dashboardHtml).toContain('Log Care');
  });

  it('prompts the owner on Weather Auto-Adjustments and finds the next suitable free slot in the 14-day schedule', () => {
    const sampleSchedule: UserSchedule = {
      ownerId: 'u-1',
      timezone: 'Asia/Kolkata',
      reminderMethod: 'in_app',
      weekday: {
        wakeUpTime: '06:30',
        sleepTime: '22:30',
        workStartTime: '09:30',
        workEndTime: '18:00',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '07:00',
        preferredCareEnd: '08:30',
        freePeriods: [
          { id: 'f-morning', slotType: 'free', startTime: '07:00', endTime: '08:30', label: 'Morning Free' },
          { id: 'f-evening', slotType: 'free', startTime: '18:30', endTime: '20:00', label: 'Evening Free' },
        ],
        busyPeriods: [],
      },
      weekend: {
        wakeUpTime: '07:30',
        sleepTime: '23:00',
        workStartTime: '10:00',
        workEndTime: '12:00',
        lunchStartTime: '13:30',
        lunchEndTime: '14:30',
        preferredCareStart: '08:00',
        preferredCareEnd: '10:00',
        freePeriods: [
          { id: 'w-morning', slotType: 'free', startTime: '08:00', endTime: '10:00', label: 'Weekend Morning' },
        ],
        busyPeriods: [],
      },
      unavailableDays: [5], // Friday unavailable (2026-12-18 is Friday)
    };

    // 1. When evening free window is still ahead today, reschedules to later today
    const laterToday = findNextSuitableFreeSlotIn14Days({
      schedule: sampleSchedule,
      today: '2026-12-17', // Thursday
      currentDate: '2026-12-17',
      currentTime: '07:30',
      currentTimeHHMM: '10:00',
      taskType: 'watering',
    });
    expect(laterToday.scheduledDate).toBe('2026-12-17');
    expect(laterToday.recommendedTime).toBe('18:30');
    expect(laterToday.daysAhead).toBe(0);

    // 2. When no slots remain today and Friday (unavailableDays: [5]) is blocked, skips to Saturday
    const nextFreeDay = findNextSuitableFreeSlotIn14Days({
      schedule: sampleSchedule,
      today: '2026-12-17', // Thursday
      currentDate: '2026-12-17',
      currentTime: '19:00',
      currentTimeHHMM: '20:30',
      taskType: 'watering',
    });
    expect(nextFreeDay.scheduledDate).toBe('2026-12-19'); // Saturday
    expect(nextFreeDay.daysAhead).toBe(2);

    const weatherAdj: WeatherAdjustmentRecord = {
      id: 'adj-heat-1',
      ownerId: 'u-1',
      plantId: 'pl-tulsi',
      plantName: 'Tulsi',
      taskType: 'watering',
      action: 'advanced',
      originalDate: '2026-12-18',
      adjustedDate: '2026-12-17',
      reason: 'High heat forecast — moved watering earlier to prevent wilting.',
    };

    const resolvedTask = resolveWeatherAdjustmentTask({
      adjustment: weatherAdj,
      tasks: [],
      plants: [],
    });
    expect(resolvedTask.plantId).toBe('pl-tulsi');
    expect(resolvedTask.taskType).toBe('watering');
    expect(resolvedTask.scheduledDate).toBe('2026-12-17');

    // Renders active owner check-in prompt ("Did you do this?", "Yes, done", "Not yet — reschedule")
    const plannerWithAdjHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(DailyPlannerView, {
          language: 'en',
          tasks: [resolvedTask],
          plants: [],
          schedule: sampleSchedule,
          weatherAdjustments: [weatherAdj],
          scheduleBanner: null,
          onDismissBanner: () => {},
          onCompleteTask: async () => {},
          onSkipTask: async () => {},
          onRescheduleTask: async () => {},
          onViewPlant: () => {},
        }),
      ),
    );
    expect(plannerWithAdjHtml).toContain('Did you do this?');
    expect(plannerWithAdjHtml).toContain('Yes, done');
    expect(plannerWithAdjHtml).toContain('Not yet — reschedule');
    expect(plannerWithAdjHtml).toContain('data-testid="weather-adj-done-adj-heat-1"');
    expect(plannerWithAdjHtml).toContain('data-testid="weather-adj-reschedule-adj-heat-1"');

    // Keeps clean empty state when no active/pending weather recommendations exist
    const plannerEmptyHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(DailyPlannerView, {
          language: 'en',
          tasks: [],
          plants: [],
          schedule: sampleSchedule,
          weatherAdjustments: [],
          scheduleBanner: null,
          onDismissBanner: () => {},
          onCompleteTask: async () => {},
          onSkipTask: async () => {},
          onRescheduleTask: async () => {},
          onViewPlant: () => {},
        }),
      ),
    );
    expect(plannerEmptyHtml).toContain('No weather-triggered watering shifts right now.');
  });
});

// Touch unused import check safely
void resolvePlantImageServer;
