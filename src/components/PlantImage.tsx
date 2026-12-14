import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getImmediatePlantImage,
  isPlaceholderCatalogImage,
  resolvePlantImage,
  type ClientResolvedPlantImage,
} from '../lib/plantImageResolver';
import {
  getSignedPlantPhotoUrl,
  isPrivateStoragePhotoPath,
  normalizePrivateStoragePath,
} from '../lib/plantPhotoStorage';

interface PlantImageProps {
  commonName?: string | null;
  scientificName?: string | null;
  /** User's own scan/uploaded photo (highest priority source) */
  userPhotoUrl?: string | null;
  /** Catalog `image_url` (second priority source, before Wikipedia/Commons lookup) */
  catalogImageUrl?: string | null;
  category?: string | null;
  alt: string;
  /** Fixed aspect ratio utility to prevent layout jump (e.g., 'aspect-[4/3]' or 'aspect-square') */
  aspectClassName?: string;
  className?: string;
  imgClassName?: string;
  /** Called once a real remote/curated URL resolves so callers can cache it */
  onResolvedUrl?: (resolvedUrl: string) => void;
  /** Called with full resolved image + author/license attribution metadata */
  onResolvedImage?: (resolved: ClientResolvedPlantImage) => void;
  /** Defer remote Wikipedia/Wikimedia lookup until the element nears the viewport */
  lazy?: boolean;
}

type BotanicalArtVariant = 'succulent' | 'palm' | 'flowering' | 'herb' | 'aroid' | 'foliage';

function pickArtVariant(category?: string | null, commonName?: string | null): BotanicalArtVariant {
  const text = `${category || ''} ${commonName || ''}`.toLowerCase();
  if (/(succulent|cactus|aloe|jade|agave|echeveria|haworthia|arid)/.test(text)) return 'succulent';
  if (/(palm|fern|areca|bamboo|boston|maidenhair)/.test(text)) return 'palm';
  if (/(flower|lily|rose|hibiscus|jasmine|mogra|orchid|marigold|bougainvillea|bloom|anthurium)/.test(text)) {
    return 'flowering';
  }
  if (/(herb|tulsi|basil|mint|pudina|curry|coriander|rosemary|thyme|edible|lemon|tomato|chilli)/.test(text)) {
    return 'herb';
  }
  if (/(monstera|pothos|money plant|philodendron|calathea|alocasia|aroid|tropical|syngonium)/.test(text)) {
    return 'aroid';
  }
  return 'foliage';
}

export function BotanicalFallbackIllustration({
  variant,
  label,
}: {
  variant: BotanicalArtVariant;
  label: string;
}) {
  const palettes: Record<
    BotanicalArtVariant,
    { bg: string; accent: string; leafDark: string; leafLight: string; pot: string }
  > = {
    succulent: {
      bg: '#eef4ed',
      accent: '#d5e4d2',
      leafDark: '#3d6b4c',
      leafLight: '#73a37e',
      pot: '#c07a56',
    },
    palm: {
      bg: '#edf4ef',
      accent: '#d2e5d8',
      leafDark: '#265c42',
      leafLight: '#56946e',
      pot: '#b8835a',
    },
    flowering: {
      bg: '#f5f1ec',
      accent: '#eadfd5',
      leafDark: '#2f6347',
      leafLight: '#c87266',
      pot: '#b57b5b',
    },
    herb: {
      bg: '#eff4ec',
      accent: '#d8e6d1',
      leafDark: '#2f6b3e',
      leafLight: '#6ca664',
      pot: '#b87654',
    },
    aroid: {
      bg: '#ebf2ee',
      accent: '#cfe0d6',
      leafDark: '#1f533a',
      leafLight: '#498664',
      pot: '#c28562',
    },
    foliage: {
      bg: '#eef3ee',
      accent: '#d5e3d6',
      leafDark: '#2a5f43',
      leafLight: '#619672',
      pot: '#ba7c58',
    },
  };

  const p = palettes[variant];

  return (
    <div
      data-testid="plant-image-fallback-svg"
      className="w-full h-full flex items-center justify-center relative select-none overflow-hidden"
      style={{ backgroundColor: p.bg }}
      role="img"
      aria-label={label}
    >
      <svg
        viewBox="0 0 160 160"
        className="w-full h-full max-w-[180px] max-h-[180px]"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle cx="80" cy="76" r="54" fill={p.accent} opacity="0.65" />
        <path
          d="M56 108 H104 L98 136 C97.5 138.5 95.5 140 93 140 H67 C64.5 140 62.5 138.5 62 136 L56 108 Z"
          fill={p.pot}
        />
        <rect x="52" y="102" width="56" height="9" rx="4.5" fill={p.pot} opacity="0.88" />
        {variant === 'succulent' ? (
          <g>
            <path d="M80 102 C74 82 74 56 80 38 C86 56 86 82 80 102 Z" fill={p.leafDark} />
            <path d="M77 102 C60 88 48 68 46 50 C61 61 72 78 77 102 Z" fill={p.leafLight} />
            <path d="M83 102 C100 88 112 68 114 50 C99 61 88 78 83 102 Z" fill={p.leafLight} />
            <path d="M75 102 C56 96 42 84 36 72 C53 76 66 86 75 102 Z" fill={p.leafDark} opacity="0.85" />
            <path d="M85 102 C104 96 118 84 124 72 C107 76 94 86 85 102 Z" fill={p.leafDark} opacity="0.85" />
          </g>
        ) : variant === 'flowering' ? (
          <g>
            <path d="M80 102 C78 82 78 68 80 54" stroke={p.leafDark} strokeWidth="3.5" strokeLinecap="round" />
            <path d="M79 102 C60 92 48 76 48 64 C63 68 74 80 79 102 Z" fill={p.leafDark} />
            <path d="M81 102 C100 92 112 76 112 64 C97 68 86 80 81 102 Z" fill={p.leafDark} opacity="0.9" />
            <circle cx="80" cy="48" r="14" fill={p.leafLight} />
            <circle cx="68" cy="54" r="9" fill={p.leafLight} opacity="0.85" />
            <circle cx="92" cy="54" r="9" fill={p.leafLight} opacity="0.85" />
            <circle cx="80" cy="49" r="5" fill="#f7e3a1" />
          </g>
        ) : variant === 'palm' ? (
          <g>
            <path d="M80 102 C79 78 72 56 54 38" stroke={p.leafDark} strokeWidth="3" strokeLinecap="round" />
            <path d="M80 102 C81 76 89 55 108 38" stroke={p.leafDark} strokeWidth="3" strokeLinecap="round" />
            <path d="M80 102 C80 74 80 50 80 30" stroke={p.leafLight} strokeWidth="3" strokeLinecap="round" />
            <ellipse cx="64" cy="54" rx="14" ry="5" transform="rotate(-32 64 54)" fill={p.leafLight} />
            <ellipse cx="96" cy="54" rx="14" ry="5" transform="rotate(32 96 54)" fill={p.leafLight} />
            <ellipse cx="56" cy="70" rx="14" ry="5" transform="rotate(-18 56 70)" fill={p.leafDark} />
            <ellipse cx="104" cy="70" rx="14" ry="5" transform="rotate(18 104 70)" fill={p.leafDark} />
            <ellipse cx="80" cy="40" rx="7" ry="15" fill={p.leafDark} />
          </g>
        ) : (
          <g>
            <path d="M80 102 C79 80 79 64 80 42" stroke={p.leafDark} strokeWidth="3.5" strokeLinecap="round" />
            <path
              d="M80 44 C64 46 58 64 68 78 C75 84 80 84 80 84 C80 84 85 84 92 78 C102 64 96 46 80 44 Z"
              fill={p.leafDark}
            />
            <path d="M78 96 C58 92 44 78 46 62 C62 64 74 76 78 96 Z" fill={p.leafLight} />
            <path d="M82 96 C102 92 116 78 114 62 C98 64 86 76 82 96 Z" fill={p.leafLight} />
            <path d="M80 50 V78" stroke={p.bg} strokeWidth="1.8" strokeLinecap="round" opacity="0.6" />
          </g>
        )}
      </svg>
    </div>
  );
}

/**
 * Unified PlantImage used across every card, list row, calendar row, detail page, scan history, and search result.
 * Strict source priority + onError fallback cascade:
 *   1. User's own scan photo (`userPhotoUrl`)
 *   2. Catalog `image_url` (`catalogImageUrl`)
 *   3. Curated / Wikipedia / Wikimedia Commons lookup by scientific name (then common name)
 *   4. Neutral botanical SVG illustration
 */
export const PlantImage: React.FC<PlantImageProps> = React.memo(({
  commonName,
  scientificName,
  userPhotoUrl,
  catalogImageUrl,
  category,
  alt,
  aspectClassName = 'aspect-[4/3]',
  className = '',
  imgClassName = '',
  onResolvedUrl,
  onResolvedImage,
  lazy = true,
}) => {
  const cleanCommon = commonName?.trim() || undefined;
  const cleanSci = scientificName?.trim() || undefined;
  const cleanCat = category?.trim() || undefined;
  const safeAlt = alt?.trim() || cleanCommon || cleanSci || 'Plant photograph';

  const privateStoragePath = useMemo(() => {
    const fromUser = normalizePrivateStoragePath(userPhotoUrl);
    if (fromUser) return fromUser;
    return normalizePrivateStoragePath(catalogImageUrl);
  }, [userPhotoUrl, catalogImageUrl]);

  const effectiveCatalogUrl = useMemo(() => {
    if (catalogImageUrl && isPrivateStoragePhotoPath(catalogImageUrl)) return undefined;
    return catalogImageUrl;
  }, [catalogImageUrl]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgElRef = useRef<HTMLImageElement | null>(null);
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const initialImmediate = privateStoragePath
    ? null
    : getImmediatePlantImage(cleanCommon, cleanSci, userPhotoUrl, effectiveCatalogUrl);
  const [resolved, setResolved] = useState<ClientResolvedPlantImage | null>(initialImmediate);
  const [isResolving, setIsResolving] = useState<boolean>(!initialImmediate);
  const [imgLoaded, setImgLoaded] = useState<boolean>(false);
  const [allExhausted, setAllExhausted] = useState<boolean>(false);
  const [inView, setInView] = useState<boolean>(!lazy || Boolean(initialImmediate));
  const currentSrcRef = useRef<string | null>(initialImmediate?.imageUrl || null);
  const notifiedUrlRef = useRef<string | null>(null);
  const onResolvedUrlRef = useRef(onResolvedUrl);
  const onResolvedImageRef = useRef(onResolvedImage);
  onResolvedUrlRef.current = onResolvedUrl;
  onResolvedImageRef.current = onResolvedImage;

  const failedUrlsKey = useMemo(() => failedUrls.join('|'), [failedUrls]);

  // Reset cascade whenever plant identity or provided URLs change, without stranding
  // imgLoaded=false when parent caching echoes back the exact same already-loaded URL.
  useEffect(() => {
    const imm = privateStoragePath
      ? null
      : getImmediatePlantImage(cleanCommon, cleanSci, userPhotoUrl, effectiveCatalogUrl);
    const nextSrc = imm?.imageUrl || null;
    const sameActiveSrc = Boolean(nextSrc && currentSrcRef.current && nextSrc === currentSrcRef.current);

    if (sameActiveSrc && imm) {
      setResolved(imm);
      setAllExhausted(false);
      setIsResolving(false);
      setInView(true);
      if (imgElRef.current && imgElRef.current.complete && imgElRef.current.naturalWidth > 0) {
        setImgLoaded(true);
      }
      return;
    }

    setFailedUrls([]);
    setResolved(imm);
    setAllExhausted(false);
    setImgLoaded(false);
    setIsResolving(!imm);
    if (imm) {
      setInView(true);
    }
  }, [cleanCommon, cleanSci, userPhotoUrl, effectiveCatalogUrl, privateStoragePath]);

  // Observe visibility for lazy remote Wikipedia/Wikimedia or signed URL resolution
  useEffect(() => {
    if (inView || !lazy) return;
    if (typeof IntersectionObserver === 'undefined' || !containerRef.current) {
      setInView(true);
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.height > 0 && rect.top < window.innerHeight + 220 && rect.bottom > -220) {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '220px' },
    );
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [inView, lazy]);

  // Resolve next available image tier:
  // 1. User's private storage path (short-lived 1-hour signed URL) or direct user photo
  // 2. Catalog image_url
  // 3. Curated / Wikipedia / Wikimedia Commons lookup
  // 4. Neutral botanical SVG illustration
  useEffect(() => {
    if (!inView) return;

    let cancelled = false;

    if (privateStoragePath && !failedUrls.includes(privateStoragePath)) {
      setIsResolving(true);
      setImgLoaded(false);

      void getSignedPlantPhotoUrl(privateStoragePath)
        .then((signedUrl) => {
          if (cancelled) return;
          if (!signedUrl || failedUrls.includes(signedUrl)) {
            setFailedUrls((prev) =>
              prev.includes(privateStoragePath) ? prev : [...prev, privateStoragePath],
            );
            return;
          }
          setResolved({
            imageUrl: signedUrl,
            source: 'user_photo',
            cached: true,
          });
          if (
            currentSrcRef.current === signedUrl &&
            imgElRef.current &&
            imgElRef.current.complete &&
            imgElRef.current.naturalWidth > 0
          ) {
            setImgLoaded(true);
          }
          setAllExhausted(false);
          setIsResolving(false);
          // Intentionally do NOT call onResolvedUrl with an expiring signed URL so DB keeps the storage path
        })
        .catch(() => {
          if (cancelled) return;
          setFailedUrls((prev) =>
            prev.includes(privateStoragePath) ? prev : [...prev, privateStoragePath],
          );
        });

      return () => {
        cancelled = true;
      };
    }

    const imm = getImmediatePlantImage(
      cleanCommon,
      cleanSci,
      privateStoragePath ? undefined : userPhotoUrl,
      effectiveCatalogUrl,
      failedUrls,
    );
    if (imm && imm.imageUrl) {
      setResolved(imm);
      if (
        currentSrcRef.current === imm.imageUrl &&
        imgElRef.current &&
        imgElRef.current.complete &&
        imgElRef.current.naturalWidth > 0
      ) {
        setImgLoaded(true);
      }
      setAllExhausted(false);
      setIsResolving(false);
      if (
        imm.source !== 'botanical_svg' &&
        !imm.imageUrl.includes('/storage/v1/object/sign/') &&
        !imm.imageUrl.startsWith('data:image/') &&
        notifiedUrlRef.current !== imm.imageUrl
      ) {
        notifiedUrlRef.current = imm.imageUrl;
        onResolvedUrlRef.current?.(imm.imageUrl);
        onResolvedImageRef.current?.(imm);
      }
      return;
    }

    setIsResolving(true);
    setImgLoaded(false);

    void resolvePlantImage(
      cleanCommon,
      cleanSci,
      privateStoragePath ? undefined : userPhotoUrl,
      {
        catalogImageUrl: effectiveCatalogUrl,
        category: cleanCat,
        excludeUrls: failedUrls,
      },
    )
      .then((result) => {
        if (cancelled) return;
        if (
          result.imageUrl &&
          result.source !== 'botanical_svg' &&
          !isPlaceholderCatalogImage(result.imageUrl) &&
          !failedUrls.includes(result.imageUrl)
        ) {
          setResolved(result);
          if (
            currentSrcRef.current === result.imageUrl &&
            imgElRef.current &&
            imgElRef.current.complete &&
            imgElRef.current.naturalWidth > 0
          ) {
            setImgLoaded(true);
          }
          setAllExhausted(false);
          if (
            !result.imageUrl.includes('/storage/v1/object/sign/') &&
            !result.imageUrl.startsWith('data:image/') &&
            notifiedUrlRef.current !== result.imageUrl
          ) {
            notifiedUrlRef.current = result.imageUrl;
            onResolvedUrlRef.current?.(result.imageUrl);
            onResolvedImageRef.current?.(result);
          }
        } else {
          setResolved(null);
          setAllExhausted(true);
        }
        setIsResolving(false);
      })
      .catch(() => {
        if (cancelled) return;
        setResolved(null);
        setAllExhausted(true);
        setIsResolving(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    inView,
    cleanCommon,
    cleanSci,
    userPhotoUrl,
    effectiveCatalogUrl,
    privateStoragePath,
    cleanCat,
    failedUrlsKey,
  ]);

  const src = resolved?.imageUrl || null;
  const variant = pickArtVariant(category, commonName);
  const showFallbackSvg = allExhausted || (!isResolving && !src);

  const handleImgRef = useCallback((el: HTMLImageElement | null) => {
    imgElRef.current = el;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, []);

  // Sync currentSrcRef and immediately mark already-cached/complete images as loaded
  useEffect(() => {
    currentSrcRef.current = src;
    if (!src) return;
    const el = imgElRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, [src]);

  // Hard 8-second cap so loading state always ends in a loaded photo or the fallback illustration
  useEffect(() => {
    if (!inView || showFallbackSvg || (!isResolving && imgLoaded)) return;
    const timer = window.setTimeout(() => {
      setIsResolving(false);
      setResolved(null);
      setAllExhausted(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [inView, showFallbackSvg, isResolving, imgLoaded, src, failedUrlsKey]);

  // If caller already passes explicit height/aspect in className (e.g. "w-12 h-12" or "aspect-square"), honor caller unless default aspect requested cleanly
  const hasExplicitSizing = /\b(aspect-|h-\d+|h-full)\b/.test(className);
  const effectiveAspect = hasExplicitSizing && aspectClassName === 'aspect-[4/3]' ? '' : aspectClassName;

  return (
    <div
      ref={containerRef}
      data-image-source={showFallbackSvg ? 'botanical_svg' : resolved?.source || 'loading'}
      className={`relative overflow-hidden bg-stone-100 dark:bg-stone-800/70 ${effectiveAspect} ${className}`.trim()}
    >
      {showFallbackSvg ? (
        <BotanicalFallbackIllustration variant={variant} label={safeAlt} />
      ) : (
        <>
          {(isResolving || !imgLoaded) && (
            <div
              data-testid="plant-image-skeleton"
              aria-hidden="true"
              className="absolute inset-0 animate-pulse bg-gradient-to-br from-stone-200/80 via-stone-100 to-emerald-50/70 dark:from-stone-800 dark:via-stone-800/70 dark:to-emerald-950/40"
            />
          )}
          {src && (
            <img
              ref={handleImgRef}
              src={src}
              alt={safeAlt}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={() => setImgLoaded(true)}
              onError={() => {
                setImgLoaded(false);
                setIsResolving(true);
                setResolved(null);
                setFailedUrls((prev) => {
                  const next = prev.includes(src) ? [...prev] : [...prev, src];
                  if (
                    resolved?.source === 'user_photo' &&
                    privateStoragePath &&
                    !next.includes(privateStoragePath)
                  ) {
                    next.push(privateStoragePath);
                  }
                  return next;
                });
              }}
              className={`w-full h-full object-cover transition-opacity duration-300 ${
                imgLoaded ? 'opacity-100' : 'opacity-0'
              } ${imgClassName}`.trim()}
            />
          )}
        </>
      )}
    </div>
  );
});
PlantImage.displayName = 'PlantImage';
