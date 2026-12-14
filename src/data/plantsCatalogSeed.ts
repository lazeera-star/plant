import type { LightNeedLevel, PlantCatalogItem, PlantDifficulty } from '../types';
import { CURATED_PLANT_IMAGE_PATHS } from '../lib/curatedPlantImages';
import catalogBackfillData from './catalogImageBackfill.json';
import { INDIAN_EXPANDED_PLANT_RECORDS } from './indianPlantsCatalogData';

type BackfillEntry = {
  imageUrl: string;
  source: 'wikipedia' | 'wikimedia_commons';
  author?: string;
  license?: string;
  attribution?: string;
  attributionUrl?: string;
};

const BACKFILL_MAP = catalogBackfillData as Record<string, BackfillEntry>;

function normalizeBackfillKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

type SeedRow = readonly [
  commonName: string,
  scientificName: string,
  family: string,
  category: 'Aroid & Tropical' | 'Succulent & Cactus' | 'Fern & Palm' | 'Flowering & Garden' | 'Herb & Edible' | 'Foliage & Tree',
  lightNeeds: LightNeedLevel,
  waterFrequencyDays: number,
  humidity: string,
  temperatureRange: string,
  fertilizingIntervalDays: number,
  pruningIntervalDays: number,
  petSafe: boolean,
  toxicityToPets: string,
  difficulty: PlantDifficulty,
  indoorOutdoor: 'indoor' | 'outdoor' | 'both',
  careSummary: string,
  imageOverride?: string,
];

const LIGHT_DESCRIPTIONS: Record<LightNeedLevel, string> = {
  bright_direct: 'Bright direct sunlight (4–6+ hours daily)',
  bright_indirect: 'Bright indirect filtered daylight',
  medium: 'Medium ambient indoor light or morning sun',
  low: 'Low to medium indirect indoor light',
};

const CATEGORY_IMAGES: Record<SeedRow[3], string> = {
  'Aroid & Tropical': '/images/catalog/aroid.svg',
  'Succulent & Cactus': '/images/catalog/succulent.svg',
  'Fern & Palm': '/images/catalog/fern_palm.svg',
  'Flowering & Garden': '/images/catalog/flowering.svg',
  'Herb & Edible': '/images/catalog/herb_edible.svg',
  'Foliage & Tree': '/images/catalog/foliage.svg',
};

export function toCatalogSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

const RAW_SEED_PLANTS: readonly SeedRow[] = [
  // --- Aroid & Tropical (34) ---
  ['Monstera Deliciosa', 'Monstera deliciosa', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '55%–70%', '18°C–29°C', 30, 60, false, 'Toxic to cats and dogs (calcium oxalate crystals).', 'easy', 'indoor', 'Thrives near a bright window with a moss pole; let top 5 cm of chunky aroid soil dry before watering.', CURATED_PLANT_IMAGE_PATHS.monstera],
  ['Swiss Cheese Vine', 'Monstera adansonii', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 6, '60%–75%', '18°C–28°C', 28, 45, false, 'Toxic to dogs and cats if chewed.', 'easy', 'indoor', 'Trailing or climbing fenestrated aroid; prefers high humidity and evenly moist chunky bark mix.'],
  ['Peace Lily', 'Spathiphyllum wallisii', 'Araceae', 'Flowering & Garden', 'medium', 5, '50%–65%', '18°C–27°C', 42, 30, false, 'Mildly toxic to cats and dogs (oral irritation).', 'easy', 'indoor', 'Droops slightly when thirsty and rebounds quickly; keeps glossy dark foliage in medium indoor light.', CURATED_PLANT_IMAGE_PATHS.peaceLily],
  ['Golden Pothos', 'Epipremnum aureum', 'Araceae', 'Aroid & Tropical', 'medium', 8, '40%–60%', '17°C–30°C', 35, 45, false, 'Toxic to cats and dogs if ingested.', 'easy', 'indoor', 'Resilient trailing vine; water when top 3–4 cm feels dry and prune runners to encourage fullness.', CURATED_PLANT_IMAGE_PATHS.goldenPothos],
  ['Marble Queen Pothos', 'Epipremnum aureum Marble Queen', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '45%–60%', '18°C–28°C', 30, 45, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Needs brighter indirect light than green pothos to preserve crisp cream variegation.'],
  ['Neon Pothos', 'Epipremnum aureum Neon', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '45%–60%', '18°C–28°C', 30, 45, false, 'Toxic to pets if chewed.', 'easy', 'indoor', 'Chartreuse leaves stay brightest near an east or bright living room window.'],
  ['Satin Pothos', 'Scindapsus pictus', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 9, '50%–65%', '18°C–27°C', 35, 60, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Velvety silver-speckled leaves curl gently when dry; prefers well-aerated soil.'],
  ['Heartleaf Philodendron', 'Philodendron hederaceum', 'Araceae', 'Aroid & Tropical', 'medium', 7, '45%–65%', '18°C–28°C', 30, 45, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Fast-growing heart-shaped vine adaptable to shelves or hanging baskets.'],
  ['Philodendron Brasil', 'Philodendron hederaceum Brasil', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '45%–65%', '18°C–28°C', 30, 45, false, 'Toxic to pets.', 'easy', 'indoor', 'Variegated lime-and-emerald vine that appreciates filtered daylight.'],
  ['Pink Princess Philodendron', 'Philodendron erubescens Pink Princess', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '60%–75%', '19°C–27°C', 28, 60, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Provide bright indirect light and steady 60%+ humidity for strong pink variegation.'],
  ['Birkin Philodendron', 'Philodendron Birkin', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '50%–65%', '18°C–28°C', 30, 60, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Compact self-heading rosette with crisp white pinstripes; avoid soggy soil.'],
  ['Red Emerald Philodendron', 'Philodendron erubescens', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '55%–70%', '18°C–28°C', 30, 45, false, 'Toxic to pets.', 'easy', 'indoor', 'Vigorous burgundy-stemmed climber suited to a cedar or moss support pole.'],
  ['ZZ Plant', 'Zamioculcas zamiifolia', 'Araceae', 'Aroid & Tropical', 'low', 16, '30%–55%', '16°C–29°C', 60, 90, false, 'Toxic to cats, dogs, and humans if ingested.', 'easy', 'indoor', 'Stores water in thick rhizomes; wait until soil dries completely before watering sparingly.', CURATED_PLANT_IMAGE_PATHS.zzPlant],
  ['Raven ZZ Plant', 'Zamioculcas zamiifolia Dowon', 'Araceae', 'Aroid & Tropical', 'low', 16, '30%–55%', '16°C–29°C', 60, 90, false, 'Toxic to pets if chewed.', 'easy', 'indoor', 'New lime shoots mature to glossy black; thrives even in dim rooms if never overwatered.'],
  ['Chinese Evergreen', 'Aglaonema commutatum', 'Araceae', 'Aroid & Tropical', 'low', 9, '50%–65%', '18°C–28°C', 40, 60, false, 'Toxic to dogs and cats.', 'easy', 'indoor', 'Patterned silver-green leaves thrive in low-to-medium office or bedroom light.'],
  ['Red Aglaonema', 'Aglaonema Siam Aurora', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '50%–65%', '18°C–28°C', 35, 60, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Vibrant pink-red margins deepen in bright indirect light; water when top 3 cm is dry.'],
  ['Arrowhead Plant', 'Syngonium podophyllum', 'Araceae', 'Aroid & Tropical', 'medium', 6, '55%–70%', '18°C–27°C', 30, 40, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Pinch stems for a bushy tabletop mound or let climb into mature lobed leaves.'],
  ['Pink Syngonium', 'Syngonium podophyllum Neon Robusta', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 6, '55%–70%', '18°C–27°C', 30, 45, false, 'Toxic to pets.', 'easy', 'indoor', 'Blush-pink foliage stays vivid in bright filtered light and light moisture.'],
  ['Dumb Cane', 'Dieffenbachia seguine', 'Araceae', 'Aroid & Tropical', 'medium', 7, '50%–65%', '18°C–28°C', 30, 60, false, 'Strongly toxic to pets and children (keep out of reach).', 'easy', 'indoor', 'Broad cream-and-green speckled leaves; rotate pot weekly for balanced upright growth.'],
  ['Alocasia Polly', 'Alocasia amazonica', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 6, '65%–80%', '19°C–27°C', 28, 60, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Keep evenly moist (never boggy) with warm air and high humidity; may rest in winter.'],
  ['Alocasia Frydek', 'Alocasia micholitziana', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 6, '65%–80%', '20°C–27°C', 28, 60, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Velvety emerald leaves with bright white veins; mist surroundings and avoid cold drafts.'],
  ['Regal Shield Alocasia', 'Alocasia Regal Shields', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '60%–75%', '18°C–29°C', 28, 60, false, 'Toxic to pets.', 'moderate', 'both', 'Dramatic dark bronze-green leaves; appreciates warm patio shade or bright living room corners.'],
  ['Calathea Medallion', 'Goeppertia veitchiana', 'Marantaceae', 'Aroid & Tropical', 'medium', 5, '60%–75%', '18°C–26°C', 35, 60, true, 'Non-toxic and pet-safe for cats and dogs.', 'moderate', 'indoor', 'Prayer plant that raises leaves at night; prefers filtered or rainwater and steady humidity.'],
  ['Rattlesnake Plant', 'Goeppertia insignis', 'Marantaceae', 'Aroid & Tropical', 'medium', 6, '55%–70%', '18°C–27°C', 35, 60, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'Wavy purple-backed leaves; the hardiest prayer plant for beginners.'],
  ['Calathea Orbifolia', 'Goeppertia orbifolia', 'Marantaceae', 'Aroid & Tropical', 'bright_indirect', 5, '65%–80%', '19°C–26°C', 35, 60, true, 'Pet-safe for cats and dogs.', 'moderate', 'indoor', 'Large silver-striped round leaves sensitive to tap fluoride and dry heater air.'],
  ['Pinstripe Calathea', 'Goeppertia ornata', 'Marantaceae', 'Aroid & Tropical', 'medium', 5, '65%–80%', '19°C–26°C', 35, 60, true, 'Non-toxic to cats and dogs.', 'expert', 'indoor', 'Requires high ambient humidity and distilled/rainwater to prevent crispy leaf tips.'],
  ['Prayer Plant', 'Maranta leuconeura', 'Marantaceae', 'Aroid & Tropical', 'medium', 5, '60%–75%', '18°C–26°C', 30, 45, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'Crimson herringbone veins; leaves fold upward each evening in response to light changes.'],
  ['Stromanthe Triostar', 'Stromanthe thalia Triostar', 'Marantaceae', 'Aroid & Tropical', 'bright_indirect', 5, '65%–80%', '19°C–27°C', 30, 60, true, 'Non-toxic to cats and dogs.', 'moderate', 'indoor', 'Cream, green, and magenta foliage thrives in humid bathrooms or grouped plant corners.'],
  ['Flamingo Flower', 'Anthurium andraeanum', 'Araceae', 'Flowering & Garden', 'bright_indirect', 7, '60%–75%', '19°C–28°C', 28, 45, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Glossy red spathes bloom year-round in bright filtered light and airy orchid-bark mix.'],
  ['Crystal Anthurium', 'Anthurium clarinervium', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '65%–80%', '19°C–27°C', 30, 60, false, 'Toxic to pets.', 'moderate', 'indoor', 'Velvet heart-shaped foliage; demands ultra-chunky bark mix and strong airflow.'],
  ['Cast Iron Plant', 'Aspidistra elatior', 'Asparagaceae', 'Foliage & Tree', 'low', 12, '35%–55%', '12°C–28°C', 60, 90, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'both', 'Virtually indestructible foliage that tolerates dim hallways and occasional missed waterings.'],
  ['Watermelon Peperomia', 'Peperomia argyreia', 'Piperaceae', 'Aroid & Tropical', 'bright_indirect', 8, '50%–65%', '18°C–26°C', 40, 60, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Semi-succulent striped leaves; let top half of soil dry before watering lightly.'],
  ['Baby Rubber Plant', 'Peperomia obtusifolia', 'Piperaceae', 'Aroid & Tropical', 'medium', 9, '40%–60%', '18°C–27°C', 45, 60, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'indoor', 'Thick glossy leaves store moisture well; compact pet-friendly desk plant.'],
  ['Ripple Peperomia', 'Peperomia caperata', 'Piperaceae', 'Aroid & Tropical', 'medium', 8, '50%–65%', '18°C–26°C', 40, 60, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'Water from the base or rim to avoid wetting the dense crinkled crown.'],

  // --- Succulent & Cactus (32) ---
  ['Snake Plant', 'Dracaena trifasciata', 'Asparagaceae', 'Succulent & Cactus', 'low', 14, '30%–50%', '15°C–30°C', 60, 90, false, 'Mildly toxic to dogs and cats if ingested.', 'easy', 'both', 'Architectural upright blades; let soil dry thoroughly between light waterings.', CURATED_PLANT_IMAGE_PATHS.snakePlant],
  ['Moonshine Snake Plant', 'Dracaena trifasciata Moonshine', 'Asparagaceae', 'Succulent & Cactus', 'bright_indirect', 14, '30%–50%', '16°C–29°C', 60, 90, false, 'Mildly toxic to pets.', 'easy', 'indoor', 'Silvery pale-green leaves keep lightest tone in bright indirect window light.'],
  ['Cylindrical Snake Plant', 'Dracaena angolensis', 'Asparagaceae', 'Succulent & Cactus', 'bright_indirect', 15, '30%–50%', '16°C–30°C', 60, 90, false, 'Mildly toxic to pets.', 'easy', 'both', 'Spear-like succulent leaves need fast-draining sandy cactus mix.'],
  ['Aloe Vera', 'Aloe barbadensis miller', 'Asphodelaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '15°C–32°C', 60, 90, false, 'Sap is mildly toxic to cats and dogs if ingested.', 'easy', 'both', 'Thrives on sunny balconies or south windows; water deeply only after soil is bone dry.', CURATED_PLANT_IMAGE_PATHS.aloeVera],
  ['Jade Plant', 'Crassula ovata', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 12, '30%–50%', '15°C–27°C', 45, 75, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Woody bonsai-like stems with plump leaves; leaves wrinkle slightly when ready for water.', CURATED_PLANT_IMAGE_PATHS.jadePlant],
  ['String of Pearls', 'Curio rowleyanus', 'Asteraceae', 'Succulent & Cactus', 'bright_direct', 12, '30%–45%', '16°C–27°C', 45, 60, false, 'Toxic to cats, dogs, and humans.', 'moderate', 'indoor', 'Give bright overhead light on the crown and wait until pearls lose slight firmness before watering.'],
  ['String of Hearts', 'Ceropegia woodii', 'Apocynaceae', 'Succulent & Cactus', 'bright_indirect', 11, '35%–55%', '16°C–28°C', 45, 60, true, 'Non-toxic to cats and dogs.', 'easy', 'indoor', 'Delicate cascading silver-pink hearts; tuberous roots hate soggy winter pots.'],
  ['String of Bananas', 'Curio radicans', 'Asteraceae', 'Succulent & Cactus', 'bright_direct', 11, '30%–50%', '16°C–28°C', 45, 60, false, 'Mildly toxic to pets.', 'easy', 'both', 'Fast-trailing succulent tolerant of warm sunny windows and terrace shade.'],
  ['Echeveria Elegans', 'Echeveria elegans', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '12°C–29°C', 60, 90, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Blue-green powdery rosette; avoid getting water pooled inside center leaves.'],
  ['Black Prince Echeveria', 'Echeveria Black Prince', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '12°C–29°C', 60, 90, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Needs 5+ hours of bright direct sun for deep chocolate-plum leaf color.'],
  ['Zebra Haworthia', 'Haworthiopsis attenuata', 'Asphodelaceae', 'Succulent & Cactus', 'bright_indirect', 14, '30%–50%', '15°C–28°C', 60, 120, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'indoor', 'Compact white-striped rosette ideal for sunny desks and kitchen windowsills.'],
  ['Cooperi Haworthia', 'Haworthia cooperi', 'Asphodelaceae', 'Succulent & Cactus', 'bright_indirect', 14, '30%–50%', '15°C–27°C', 60, 120, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Translucent window-tipped leaves; prefers bright filtered light over scorching sun.'],
  ['Burro’s Tail', 'Sedum morganianum', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 13, '30%–45%', '15°C–28°C', 50, 90, true, 'Non-toxic and pet-safe.', 'moderate', 'both', 'Handle gently as plump blue-green leaves detach easily and propagate on dry soil.'],
  ['Ghost Plant', 'Graptopetalum paraguayense', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '10°C–30°C', 60, 90, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Opalescent lilac-gray rosettes that tolerate heat and crisp winter mornings outdoors.'],
  ['Panda Plant', 'Kalanchoe tomentosa', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 13, '30%–45%', '15°C–28°C', 50, 90, false, 'Toxic to cats and dogs if eaten.', 'easy', 'both', 'Fuzzy silver leaves edged in brown; avoid misting velvety foliage.'],
  ['Flapjack Succulent', 'Kalanchoe luciae', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '12°C–30°C', 60, 90, false, 'Toxic to pets.', 'easy', 'both', 'Broad paddle leaves blush scarlet red in bright outdoor or balcony sun.'],
  ['Hens and Chicks', 'Sempervivum tectorum', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '-10°C–28°C', 60, 90, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Hardy outdoor mat-forming alpine succulent thriving in gritty terracotta pots.'],
  ['Christmas Cactus', 'Schlumbergera bridgesii', 'Cactaceae', 'Flowering & Garden', 'bright_indirect', 8, '50%–65%', '15°C–24°C', 30, 60, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Forest epiphyte needing more frequent water than desert cacti and cool autumn nights to bloom.'],
  ['Thanksgiving Cactus', 'Schlumbergera truncata', 'Cactaceae', 'Flowering & Garden', 'bright_indirect', 8, '50%–65%', '15°C–24°C', 30, 60, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'Claw-toothed segments burst with winter flowers in bright indirect light.'],
  ['Bunny Ears Cactus', 'Opuntia microdasys', 'Cactaceae', 'Succulent & Cactus', 'bright_direct', 18, '20%–40%', '14°C–34°C', 60, 120, true, 'Non-toxic chemically, but fine glochid spines irritate skin and paws.', 'easy', 'both', 'Handle with tongs; thrive in bright south windows or covered sunny balconies.'],
  ['Golden Barrel Cactus', 'Kroenleinia grusonii', 'Cactaceae', 'Succulent & Cactus', 'bright_direct', 21, '20%–40%', '12°C–35°C', 75, 180, true, 'Non-toxic; sharp spines pose physical hazard to pets.', 'easy', 'both', 'Slow-growing ribbed globe cactus; water monthly in summer and pause in cold winter.'],
  ['Prickly Pear Cactus', 'Opuntia ficus-indica', 'Cactaceae', 'Succulent & Cactus', 'bright_direct', 18, '20%–45%', '10°C–36°C', 60, 120, true, 'Non-toxic chemically; keep away from curious paws due to spines.', 'easy', 'outdoor', 'Sun-loving architectural outdoor cactus needing ultra-gritty mineral soil.'],
  ['Moon Cactus', 'Gymnocalycium mihanovichii', 'Cactaceae', 'Succulent & Cactus', 'bright_indirect', 14, '25%–45%', '16°C–29°C', 60, 180, true, 'Non-toxic; small spines present.', 'easy', 'indoor', 'Grafted colorful top lacks chlorophyll; protect from harsh midday sunburn.'],
  ['Old Lady Cactus', 'Mammillaria hahniana', 'Cactaceae', 'Succulent & Cactus', 'bright_direct', 18, '20%–40%', '12°C–32°C', 60, 180, true, 'Non-toxic; soft-looking spines can prick.', 'easy', 'both', 'Produces a pink flower crown in spring after a dry, bright winter rest.'],
  ['African Milk Tree', 'Euphorbia trigona', 'Euphorbiaceae', 'Succulent & Cactus', 'bright_direct', 14, '30%–45%', '15°C–30°C', 60, 90, false, 'Toxic milky sap irritates skin, eyes, and pets.', 'easy', 'both', 'Ribbed cactus-like succulent stem; wear gloves if pruning.'],
  ['Pencil Cactus', 'Euphorbia tirucalli', 'Euphorbiaceae', 'Succulent & Cactus', 'bright_direct', 16, '25%–45%', '15°C–32°C', 60, 90, false, 'Toxic white latex sap harmful to pets and eyes.', 'easy', 'both', 'Coral-like branching succulent that glows orange-red in bright sun.'],
  ['Crown of Thorns', 'Euphorbia milii', 'Euphorbiaceae', 'Flowering & Garden', 'bright_direct', 10, '30%–50%', '16°C–32°C', 35, 75, false, 'Toxic sap and thorny stems.', 'easy', 'both', 'Blooms nearly continuously when placed in bright direct window or balcony sun.'],
  ['Ponytail Palm', 'Beaucarnea recurvata', 'Asparagaceae', 'Succulent & Cactus', 'bright_direct', 16, '30%–50%', '15°C–30°C', 60, 120, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'both', 'Swollen caudex base stores water for weeks; thrives in sunny rooms with minimal watering.'],
  ['Blue Glow Agave', 'Agave attenuata', 'Asparagaceae', 'Succulent & Cactus', 'bright_direct', 16, '25%–45%', '12°C–34°C', 60, 120, false, 'Mildly toxic sap to pets.', 'easy', 'outdoor', 'Spineless Fox Tail agave suited to bright patios and xeriscape containers.'],
  ['Desert Rose', 'Adenium obesum', 'Apocynaceae', 'Flowering & Garden', 'bright_direct', 10, '30%–50%', '18°C–35°C', 30, 90, false, 'Toxic sap to cats, dogs, and humans.', 'moderate', 'both', 'Sculptural caudex and trumpet blooms; requires 6+ hours sun and very gritty soil.'],
  ['Moss Rose', 'Portulaca grandiflora', 'Portulacaceae', 'Flowering & Garden', 'bright_direct', 6, '30%–50%', '18°C–36°C', 28, 30, false, 'Toxic to cats and dogs.', 'easy', 'outdoor', 'Heat-hardy flowering groundcover whose blooms open wide in full balcony sun.'],
  ['Split Rock', 'Pleiospilos nelii', 'Aizoaceae', 'Succulent & Cactus', 'bright_direct', 28, '20%–35%', '14°C–29°C', 90, 180, true, 'Non-toxic and pet-safe.', 'expert', 'indoor', 'Mesemb mimicry succulent; never water while old outer leaf pair is still plump.'],

  // --- Fern & Palm (22) ---
  ['Areca Palm', 'Dypsis lutescens', 'Arecaceae', 'Fern & Palm', 'bright_indirect', 6, '50%–65%', '18°C–29°C', 30, 60, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'both', 'Feathery clustering palm; keep evenly lightly moist and wipe fronds to deter spider mites.', CURATED_PLANT_IMAGE_PATHS.arecaPalm],
  ['Parlor Palm', 'Chamaedorea elegans', 'Arecaceae', 'Fern & Palm', 'medium', 7, '45%–60%', '16°C–27°C', 45, 75, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Compact shade-tolerant indoor palm suited to living rooms and shaded corners.'],
  ['Kentia Palm', 'Howea forsteriana', 'Arecaceae', 'Fern & Palm', 'medium', 8, '45%–60%', '15°C–28°C', 45, 90, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Graceful single-trunked palm tolerant of lower light and cooler rooms.'],
  ['Majesty Palm', 'Ravenea rivularis', 'Arecaceae', 'Fern & Palm', 'bright_indirect', 5, '55%–70%', '18°C–29°C', 28, 60, true, 'Non-toxic and safe for pets.', 'moderate', 'both', 'Thirsty tropical palm preferring moist soil, rich magnesium feed, and bright filtered sun.'],
  ['Lady Palm', 'Rhapis excelsa', 'Arecaceae', 'Fern & Palm', 'medium', 8, '45%–65%', '15°C–29°C', 45, 90, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'both', 'Slow-growing fan palm that handles indoor shade and covered patios gracefully.'],
  ['Sago Palm', 'Cycas revoluta', 'Cycadaceae', 'Fern & Palm', 'bright_direct', 10, '35%–55%', '15°C–32°C', 60, 120, false, 'HIGHLY TOXIC to dogs and cats (especially seeds). Keep out of pet homes.', 'moderate', 'both', 'Prehistoric cycad thriving on bright sunny patios; water when top 5 cm dries.'],
  ['Boston Fern', 'Nephrolepis exaltata', 'Nephrolepidaceae', 'Fern & Palm', 'medium', 4, '60%–80%', '16°C–26°C', 30, 45, true, 'Non-toxic and safe for cats and dogs.', 'moderate', 'both', 'Lush arching fronds love bathrooms or humid corners; never let rootball dry completely.'],
  ['Kimberly Queen Fern', 'Nephrolepis obliterata', 'Nephrolepidaceae', 'Fern & Palm', 'bright_indirect', 5, '50%–65%', '16°C–28°C', 35, 60, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'More upright and forgiving of indoor air than Boston Fern.'],
  ['Maidenhair Fern', 'Adiantum raddianum', 'Pteridaceae', 'Fern & Palm', 'medium', 3, '65%–85%', '17°C–25°C', 30, 45, true, 'Non-toxic and pet-safe.', 'expert', 'indoor', 'Delicate papery fronds wilt rapidly if dried out; thrives in humid bathrooms or pebble trays.'],
  ['Bird’s Nest Fern', 'Asplenium nidus', 'Aspleniaceae', 'Fern & Palm', 'medium', 5, '60%–75%', '18°C–27°C', 35, 75, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Ripple-edged apple-green rosette; water around the soil rim, never into the center crown.'],
  ['Blue Star Fern', 'Phlebodium aureum', 'Polypodiaceae', 'Fern & Palm', 'medium', 6, '55%–70%', '17°C–27°C', 40, 75, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Powdery blue-green fronds tolerate slightly drier indoor air than typical ferns.'],
  ['Staghorn Fern', 'Platycerium bifurcatum', 'Polypodiaceae', 'Fern & Palm', 'bright_indirect', 7, '60%–75%', '16°C–27°C', 40, 90, true, 'Non-toxic and pet-safe.', 'moderate', 'both', 'Epiphytic fern often mounted on wood plaques; soak root shield weekly in warm water.'],
  ['Rabbit’s Foot Fern', 'Davallia fejeensis', 'Davalliaceae', 'Fern & Palm', 'medium', 5, '55%–75%', '17°C–26°C', 35, 60, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Furry creeping rhizomes drape over pot rims; keep soil lightly moist and well drained.'],
  ['Button Fern', 'Pellaea rotundifolia', 'Pteridaceae', 'Fern & Palm', 'medium', 6, '50%–65%', '16°C–26°C', 40, 60, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Glossy coin-shaped leaflets tolerate moderate humidity better than delicate ferns.'],
  ['Asparagus Fern', 'Asparagus setaceus', 'Asparagaceae', 'Fern & Palm', 'bright_indirect', 5, '50%–65%', '16°C–27°C', 30, 45, false, 'Berries and sap mildly toxic to pets.', 'easy', 'both', 'Lacy cloud-like plumes actually related to lilies; keep evenly moist.'],
  ['Foxtail Fern', 'Asparagus densiflorus Myersii', 'Asparagaceae', 'Fern & Palm', 'bright_direct', 7, '40%–60%', '14°C–30°C', 35, 60, false, 'Mildly toxic to dogs and cats.', 'easy', 'both', 'Plumed bottlebrush stems handle sunny balconies and porous container mixes.'],
  ['Crispy Wave Fern', 'Asplenium nidus Crispy Wave', 'Aspleniaceae', 'Fern & Palm', 'medium', 6, '55%–70%', '17°C–26°C', 40, 90, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Pleated upright lime fronds great for tabletops and humid study rooms.'],
  ['Crocodile Fern', 'Microsorum musifolium', 'Polypodiaceae', 'Fern & Palm', 'medium', 5, '60%–75%', '18°C–27°C', 35, 75, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Embossed scaly leaf texture; loves soft light and gentle moisture.'],
  ['Bamboo Palm', 'Chamaedorea seifrizii', 'Arecaceae', 'Fern & Palm', 'medium', 7, '50%–65%', '17°C–28°C', 40, 75, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Reed-like canes filter indoor spaces and thrive away from harsh sun.'],
  ['Cat Palm', 'Chamaedorea cataractarum', 'Arecaceae', 'Fern & Palm', 'bright_indirect', 5, '55%–75%', '17°C–28°C', 35, 75, true, 'Non-toxic and pet-safe.', 'moderate', 'both', 'Dense clumping stream-bank palm preferring consistent moisture and bright filtered light.'],
  ['Lemon Button Fern', 'Nephrolepis cordifolia Duffii', 'Nephrolepidaceae', 'Fern & Palm', 'medium', 5, '55%–70%', '16°C–26°C', 35, 60, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Petite rounded leaflets with a subtle citrus scent when gently brushed.'],
  ['Ponytail Cycad Palm', 'Zamia furfuracea', 'Zamiaceae', 'Fern & Palm', 'bright_direct', 12, '35%–55%', '15°C–32°C', 60, 120, false, 'Highly toxic to dogs and cats if ingested.', 'moderate', 'outdoor', 'Cardboard palm with stiff leathery leaves suited to sunny porches and gardens.'],

  // --- Foliage & Tree (28) ---
  ['Fiddle Leaf Fig', 'Ficus lyrata', 'Moraceae', 'Foliage & Tree', 'bright_indirect', 9, '45%–60%', '18°C–28°C', 30, 90, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Prefers a steady bright window spot without drafts; water thoroughly only when top 5 cm dries.'],
  ['Rubber Plant', 'Ficus elastica', 'Moraceae', 'Foliage & Tree', 'bright_indirect', 9, '40%–60%', '16°C–29°C', 35, 75, false, 'Sap mildly toxic to pets.', 'easy', 'both', 'Thick burgundy or emerald leaves; wipe dust regularly for strong photosynthesis.'],
  ['Ruby Rubber Tree', 'Ficus elastica Ruby', 'Moraceae', 'Foliage & Tree', 'bright_indirect', 9, '45%–60%', '18°C–28°C', 35, 75, false, 'Mildly toxic sap.', 'easy', 'indoor', 'Pink-and-cream variegated foliage needs bright window light to stay vivid.'],
  ['Weeping Fig', 'Ficus benjamina', 'Moraceae', 'Foliage & Tree', 'bright_indirect', 7, '45%–60%', '17°C–27°C', 35, 60, false, 'Toxic to pets.', 'moderate', 'both', 'Dislikes frequent relocation; keep in one consistent bright spot.'],
  ['Ficus Audrey', 'Ficus benghalensis', 'Moraceae', 'Foliage & Tree', 'bright_indirect', 9, '45%–65%', '18°C–29°C', 35, 90, false, 'Sap mildly toxic to pets.', 'easy', 'indoor', 'Velvety matte green leaves with cream veins; far more forgiving than Fiddle Leaf Fig.'],
  ['Money Tree', 'Pachira aquatica', 'Malvaceae', 'Foliage & Tree', 'bright_indirect', 8, '50%–65%', '18°C–28°C', 35, 60, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'indoor', 'Braided trunk tree preferring deep watering only when top 4–5 cm dries out.'],
  ['Umbrella Tree', 'Heptapleurum arboricola', 'Araliaceae', 'Foliage & Tree', 'bright_indirect', 8, '45%–60%', '16°C–28°C', 35, 60, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Glossy palmate leaflets adapt easily to bright rooms or shaded balconies.'],
  ['Bird of Paradise', 'Strelitzia nicolai', 'Strelitziaceae', 'Foliage & Tree', 'bright_direct', 7, '50%–65%', '18°C–30°C', 28, 90, false, 'Mildly toxic to dogs and cats.', 'moderate', 'both', 'Giant banana-like leaves thrive with 4+ hours of bright window sun and warm air.'],
  ['Corn Plant', 'Dracaena fragrans', 'Asparagaceae', 'Foliage & Tree', 'medium', 10, '40%–55%', '17°C–28°C', 45, 90, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Cane-stemmed tree that prefers filtered water to prevent brown leaf tips.'],
  ['Dragon Tree', 'Dracaena marginata', 'Asparagaceae', 'Foliage & Tree', 'medium', 10, '35%–55%', '17°C–29°C', 45, 90, false, 'Toxic to dogs and cats.', 'easy', 'indoor', 'Spiky red-edged ribbons tolerate low-to-bright rooms; avoid soggy pots.'],
  ['Song of India', 'Dracaena reflexa', 'Asparagaceae', 'Foliage & Tree', 'bright_indirect', 9, '45%–60%', '18°C–29°C', 45, 75, false, 'Toxic to pets.', 'easy', 'both', 'Gold-margined whorls grow dense in bright indirect window light.'],
  ['Lucky Bamboo', 'Dracaena sanderiana', 'Asparagaceae', 'Foliage & Tree', 'medium', 7, '45%–65%', '18°C–29°C', 45, 90, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Grows in pebbles with fresh chlorine-free water refreshed weekly, or moist potting soil.'],
  ['Spineless Yucca', 'Yucca gigantea', 'Asparagaceae', 'Foliage & Tree', 'bright_direct', 14, '30%–50%', '14°C–32°C', 60, 120, false, 'Toxic to dogs and cats.', 'easy', 'both', 'Sturdy sword-leaf cane thriving in sunny corners and dry soil intervals.'],
  ['Norfolk Island Pine', 'Araucaria heterophylla', 'Araucariaceae', 'Foliage & Tree', 'bright_indirect', 7, '50%–65%', '15°C–24°C', 45, 120, false, 'Mildly toxic to pets.', 'moderate', 'indoor', 'Soft-needled indoor conifer needing bright light and misting in dry heated homes.'],
  ['Croton Petra', 'Codiaeum variegatum', 'Euphorbiaceae', 'Foliage & Tree', 'bright_direct', 6, '55%–70%', '18°C–30°C', 30, 60, false, 'Toxic sap to cats and dogs.', 'moderate', 'both', 'Fiery red, gold, and green leaves require strong sunlight to maintain vivid color.'],
  ['Polka Dot Plant', 'Hypoestes phyllostachya', 'Acanthaceae', 'Foliage & Tree', 'bright_indirect', 5, '50%–65%', '18°C–26°C', 28, 30, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Pinch flower spikes and leggy shoots often to keep pink-speckled foliage bushy.'],
  ['Nerve Plant', 'Fittonia albivenis', 'Acanthaceae', 'Foliage & Tree', 'medium', 4, '65%–80%', '18°C–26°C', 35, 45, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Dramatically faints when dry and perks back up within an hour of watering; loves terrariums.'],
  ['String of Turtles', 'Peperomia prostrata', 'Piperaceae', 'Foliage & Tree', 'bright_indirect', 9, '55%–70%', '18°C–26°C', 45, 60, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Tiny patterned discs with shallow roots; mist lightly and avoid soggy soil.'],
  ['Chinese Money Plant', 'Pilea peperomioides', 'Urticaceae', 'Foliage & Tree', 'bright_indirect', 7, '40%–60%', '16°C–26°C', 30, 60, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'Coin-shaped leaves lean toward light; rotate pot every few days and divide pups.'],
  ['Aluminum Plant', 'Pilea cadierei', 'Urticaceae', 'Foliage & Tree', 'medium', 6, '50%–65%', '16°C–26°C', 30, 45, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Metallic silver quilted leaves; pinch tips in spring for compact mounds.'],
  ['Creeping Fig', 'Ficus pumila', 'Moraceae', 'Foliage & Tree', 'medium', 5, '60%–75%', '15°C–27°C', 30, 40, false, 'Mildly toxic sap.', 'moderate', 'both', 'Delicate climbing vine whose fine leaves curl if soil dries completely.'],
  ['English Ivy', 'Hedera helix', 'Araliaceae', 'Foliage & Tree', 'medium', 6, '45%–65%', '12°C–24°C', 35, 45, false, 'Toxic to cats, dogs, and horses.', 'easy', 'both', 'Prefers cooler rooms and regular leaf rinsing to stay free of spider mites.'],
  ['Spider Plant', 'Chlorophytum comosum', 'Asparagaceae', 'Foliage & Tree', 'bright_indirect', 7, '40%–60%', '15°C–28°C', 35, 60, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'both', 'Resilient arching ribbons producing baby plantlets; tolerates brief neglect effortlessly.'],
  ['Wandering Dude', 'Tradescantia zebrina', 'Commelinaceae', 'Foliage & Tree', 'bright_indirect', 6, '45%–60%', '16°C–28°C', 30, 35, false, 'Mild sap skin/stomach irritant to pets.', 'easy', 'both', 'Shimmery purple-silver trailing stems root easily from cuttings when pruned.'],
  ['Purple Heart', 'Tradescantia pallida', 'Commelinaceae', 'Foliage & Tree', 'bright_direct', 7, '35%–55%', '14°C–34°C', 35, 45, false, 'Mildly irritating sap to pets.', 'easy', 'both', 'Deep violet stems flourish on sunny balconies and trailing patio planters.'],
  ['Oyster Plant', 'Tradescantia spathacea', 'Commelinaceae', 'Foliage & Tree', 'bright_indirect', 7, '45%–65%', '16°C–30°C', 35, 60, false, 'Mildly irritating sap.', 'easy', 'both', 'Two-toned purple and green rosettes suited to windowsills and warm border beds.'],
  ['Ti Plant', 'Cordyline fruticosa', 'Asparagaceae', 'Foliage & Tree', 'bright_indirect', 6, '55%–70%', '18°C–30°C', 30, 60, false, 'Toxic to dogs and cats.', 'moderate', 'both', 'Hot pink and burgundy tropical blades thriving with fluoride-free water.'],
  ['Caladium', 'Caladium bicolor', 'Araceae', 'Foliage & Tree', 'bright_indirect', 5, '60%–75%', '20°C–30°C', 28, 60, false, 'Toxic to cats and dogs.', 'moderate', 'both', 'Paper-thin painted heart leaves; prefers warm shade and enters tuber dormancy in winter.'],

  // --- Flowering & Garden (26) ---
  ['Moth Orchid', 'Phalaenopsis', 'Orchidaceae', 'Flowering & Garden', 'bright_indirect', 9, '55%–70%', '18°C–27°C', 21, 90, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Soak coarse bark pot for 10 min when silvery roots turn pale; never leave standing water.'],
  ['African Violet', 'Saintpaulia ionantha', 'Gesneriaceae', 'Flowering & Garden', 'bright_indirect', 6, '50%–65%', '18°C–25°C', 21, 45, true, 'Non-toxic and safe for cats and dogs.', 'moderate', 'indoor', 'Bottom-water with lukewarm water to keep fuzzy leaves spot-free.'],
  ['Kalanchoe Blossfeldiana', 'Kalanchoe blossfeldiana', 'Crassulaceae', 'Flowering & Garden', 'bright_direct', 10, '35%–50%', '16°C–27°C', 35, 45, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Long-lasting clusters of blooms; deadhead spent flowers and let soil dry half-way.'],
  ['Bromeliad Guzmania', 'Guzmania lingulata', 'Bromeliaceae', 'Flowering & Garden', 'bright_indirect', 7, '55%–75%', '18°C–28°C', 45, 90, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Keep fresh rainwater inside the central leaf cup and flush monthly; pups replace mother plant.'],
  ['Cyclamen', 'Cyclamen persicum', 'Primulaceae', 'Flowering & Garden', 'bright_indirect', 5, '50%–65%', '10°C–20°C', 28, 45, false, 'Tubers toxic to cats and dogs.', 'moderate', 'indoor', 'Cool-loving bloomer; bottom-water when soil surface dries and avoid warm radiators.'],
  ['Hibiscus', 'Hibiscus rosa-sinensis', 'Malvaceae', 'Flowering & Garden', 'bright_direct', 3, '50%–70%', '18°C–35°C', 14, 45, true, 'Non-toxic and pet-safe (leaves may cause mild tummy upset).', 'moderate', 'outdoor', 'Heavy feeder and drinker in full sun; prune gently in early spring for abundant blooms.'],
  ['Bougainvillea', 'Bougainvillea spectabilis', 'Nyctaginaceae', 'Flowering & Garden', 'bright_direct', 6, '30%–55%', '15°C–38°C', 28, 45, true, 'Mildly irritating sap and sharp thorns.', 'easy', 'outdoor', 'Blooms heaviest when slightly root-bound and watered deeply after soil dries slightly in full sun.'],
  ['Arabian Jasmine (Mogra)', 'Jasminum sambac', 'Oleaceae', 'Flowering & Garden', 'bright_direct', 3, '45%–65%', '18°C–35°C', 21, 35, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Fragrant white blossoms crave 5+ hours of morning sun and deadheading after flush cycles.'],
  ['Hybrid Tea Rose', 'Rosa', 'Rosaceae', 'Flowering & Garden', 'bright_direct', 3, '40%–60%', '12°C–32°C', 14, 30, true, 'Non-toxic to pets; beware thorns.', 'moderate', 'outdoor', 'Water at soil level in early morning to prevent black spot and mildew.'],
  ['Miniature Rose', 'Rosa chinensis Minima', 'Rosaceae', 'Flowering & Garden', 'bright_direct', 4, '45%–60%', '14°C–28°C', 21, 30, true, 'Non-toxic; small thorns present.', 'moderate', 'both', 'Needs bright outdoor or south-window sun and crisp airflow.'],
  ['French Marigold', 'Tagetes patula', 'Asteraceae', 'Flowering & Garden', 'bright_direct', 3, '35%–60%', '16°C–34°C', 21, 21, true, 'Mildly irritating if eaten in quantity; generally pet-safe.', 'easy', 'outdoor', 'Pinch faded blooms every week to trigger nonstop golden garden color.'],
  ['English Lavender', 'Lavandula angustifolia', 'Lamiaceae', 'Flowering & Garden', 'bright_direct', 8, '25%–45%', '10°C–30°C', 60, 60, false, 'Mildly toxic to cats and dogs.', 'moderate', 'outdoor', 'Demands full sun, gritty alkaline drainage, and lean soil—avoid damp clay.'],
  ['Zonal Geranium', 'Pelargonium hortorum', 'Geraniaceae', 'Flowering & Garden', 'bright_direct', 5, '35%–55%', '14°C–29°C', 21, 30, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Bright sunlit balcony favorite; let top 2–3 cm dry between deep waterings.'],
  ['Petunia', 'Petunia hybrida', 'Solanaceae', 'Flowering & Garden', 'bright_direct', 2, '40%–60%', '15°C–32°C', 14, 21, true, 'Non-toxic and safe for pets.', 'easy', 'outdoor', 'Hungry hanging-basket bloomer needing regular sun, water, and deadheading.'],
  ['Bigleaf Hydrangea', 'Hydrangea macrophylla', 'Hydrangeaceae', 'Flowering & Garden', 'medium', 3, '55%–75%', '12°C–28°C', 30, 90, false, 'Toxic to cats and dogs.', 'moderate', 'outdoor', 'Morning sun with afternoon shade keeps mophead blooms crisp without afternoon wilt.'],
  ['Cape Jasmine (Gardenia)', 'Gardenia jasminoides', 'Rubiaceae', 'Flowering & Garden', 'bright_direct', 4, '60%–75%', '16°C–28°C', 21, 60, false, 'Mildly toxic to dogs and cats.', 'expert', 'both', 'Prefers acidic ericaceous soil, consistent moisture, and bright morning sun.'],
  ['Frangipani (Plumeria)', 'Plumeria rubra', 'Apocynaceae', 'Flowering & Garden', 'bright_direct', 7, '40%–65%', '18°C–36°C', 28, 90, false, 'Milky sap toxic to pets.', 'easy', 'outdoor', 'Sun-loving tropical tree that drops leaves in cool winter dormancy and rests dry.'],
  ['Periwinkle (Sadabahar)', 'Catharanthus roseus', 'Apocynaceae', 'Flowering & Garden', 'bright_direct', 4, '35%–60%', '18°C–38°C', 28, 45, false, 'Toxic to cats and dogs.', 'easy', 'outdoor', 'Heat-proof year-round bloomer thriving in sunny balcony pots and garden beds.'],
  ['Ixora (Jungle Flame)', 'Ixora coccinea', 'Rubiaceae', 'Flowering & Garden', 'bright_direct', 4, '50%–70%', '18°C–34°C', 21, 45, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Clusters of coral flowers prefer mildly acidic soil and regular sunlit watering.'],
  ['Poinsettia', 'Euphorbia pulcherrima', 'Euphorbiaceae', 'Flowering & Garden', 'bright_indirect', 6, '45%–60%', '16°C–24°C', 30, 75, false, 'Mildly irritating milky sap.', 'moderate', 'indoor', 'Vibrant winter bracts stay fresh in bright room light away from cold windowpanes.'],
  ['Amaryllis', 'Hippeastrum', 'Amaryllidaceae', 'Flowering & Garden', 'bright_indirect', 7, '40%–55%', '18°C–26°C', 30, 90, false, 'Bulb toxic to cats and dogs.', 'easy', 'both', 'Dramatic trumpet blooms; water lightly until green stalk emerges, then weekly.'],
  ['Gerbera Daisy', 'Gerbera jamesonii', 'Asteraceae', 'Flowering & Garden', 'bright_direct', 4, '45%–60%', '15°C–27°C', 21, 30, true, 'Non-toxic and pet-safe.', 'moderate', 'both', 'Water directly at the soil rim to keep the furry crown dry and rot-free.'],
  ['Wax Begonia', 'Begonia semperflorens', 'Begoniaceae', 'Flowering & Garden', 'medium', 5, '50%–65%', '16°C–28°C', 28, 45, false, 'Toxic to cats and dogs (roots especially).', 'easy', 'both', 'Cheerful shade-friendly border plant thriving in filtered patio light.'],
  ['Polka Dot Begonia', 'Begonia maculata', 'Begoniaceae', 'Flowering & Garden', 'bright_indirect', 6, '55%–70%', '18°C–26°C', 28, 45, false, 'Toxic to pets.', 'moderate', 'indoor', 'Angel-wing leaves with silver dots; keep soil lightly moist and avoid wet leaves.'],
  ['Coleus', 'Coleus scutellarioides', 'Lamiaceae', 'Flowering & Garden', 'bright_indirect', 4, '50%–65%', '16°C–30°C', 28, 25, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Kaleidoscope foliage; pinch flower spikes early so leaves remain lush and colorful.'],
  ['Snapdragon', 'Antirrhinum majus', 'Plantaginaceae', 'Flowering & Garden', 'bright_direct', 3, '40%–60%', '10°C–25°C', 21, 30, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Cool-season garden bloomer; deadhead spikes cleanly for repeat flushes.'],

  // --- Herb & Edible (20) ---
  ['Holy Basil (Tulsi)', 'Ocimum tenuiflorum', 'Lamiaceae', 'Herb & Edible', 'bright_direct', 2, '40%–65%', '20°C–35°C', 21, 14, true, 'Non-toxic and safe for pets.', 'easy', 'outdoor', 'Aromatic garden herb needing morning sun, brisk drainage, and regular tip pinching.', CURATED_PLANT_IMAGE_PATHS.tulsi],
  ['Sweet Basil', 'Ocimum basilicum', 'Lamiaceae', 'Herb & Edible', 'bright_direct', 2, '45%–65%', '18°C–32°C', 21, 14, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'both', 'Water at base every 2–3 days and pinch flower buds to double leafy harvests.'],
  ['Peppermint', 'Mentha piperita', 'Lamiaceae', 'Herb & Edible', 'medium', 3, '50%–70%', '13°C–28°C', 30, 21, false, 'High concentrations of mint oils can upset pets if eaten heavily.', 'easy', 'both', 'Keep in its own pot (vigorous runners!); appreciates consistent soil moisture.'],
  ['Rosemary', 'Salvia rosmarinus', 'Lamiaceae', 'Herb & Edible', 'bright_direct', 7, '30%–50%', '12°C–30°C', 45, 45, true, 'Non-toxic and safe for cats and dogs.', 'moderate', 'both', 'Woody Mediterranean herb requiring gritty soil, good airflow, and 6 hours sun.'],
  ['Thyme', 'Thymus vulgaris', 'Lamiaceae', 'Herb & Edible', 'bright_direct', 7, '30%–50%', '12°C–29°C', 45, 40, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Drought-tolerant culinary herb; let top layer dry before watering.'],
  ['Oregano', 'Origanum vulgare', 'Lamiaceae', 'Herb & Edible', 'bright_direct', 6, '35%–55%', '14°C–30°C', 45, 30, false, 'Mildly toxic to cats and dogs.', 'easy', 'both', 'Sun-loving aromatic herb whose flavor intensifies when grown slightly lean.'],
  ['Cilantro (Coriander)', 'Coriandrum sativum', 'Apiaceae', 'Herb & Edible', 'bright_direct', 3, '45%–60%', '12°C–25°C', 28, 21, true, 'Non-toxic and pet-safe.', 'moderate', 'both', 'Prefers cool bright light and regular harvesting before summer heat triggers bolting.'],
  ['Curry Leaf Plant', 'Murraya koenigii', 'Rutaceae', 'Herb & Edible', 'bright_direct', 4, '45%–65%', '20°C–36°C', 30, 45, true, 'Non-toxic and safe for pets.', 'easy', 'outdoor', 'Sun-loving culinary shrub; thrives on warm balconies with organic compost feeding.'],
  ['Lemongrass', 'Cymbopogon citratus', 'Poaceae', 'Herb & Edible', 'bright_direct', 3, '45%–70%', '18°C–36°C', 28, 45, false, 'Mildly toxic if cats chew fibrous stalks.', 'easy', 'outdoor', 'Fast-clumping fragrant grass thriving in full sun and roomy patio containers.'],
  ['Flat-Leaf Parsley', 'Petroselinum crispum', 'Apiaceae', 'Herb & Edible', 'bright_indirect', 3, '45%–65%', '12°C–26°C', 28, 21, true, 'Safe in small amounts (large quantities of curled/spring parsley can photosensitize).', 'easy', 'both', 'Deep taproot prefers tall pots, moist loamy mix, and bright morning sun.'],
  ['Chives', 'Allium schoenoprasum', 'Amaryllidaceae', 'Herb & Edible', 'bright_direct', 4, '40%–60%', '12°C–28°C', 30, 21, false, 'Toxic Allium species to cats and dogs.', 'easy', 'both', 'Snip blades 5 cm above soil to stimulate fresh regrowth all season.'],
  ['Garden Sage', 'Salvia officinalis', 'Lamiaceae', 'Herb & Edible', 'bright_direct', 6, '30%–50%', '12°C–29°C', 45, 45, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Velvety silver-green culinary herb requiring airy drainage to avoid root rot.'],
  ['Dill', 'Anethum graveolens', 'Apiaceae', 'Herb & Edible', 'bright_direct', 3, '40%–60%', '15°C–27°C', 30, 25, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Tall feathery herb best seeded directly in deep sunny pots.'],
  ['Cherry Tomato', 'Solanum lycopersicum var. cerasiforme', 'Solanaceae', 'Herb & Edible', 'bright_direct', 2, '45%–65%', '18°C–32°C', 14, 21, false, 'Green stems/leaves contain solanine toxic to pets.', 'moderate', 'outdoor', 'Requires 6+ hours direct sun, staking, deep morning watering, and regular tomato feed.'],
  ['Chilli Pepper', 'Capsicum annuum', 'Solanaceae', 'Herb & Edible', 'bright_direct', 3, '40%–60%', '20°C–34°C', 14, 30, false, 'Capsaicin irritates pets if chewed.', 'easy', 'outdoor', 'Prolific balcony edible; water deeply when top 2 cm dries and support heavy fruiting branches.'],
  ['Strawberry', 'Fragaria × ananassa', 'Rosaceae', 'Herb & Edible', 'bright_direct', 3, '45%–65%', '14°C–27°C', 21, 30, true, 'Non-toxic and pet-safe.', 'moderate', 'outdoor', 'Keep soil lightly moist under mulch and hang baskets for airflow and clean berries.'],
  ['Meyer Lemon Tree', 'Citrus × meyeri', 'Rutaceae', 'Herb & Edible', 'bright_direct', 6, '45%–60%', '15°C–32°C', 28, 75, false, 'Citrus oils and peels are toxic to pets.', 'moderate', 'both', 'Needs 6–8 hours bright sun, citrus-specific fertilizer, and fast drainage.'],
  ['Calamondin Orange', 'Citrus × microcarpa', 'Rutaceae', 'Herb & Edible', 'bright_direct', 6, '45%–60%', '16°C–32°C', 28, 75, false, 'Mildly toxic to dogs and cats.', 'moderate', 'both', 'Fragrant blooms and miniature tart fruits do well in sunny south rooms or patios.'],
  ['Bay Laurel', 'Laurus nobilis', 'Lauraceae', 'Herb & Edible', 'bright_direct', 8, '40%–55%', '12°C–29°C', 45, 75, false, 'Leaves mildly toxic to pets.', 'easy', 'both', 'Evergreen aromatic shrub tolerant of pruning and bright window light.'],
  ['Garlic Chives', 'Allium tuberosum', 'Amaryllidaceae', 'Herb & Edible', 'bright_direct', 4, '40%–60%', '14°C–30°C', 30, 21, false, 'Toxic Allium to cats and dogs.', 'easy', 'both', 'Flat mild-garlic blades produce starry white edible flowers in late summer.'],

  // --- Additional 25 Distinct Houseplants & Garden Favorites to reach 155+ ---
  ['Monstera Thai Constellation', 'Monstera deliciosa Thai Constellation', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '55%–70%', '19°C–28°C', 30, 75, false, 'Toxic to pets.', 'moderate', 'indoor', 'Creamy marbled variegation requires bright filtered light and chunky bark drainage.'],
  ['Pothos N’Joy', 'Epipremnum aureum N’Joy', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 8, '45%–60%', '18°C–28°C', 35, 50, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Compact crisp white-and-green leaves ideal for bright bookshelves.'],
  ['Cebu Blue Pothos', 'Epipremnum pinnatum Cebu Blue', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '50%–65%', '18°C–28°C', 30, 45, false, 'Toxic to pets.', 'easy', 'indoor', 'Metallic blue-silver elongated leaves that fenestrate when climbing a moss pole.'],
  ['Philodendron Micans', 'Philodendron hederaceum var. hederaceum', 'Araceae', 'Aroid & Tropical', 'medium', 7, '55%–70%', '18°C–28°C', 30, 45, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Iridescent bronze-velvet trailing leaves glowing in filtered window light.'],
  ['Philodendron Prince of Orange', 'Philodendron Prince of Orange', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '50%–65%', '18°C–28°C', 30, 60, false, 'Toxic to pets.', 'easy', 'indoor', 'New shoots unfurl fiery tangerine before maturing to copper and deep emerald.'],
  ['Philodendron Xanadu', 'Thaumatophyllum xanadu', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '50%–65%', '16°C–29°C', 35, 60, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Mounding deeply lobed tropical foliage for spacious living rooms or shaded patios.'],
  ['Silver Bay Aglaonema', 'Aglaonema Silver Bay', 'Araceae', 'Aroid & Tropical', 'low', 10, '40%–60%', '18°C–28°C', 45, 75, false, 'Toxic to pets.', 'easy', 'indoor', 'Broad frosted-silver leaves flourish even 3–4 meters from windows.'],
  ['Calathea Makoyana (Peacock Plant)', 'Goeppertia makoyana', 'Marantaceae', 'Aroid & Tropical', 'medium', 6, '60%–75%', '18°C–26°C', 35, 60, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Feathered dark brushstrokes over pale green; water with filtered water when top 2 cm dries.'],
  ['Calathea White Fusion', 'Goeppertia lietzei White Fusion', 'Marantaceae', 'Aroid & Tropical', 'bright_indirect', 5, '70%–85%', '19°C–26°C', 35, 60, true, 'Non-toxic and pet-safe.', 'expert', 'indoor', 'Delicate marbled white-and-lavender undersides needing steady warmth and high humidity.'],
  ['Fishbone Cactus', 'Disocactus anguliger', 'Cactaceae', 'Succulent & Cactus', 'bright_indirect', 8, '50%–65%', '16°C–27°C', 35, 60, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Zigzag epiphytic hanging stems; appreciates more regular water than desert cacti.'],
  ['Mistletoe Cactus', 'Rhipsalis baccifera', 'Cactaceae', 'Succulent & Cactus', 'medium', 7, '55%–70%', '16°C–27°C', 40, 75, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'Soft spineless jungle strands great for bright bathrooms and hanging baskets.'],
  ['String of Dolphins', 'Curio × peregrinus', 'Asteraceae', 'Succulent & Cactus', 'bright_direct', 12, '30%–45%', '15°C–28°C', 45, 60, false, 'Toxic to pets if chewed.', 'easy', 'both', 'Playful dolphin-shaped leaves stay compact in bright sunny windows.'],
  ['Ruby Necklace', 'Othonna capensis', 'Asteraceae', 'Succulent & Cactus', 'bright_direct', 11, '30%–45%', '14°C–29°C', 45, 60, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Cascading purple stems bloom tiny yellow daisies in direct balcony sun.'],
  ['Sansevieria Starfish', 'Dracaena angolensis Boncel', 'Asparagaceae', 'Succulent & Cactus', 'bright_indirect', 15, '30%–50%', '16°C–30°C', 60, 120, false, 'Mildly toxic to pets.', 'easy', 'both', 'Fan-shaped plump fingers ideal for compact sunlit desks.'],
  ['Bear’s Paw', 'Cotyledon tomentosa', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 13, '25%–45%', '14°C–28°C', 50, 90, false, 'Toxic to cats and dogs.', 'moderate', 'both', 'Fuzzy paw-tipped succulent; bottom-water gently so plush leaves remain clean.'],
  ['White Bird of Paradise', 'Strelitzia reginae', 'Strelitziaceae', 'Flowering & Garden', 'bright_direct', 7, '45%–60%', '16°C–32°C', 28, 90, false, 'Mildly toxic to pets.', 'moderate', 'both', 'Compact orange-and-blue flowering Strelitzia thriving in full sun indoors or out.'],
  ['Desert Spoon', 'Dasylirion wheeleri', 'Asparagaceae', 'Succulent & Cactus', 'bright_direct', 18, '20%–40%', '8°C–36°C', 75, 180, true, 'Non-toxic; sharp leaf teeth.', 'easy', 'outdoor', 'Architectural drought-proof rosette for hot sunlit terraces.'],
  ['Pachira Bonsai', 'Ficus microcarpa', 'Moraceae', 'Foliage & Tree', 'bright_indirect', 7, '45%–60%', '16°C–28°C', 30, 45, false, 'Mildly toxic sap to pets.', 'moderate', 'indoor', 'Ginseng Ficus bonsai; keep soil lightly moist and prune shoots every 6 weeks.'],
  ['Ming Aralia', 'Polyscias fruticosa', 'Araliaceae', 'Foliage & Tree', 'bright_indirect', 7, '55%–70%', '18°C–27°C', 35, 60, false, 'Mildly toxic to pets.', 'moderate', 'indoor', 'Parsley-like lacy tree foliage sensitive to sudden cold drafts and overwatering.'],
  ['Fabian Aralia', 'Polyscias scutellaria Fabian', 'Araliaceae', 'Foliage & Tree', 'bright_indirect', 8, '55%–70%', '18°C–27°C', 40, 75, false, 'Mildly toxic to pets.', 'moderate', 'indoor', 'Glossy rounded plum-green shield leaves on woody upright trunks.'],
  ['Gold Dust Croton', 'Codiaeum variegatum Gold Dust', 'Euphorbiaceae', 'Foliage & Tree', 'bright_indirect', 6, '50%–65%', '18°C–29°C', 30, 60, false, 'Toxic sap to pets.', 'easy', 'both', 'Sun-splashed gold speckles hold color even slightly better indoors than broad crotons.'],
  ['African Daisy', 'Osteospermum ecklonis', 'Asteraceae', 'Flowering & Garden', 'bright_direct', 4, '35%–55%', '12°C–28°C', 21, 30, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Closes petals at dusk and reopens boldly every sunny morning.'],
  ['Zinnia', 'Zinnia elegans', 'Asteraceae', 'Flowering & Garden', 'bright_direct', 3, '40%–60%', '16°C–35°C', 21, 21, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Pollinator magnet blooming profusely when cut-and-come-again deadheaded.'],
  ['Cosmos', 'Cosmos bipinnatus', 'Asteraceae', 'Flowering & Garden', 'bright_direct', 5, '35%–55%', '15°C–33°C', 45, 30, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Airy daisy blooms that actually flower richer in lean sun-baked soil than over-fertilized beds.'],
  ['Coleus Kong Red', 'Coleus scutellarioides Kong', 'Lamiaceae', 'Flowering & Garden', 'medium', 4, '50%–70%', '17°C–29°C', 28, 30, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Giant shade-tolerant burgundy and lime leaves suited to bright balconies.'],
  ['Sweet Alyssum', 'Lobularia maritima', 'Brassicaceae', 'Flowering & Garden', 'bright_direct', 3, '40%–60%', '10°C–26°C', 28, 35, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Honey-scented trailing white flower carpet for window boxes and container edges.'],
  ['Purslane', 'Portulaca oleracea', 'Portulacaceae', 'Succulent & Cactus', 'bright_direct', 7, '30%–50%', '18°C–38°C', 35, 30, false, 'Toxic to cats and dogs if ingested in quantity.', 'easy', 'outdoor', 'Fleshy succulent leaves tolerate extreme terrace sun and dry spells cleanly.'],
  ['Hoya Carnosa (Wax Plant)', 'Hoya carnosa', 'Apocynaceae', 'Aroid & Tropical', 'bright_indirect', 10, '45%–65%', '17°C–28°C', 30, 90, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Never prune spent flower peduncles—new star-shaped nectar clusters rebloom from them!'],
  ['Hoya Kerrii (Sweetheart)', 'Hoya kerrii', 'Apocynaceae', 'Succulent & Cactus', 'bright_indirect', 13, '35%–55%', '17°C–29°C', 45, 120, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Thick heart-shaped succulent vine thriving in bright window spots.'],
  ['Hoya Linearis', 'Hoya linearis', 'Apocynaceae', 'Aroid & Tropical', 'bright_indirect', 7, '55%–70%', '14°C–25°C', 30, 75, true, 'Non-toxic and safe for pets.', 'moderate', 'indoor', 'Soft velvety curtain of needle-like stems; water slightly more often than waxy Hoyas.'],
  ['Lipstick Plant', 'Aeschynanthus radicans', 'Gesneriaceae', 'Flowering & Garden', 'bright_indirect', 7, '55%–70%', '18°C–27°C', 28, 45, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Tubular scarlet flowers emerge from dark calyx tubes in bright hanging baskets.'],
  ['Goldfish Plant', 'Nematanthus gregarius', 'Gesneriaceae', 'Flowering & Garden', 'bright_indirect', 7, '50%–65%', '18°C–26°C', 28, 45, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Glossy waxy leaves and bright orange pouch flowers safe around cats and dogs.'],
  ['Streptocarpus (Cape Primrose)', 'Streptocarpus', 'Gesneriaceae', 'Flowering & Garden', 'bright_indirect', 6, '50%–65%', '15°C–24°C', 21, 45, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Velvety foliage with continuous trumpet blooms in cool east-facing windows.'],
  ['Clivia (Natal Lily)', 'Clivia miniata', 'Amaryllidaceae', 'Flowering & Garden', 'bright_indirect', 9, '40%–60%', '12°C–26°C', 30, 90, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Strap-like evergreen leaves burst with orange flower umbels after a cool dry winter rest.'],
  ['Kaffir Lime', 'Citrus hystrix', 'Rutaceae', 'Herb & Edible', 'bright_direct', 6, '45%–65%', '16°C–33°C', 28, 60, false, 'Mildly toxic citrus oils to pets.', 'moderate', 'both', 'Double-lobed aromatic culinary leaves thrive in sunny container spots.'],
  ['Fig Tree (Brown Turkey)', 'Ficus carica', 'Moraceae', 'Herb & Edible', 'bright_direct', 5, '40%–60%', '12°C–34°C', 30, 90, false, 'Sap mildly toxic to pets.', 'easy', 'outdoor', 'Drought-resilient patio fruit tree rewarding full sun with sweet figs.'],
  ['Dwarf Pomegranate', 'Punica granatum Nana', 'Lythraceae', 'Flowering & Garden', 'bright_direct', 5, '35%–55%', '12°C–35°C', 30, 60, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Miniature glossy leaves, vermilion blooms, and jewel fruits for sunny balconies.'],
  ['Madagascar Dragon Tree', 'Dracaena marginata Tricolor', 'Asparagaceae', 'Foliage & Tree', 'bright_indirect', 10, '35%–55%', '17°C–29°C', 45, 90, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Cream, rose, and green narrow leaves tolerate office lighting and dry winter air.'],
  ['Janet Craig Dracaena', 'Dracaena fragrans Janet Craig', 'Asparagaceae', 'Foliage & Tree', 'low', 11, '40%–55%', '17°C–28°C', 45, 90, false, 'Toxic to cats and dogs.', 'easy', 'indoor', 'Deep forest-green upright rosette ideal for low-light bedrooms and studios.'],
  ['Money Plant (Jade Pothos)', 'Epipremnum aureum Jade', 'Araceae', 'Aroid & Tropical', 'low', 8, '40%–60%', '17°C–30°C', 35, 45, false, 'Toxic to pets.', 'easy', 'indoor', 'Solid emerald pothos thriving in lower light than variegated cultivars.'],
  ['Rex Begonia', 'Begonia rex-cultorum', 'Begoniaceae', 'Foliage & Tree', 'bright_indirect', 6, '60%–75%', '18°C–25°C', 30, 60, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Metallic silver and plum spiral leaves; water soil directly without misting leaves.'],
  ['Elephant Ear', 'Colocasia esculenta', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 4, '60%–80%', '20°C–32°C', 21, 60, false, 'Toxic to cats and dogs.', 'moderate', 'both', 'Broad velvety shield leaves love rich moisture and dappled garden sunlight.'],
  ['Zebra Plant', 'Aphelandra squarrosa', 'Acanthaceae', 'Flowering & Garden', 'bright_indirect', 5, '60%–75%', '18°C–26°C', 28, 60, true, 'Non-toxic and pet-safe.', 'expert', 'indoor', 'Bold white-veined foliage and yellow bracts; demands consistent moisture and warmth.'],
  ['Fishtail Palm', 'Caryota mitis', 'Arecaceae', 'Fern & Palm', 'bright_indirect', 6, '55%–70%', '18°C–30°C', 35, 75, false, 'Fruit pulp contains irritating calcium oxalate crystals.', 'moderate', 'both', 'Jagged wedge-shaped leaflets lend lush jungle texture in bright rooms.'],
  ['Lavender Lace Fern', 'Nephrolepis exaltata Fluffy Ruffles', 'Nephrolepidaceae', 'Fern & Palm', 'medium', 4, '60%–75%', '16°C–26°C', 30, 45, true, 'Non-toxic and pet-safe.', 'moderate', 'indoor', 'Compact ruffled fern suited to bright shaded bathrooms and kitchen corners.'],
  ['String of Pearls Variegated', 'Curio rowleyanus Variegata', 'Asteraceae', 'Succulent & Cactus', 'bright_direct', 13, '30%–45%', '16°C–27°C', 45, 60, false, 'Toxic to pets.', 'moderate', 'indoor', 'Cream-streaked trailing beads needing bright overhead sun and porous cactus grit.'],
  ['Aeonium Sunburst', 'Aeonium davidbramwellii Sunburst', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 11, '30%–50%', '12°C–28°C', 45, 90, true, 'Non-toxic and pet-safe.', 'moderate', 'outdoor', 'Tricolor pinwheel succulent rosette active in cooler spring and autumn weather.'],
  ['Aloe Aristata (Lace Aloe)', 'Aristaloe aristata', 'Asphodelaceae', 'Succulent & Cactus', 'bright_indirect', 14, '30%–45%', '10°C–28°C', 60, 120, true, 'Non-toxic to pets (unlike true Aloe vera).', 'easy', 'both', 'Soft-toothed rosette thriving indoors by a bright window or sheltered porch.'],
  ['Lithops (Living Stones)', 'Lithops lesliei', 'Aizoaceae', 'Succulent & Cactus', 'bright_direct', 30, '20%–35%', '14°C–30°C', 90, 180, true, 'Non-toxic and pet-safe.', 'expert', 'indoor', 'Pebble-mimic desert plants requiring ultra-mineral grit and zero water while splitting.'],
  ['Stevia', 'Stevia rebaudiana', 'Asteraceae', 'Herb & Edible', 'bright_direct', 3, '45%–65%', '18°C–30°C', 28, 21, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Sweet-leaf herb thriving in warm bright balconies; pinch flower buds early.'],
  ['Lemon Balm', 'Melissa officinalis', 'Lamiaceae', 'Herb & Edible', 'medium', 4, '45%–65%', '13°C–28°C', 30, 21, true, 'Non-toxic and pet-safe.', 'easy', 'both', 'Citrus-scented tea herb tolerant of afternoon patio shade.'],
  ['Alocasia Black Velvet', 'Alocasia reginula', 'Araceae', 'Aroid & Tropical', 'bright_indirect', 7, '65%–80%', '19°C–26°C', 30, 75, false, 'Toxic to cats and dogs.', 'moderate', 'indoor', 'Compact suede-black jewel Alocasia thriving in warm bright rooms and chunky perlite mix.'],
  ['Calathea Freddie', 'Goeppertia concinna', 'Marantaceae', 'Aroid & Tropical', 'medium', 5, '60%–75%', '18°C–26°C', 35, 60, true, 'Non-toxic and safe for pets.', 'easy', 'indoor', 'One of the most forgiving prayer plants with bold zebra-striped sage foliage.'],
  ['Silver Dollar Vine', 'Xerosicyos danguyi', 'Cucurbitaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '15°C–30°C', 60, 90, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Plump coin leaves along climbing tendrils; let soil dry out completely between waterings.'],
  ['Portulacaria Afra (Elephant Bush)', 'Portulacaria afra', 'Didiereaceae', 'Succulent & Cactus', 'bright_direct', 11, '25%–45%', '14°C–34°C', 45, 60, true, 'Non-toxic and safe for cats and dogs (unlike Crassula Jade).', 'easy', 'both', 'Pet-safe mini-jade bonsai shrub thriving on sunny balconies and windowsills.'],
  ['Dwarf Umbrella Bonsai', 'Heptapleurum arboricola Luseane', 'Araliaceae', 'Foliage & Tree', 'bright_indirect', 8, '45%–65%', '17°C–28°C', 35, 45, false, 'Toxic to pets.', 'easy', 'indoor', 'Aerial-root bonsai tolerating indoor humidity well with steady indirect daylight.'],
  ['Guzmania Hope', 'Guzmania Hope', 'Bromeliaceae', 'Flowering & Garden', 'bright_indirect', 7, '55%–75%', '18°C–28°C', 45, 90, true, 'Non-toxic and pet-safe.', 'easy', 'indoor', 'Long-lasting tropical orange-red bract requiring soft water in its central rosette cup.'],
  ['Jasmine Polyanthum', 'Jasminum polyanthum', 'Oleaceae', 'Flowering & Garden', 'bright_direct', 4, '45%–65%', '12°C–26°C', 21, 45, true, 'Non-toxic and pet-safe.', 'moderate', 'both', 'Pink-budded twining climber needing bright light and cool autumn nights to set buds.'],
  ['Calendula (Pot Marigold)', 'Calendula officinalis', 'Asteraceae', 'Flowering & Garden', 'bright_direct', 4, '40%–60%', '10°C–26°C', 28, 25, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Edible golden petals thrive in cool sunny boxes; deadhead regularly.'],
  ['Nasturtium', 'Tropaeolum majus', 'Tropaeolaceae', 'Herb & Edible', 'bright_direct', 4, '35%–55%', '12°C–27°C', 45, 30, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Peppery edible leaves and jewel blooms flourish in lean sandy balcony pots.'],
  ['Sweet Pea Vine', 'Lathyrus odoratus', 'Fabaceae', 'Flowering & Garden', 'bright_direct', 3, '45%–65%', '10°C–24°C', 28, 21, false, 'Seeds toxic to pets if eaten.', 'moderate', 'outdoor', 'Fragrant cool-season trellis climber; pick blooms often to extend flowering.'],
  ['Kalanchoe Flapjacks Desert', 'Kalanchoe thyrsiflora', 'Crassulaceae', 'Succulent & Cactus', 'bright_direct', 14, '25%–45%', '12°C–30°C', 60, 90, false, 'Toxic to cats and dogs.', 'easy', 'both', 'Stacked powdery discs tipped with red under bright window or patio sun.'],

  // --- Popular Fruits & Kitchen-Garden Vegetables ---
  ['Dwarf Mango Tree', 'Mangifera indica', 'Anacardiaceae', 'Herb & Edible', 'bright_direct', 5, '45%–65%', '20°C–38°C', 30, 90, true, 'Fruit flesh is safe; sap/skin can mildly irritate sensitive dogs.', 'moderate', 'outdoor', 'Needs 6–8 hours direct sunshine and a roomy terracotta pot; ease off watering slightly just before winter flowering.'],
  ['Guava Tree (Amrood)', 'Psidium guajava', 'Myrtaceae', 'Herb & Edible', 'bright_direct', 4, '45%–70%', '18°C–38°C', 28, 60, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Hardy tropical patio fruit tree rewarding full sun and compost feeding with fragrant, vitamin-rich guavas.'],
  ['Dwarf Banana', 'Musa acuminata', 'Musaceae', 'Herb & Edible', 'bright_direct', 3, '55%–75%', '18°C–35°C', 21, 60, true, 'Non-toxic and safe for cats and dogs.', 'moderate', 'both', 'Big tropical paddle leaves crave warmth, deep watering when top 3 cm dries, and monthly potassium-rich compost.'],
  ['Papaya', 'Carica papaya', 'Caricaceae', 'Herb & Edible', 'bright_direct', 4, '50%–70%', '20°C–36°C', 21, 90, true, 'Non-toxic fruit plant (avoid unripe latex sap around pets).', 'easy', 'outdoor', 'Fast-growing sunny terrace plant needing deep drainage—never let water pool around the soft trunk base.'],
  ['Passion Fruit Vine', 'Passiflora edulis', 'Passifloraceae', 'Herb & Edible', 'bright_direct', 3, '50%–70%', '16°C–34°C', 21, 45, true, 'Fruit pulp is non-toxic; keep leaves/seeds away from pets.', 'moderate', 'outdoor', 'Vigorous flowering climber needing a balcony trellis, 6+ hours of sun, and regular moisture during fruit set.'],
  ['Garden Tomato', 'Solanum lycopersicum', 'Solanaceae', 'Herb & Edible', 'bright_direct', 2, '45%–65%', '18°C–32°C', 14, 21, false, 'Green stems and leaves contain solanine toxic to pets.', 'moderate', 'outdoor', 'Stake upright in a deep sunny pot; water evenly at the base each morning to prevent blossom-end rot.'],
  ['Bell Pepper (Capsicum)', 'Capsicum annuum', 'Solanaceae', 'Herb & Edible', 'bright_direct', 3, '45%–65%', '18°C–32°C', 14, 30, false, 'Green foliage mildly toxic to pets; ripe sweet peppers are mild.', 'easy', 'outdoor', 'Needs 6+ hours sun and steady moisture; harvest green or wait for sweet red and yellow pods.'],
  ['Eggplant (Brinjal)', 'Solanum melongena', 'Solanaceae', 'Herb & Edible', 'bright_direct', 2, '45%–65%', '20°C–35°C', 14, 30, false, 'Leaves and unripe stems contain solanine toxic to pets.', 'easy', 'outdoor', 'Sun-loving balcony vegetable thriving in 12–14 inch pots with rich compost and steady morning watering.'],
  ['Okra (Bhindi)', 'Abelmoschus esculentus', 'Malvaceae', 'Herb & Edible', 'bright_direct', 2, '40%–65%', '22°C–38°C', 21, 21, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Thrives in hot summer sun; pick tender pods every 2–3 days so the plant keeps producing nonstop.'],
  ['Spinach (Palak)', 'Spinacia oleracea', 'Amaranthaceae', 'Herb & Edible', 'medium', 2, '45%–65%', '10°C–26°C', 21, 14, true, 'Safe in small nibbles; high oxalates if eaten in quantity.', 'easy', 'both', 'Fast cut-and-come-again leafy green preferring cool bright light and evenly damp shallow trays or pots.'],
  ['Cucumber', 'Cucumis sativus', 'Cucurbitaceae', 'Herb & Edible', 'bright_direct', 2, '50%–70%', '18°C–32°C', 14, 21, true, 'Non-toxic and safe for cats and dogs.', 'easy', 'outdoor', 'Give a vertical balcony net or trellis so fruits grow straight and clean; water at soil level daily in heat.'],
  ['Garden Radish', 'Raphanus sativus', 'Brassicaceae', 'Herb & Edible', 'bright_direct', 2, '40%–60%', '10°C–25°C', 30, 30, true, 'Non-toxic and pet-safe.', 'easy', 'outdoor', 'Super fast beginner root crop—ready to harvest in 25–30 days from loose, stone-free potting soil.'],
  ['Green Bush Bean', 'Phaseolus vulgaris', 'Fabaceae', 'Herb & Edible', 'bright_direct', 3, '45%–60%', '16°C–30°C', 30, 21, true, 'Safe once cooked; avoid raw dry beans around pets.', 'easy', 'outdoor', 'Fixes its own nitrogen; keep soil lightly moist during flowering and harvest crisp pods regularly.'],
];

export const BASELINE_SEED_COUNT = RAW_SEED_PLANTS.length;

export const BASELINE_CATALOG_SEEDS: PlantCatalogItem[] = RAW_SEED_PLANTS.map((row) => {
  const [
    commonName,
    scientificName,
    family,
    category,
    lightNeeds,
    waterFrequencyDays,
    humidity,
    temperatureRange,
    fertilizingIntervalDays,
    pruningIntervalDays,
    petSafe,
    toxicityToPets,
    difficulty,
    indoorOutdoor,
    careSummary,
    imageOverride,
  ] = row;

  const backfill =
    BACKFILL_MAP[normalizeBackfillKey(scientificName)] ||
    BACKFILL_MAP[normalizeBackfillKey(commonName)];

  return {
    id: toCatalogSlug(commonName),
    commonName,
    scientificName,
    family,
    category,
    lightNeeds,
    lightDescription: LIGHT_DESCRIPTIONS[lightNeeds],
    waterFrequencyDays,
    humidity,
    temperatureRange,
    fertilizingIntervalDays,
    pruningIntervalDays,
    pestInspectionDays: 14,
    toxicityToPets,
    petSafe,
    difficulty,
    indoorOutdoor,
    imageUrl: imageOverride || backfill?.imageUrl || CATEGORY_IMAGES[category],
    imageAuthor: imageOverride ? 'PLANTIFY Botanical Studio' : backfill?.author,
    imageLicense: imageOverride ? 'App Asset' : backfill?.license,
    imageAttribution: imageOverride ? 'PLANTIFY Botanical Studio' : backfill?.attribution,
    imageAttributionUrl: backfill?.attributionUrl,
    careSummary,
    wateringGuidance: `Check top ${waterFrequencyDays >= 12 ? '5 cm (or full pot dryness)' : '2–3 cm'} of soil before watering every ~${waterFrequencyDays} days.`,
    soilType:
      category === 'Succulent & Cactus'
        ? 'Fast-draining gritty cactus & perlite mix'
        : category === 'Aroid & Tropical'
        ? 'Chunky bark, perlite & aerated peat-free aroid mix'
        : category === 'Herb & Edible'
        ? 'Rich loamy organic potting mix with compost'
        : 'Well-draining indoor/garden potting blend',
    source: 'seed',
    researchSources: [],
  };
});

const INDIAN_CATALOG_SEEDS: PlantCatalogItem[] = INDIAN_EXPANDED_PLANT_RECORDS.map((item) => {
  const backfill =
    BACKFILL_MAP[normalizeBackfillKey(item.scientificName)] ||
    BACKFILL_MAP[normalizeBackfillKey(item.commonName)];

  return {
    ...item,
    imageUrl: backfill?.imageUrl || item.imageUrl,
    imageAuthor: backfill?.author,
    imageLicense: backfill?.license,
    imageAttribution: backfill?.attribution,
    imageAttributionUrl: backfill?.attributionUrl,
  };
});

export const PLANTS_CATALOG_SEED: PlantCatalogItem[] = [
  ...BASELINE_CATALOG_SEEDS,
  ...INDIAN_CATALOG_SEEDS,
];
