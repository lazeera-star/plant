/**
 * Single shared source of truth for locally bundled studio botanical photography.
 * Imported by both client (`src/lib/plantImageResolver.ts`) and server (`server/plantImages.ts`).
 */
export const CURATED_PLANT_IMAGE_PATHS = {
  monstera: '/src/assets/images/plant_monstera_deliciosa_1795509821621.webp',
  peaceLily: '/src/assets/images/plant_peace_lily_1795509820178.webp',
  snakePlant: '/src/assets/images/plant_snake_plant_1795509820760.webp',
  tulsi: '/src/assets/images/plant_tulsi_basil_1795509821622.webp',
  goldenPothos: '/src/assets/images/plant_golden_pothos_1797148751686.webp',
  aloeVera: '/src/assets/images/plant_aloe_vera_1797148754193.webp',
  arecaPalm: '/src/assets/images/plant_areca_palm_1797148753559.webp',
  jadePlant: '/src/assets/images/plant_jade_plant_1797148754649.webp',
  zzPlant: '/src/assets/images/plant_zz_plant_1797148754388.webp',
  heroConservatory: '/src/assets/images/hero_botanical_conservatory_1795509819807.webp',
} as const;

export const CURATED_PLANT_IMAGES: Record<string, string> = {
  // Monstera
  'monstera deliciosa': CURATED_PLANT_IMAGE_PATHS.monstera,
  'monstera': CURATED_PLANT_IMAGE_PATHS.monstera,
  'swiss cheese plant': CURATED_PLANT_IMAGE_PATHS.monstera,
  // Peace Lily
  'peace lily': CURATED_PLANT_IMAGE_PATHS.peaceLily,
  'spathiphyllum wallisii': CURATED_PLANT_IMAGE_PATHS.peaceLily,
  'spathiphyllum': CURATED_PLANT_IMAGE_PATHS.peaceLily,
  // Snake Plant
  'snake plant': CURATED_PLANT_IMAGE_PATHS.snakePlant,
  'mother in laws tongue': CURATED_PLANT_IMAGE_PATHS.snakePlant,
  'dracaena trifasciata': CURATED_PLANT_IMAGE_PATHS.snakePlant,
  'sansevieria trifasciata': CURATED_PLANT_IMAGE_PATHS.snakePlant,
  // Tulsi / Holy Basil
  'tulsi': CURATED_PLANT_IMAGE_PATHS.tulsi,
  'holy basil': CURATED_PLANT_IMAGE_PATHS.tulsi,
  'tulsi holy basil': CURATED_PLANT_IMAGE_PATHS.tulsi,
  'ocimum tenuiflorum': CURATED_PLANT_IMAGE_PATHS.tulsi,
  'ocimum sanctum': CURATED_PLANT_IMAGE_PATHS.tulsi,
  // Golden Pothos / Money Plant
  'golden pothos': CURATED_PLANT_IMAGE_PATHS.goldenPothos,
  'money plant': CURATED_PLANT_IMAGE_PATHS.goldenPothos,
  'pothos': CURATED_PLANT_IMAGE_PATHS.goldenPothos,
  'devils ivy': CURATED_PLANT_IMAGE_PATHS.goldenPothos,
  'epipremnum aureum': CURATED_PLANT_IMAGE_PATHS.goldenPothos,
  // Aloe Vera
  'aloe vera': CURATED_PLANT_IMAGE_PATHS.aloeVera,
  'aloe barbadensis miller': CURATED_PLANT_IMAGE_PATHS.aloeVera,
  'aloe barbadensis': CURATED_PLANT_IMAGE_PATHS.aloeVera,
  // Areca Palm
  'areca palm': CURATED_PLANT_IMAGE_PATHS.arecaPalm,
  'butterfly palm': CURATED_PLANT_IMAGE_PATHS.arecaPalm,
  'dypsis lutescens': CURATED_PLANT_IMAGE_PATHS.arecaPalm,
  'chrysalidocarpus lutescens': CURATED_PLANT_IMAGE_PATHS.arecaPalm,
  // Jade Plant
  'jade plant': CURATED_PLANT_IMAGE_PATHS.jadePlant,
  'crassula ovata': CURATED_PLANT_IMAGE_PATHS.jadePlant,
  // ZZ Plant
  'zz plant': CURATED_PLANT_IMAGE_PATHS.zzPlant,
  'zamioculcas zamiifolia': CURATED_PLANT_IMAGE_PATHS.zzPlant,
};
