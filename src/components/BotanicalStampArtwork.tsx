import React from 'react';

export type BotanicalStampArchetype =
  | 'monstera'
  | 'snake_plant'
  | 'tulsi_basil'
  | 'aloe_agave'
  | 'cactus'
  | 'jade_echeveria'
  | 'palm_areca'
  | 'fern'
  | 'rose_hibiscus'
  | 'lily_orchid'
  | 'pothos_vine'
  | 'fiddle_rubber'
  | 'bamboo_money'
  | 'citrus_fruit'
  | 'curry_neem'
  | 'zz_calathea';

export const BOTANICAL_ARCHETYPES: readonly BotanicalStampArchetype[] = [
  'monstera',
  'snake_plant',
  'tulsi_basil',
  'aloe_agave',
  'cactus',
  'jade_echeveria',
  'palm_areca',
  'fern',
  'rose_hibiscus',
  'lily_orchid',
  'pothos_vine',
  'fiddle_rubber',
  'bamboo_money',
  'citrus_fruit',
  'curry_neem',
  'zz_calathea',
] as const;

interface StampPalette {
  bg: string;
  wash: string;
  ink: string;
  accent: string;
  bloom: string;
}

const STAMP_PALETTES: readonly StampPalette[] = [
  { bg: '#F2EDE0', wash: '#DDE6D4', ink: '#1E3E2E', accent: '#688F6E', bloom: '#C7775B' },
  { bg: '#EDF1EA', wash: '#D4E0D6', ink: '#1A3B2B', accent: '#56856C', bloom: '#D49A5A' },
  { bg: '#F5EFE6', wash: '#E6DBC9', ink: '#3B4229', accent: '#7D8B62', bloom: '#B96452' },
  { bg: '#EEF2EF', wash: '#D7E2DC', ink: '#204138', accent: '#5C8A7D', bloom: '#D28B6B' },
  { bg: '#F4ECE2', wash: '#E7D8C7', ink: '#2A4030', accent: '#7A8E6C', bloom: '#C25F4B' },
  { bg: '#EAEFE8', wash: '#D2DEC9', ink: '#1F3A26', accent: '#638C5C', bloom: '#D6A358' },
  { bg: '#F1EFE9', wash: '#DFDDD2', ink: '#243C2F', accent: '#6E8573', bloom: '#B87166' },
  { bg: '#EDEFE5', wash: '#DAE1CB', ink: '#2B3F28', accent: '#78905D', bloom: '#CC7E54' },
];

export function hashBotanicalSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickBotanicalArchetype(
  commonName?: string | null,
  scientificName?: string | null,
  category?: string | null,
): BotanicalStampArchetype {
  const combined = `${scientificName || ''} ${commonName || ''} ${category || ''}`.toLowerCase();

  if (/(monstera|deliciosa|adansonii|philodendron|swiss cheese)/.test(combined)) return 'monstera';
  if (/(sansevieria|dracaena trifasciata|snake plant|mother-in-law|spider plant|chlorophytum)/.test(combined)) {
    return 'snake_plant';
  }
  if (/(tulsi|ocimum|basil|mint|mentha|pudina|coriander|cilantro|rosemary|thyme|oregano|sage)/.test(combined)) {
    return 'tulsi_basil';
  }
  if (/(aloe|agave|haworthia|yucca)/.test(combined)) return 'aloe_agave';
  if (/(cactus|cacti|opuntia|mammillaria|echinocactus|cereus|prickly)/.test(combined)) return 'cactus';
  if (/(jade|crassula|echeveria|sedum|sempervivum|kalanchoe|portulacaria|succulent)/.test(combined)) {
    return 'jade_echeveria';
  }
  if (/(palm|dypsis|areca|chamaedorea|rhapis|coconut|cycad)/.test(combined)) return 'palm_areca';
  if (/(fern|nephrolepis|adiantum|maidenhair|boston|asplenium|polypodium)/.test(combined)) return 'fern';
  if (/(rose|rosa|hibiscus|gudhal|marigold|tagetes|bougainvillea|jasmine|mogra|ixora|geranium|daisy|sunflower)/.test(combined)) {
    return 'rose_hibiscus';
  }
  if (/(lily|spathiphyllum|peace lily|orchid|phalaenopsis|anthurium|calla|bird of paradise|strelitzia)/.test(combined)) {
    return 'lily_orchid';
  }
  if (/(pothos|epipremnum|money plant|scindapsus|syngonium|ivy|hedera|tradescantia|string of|vine|creeper)/.test(combined)) {
    return 'pothos_vine';
  }
  if (/(ficus|fiddle|rubber|elastica|lyrata|benjamina|schefflera|croton|olive)/.test(combined)) {
    return 'fiddle_rubber';
  }
  if (/(bamboo|dracaena sanderiana|lucky bamboo|pachira|money tree)/.test(combined)) return 'bamboo_money';
  if (/(citrus|lemon|nimbu|orange|lime|mandarin|guava|mango|tomato|chilli|pepper|pomegranate|fig|berry)/.test(combined)) {
    return 'citrus_fruit';
  }
  if (/(curry|murraya|neem|azadirachta|moringa|fern-leaf|mimosa)/.test(combined)) return 'curry_neem';
  if (/(zamioculcas|zz plant|calathea|goeppertia|maranta|prayer plant|aglaonema|dieffenbachia)/.test(combined)) {
    return 'zz_calathea';
  }

  // Fallback by broader category or hash so different plants don't collapse to one graphic
  if (/herb|edible/.test(combined)) return 'tulsi_basil';
  if (/flower|bloom/.test(combined)) return 'rose_hibiscus';
  if (/palm/.test(combined)) return 'palm_areca';
  if (/succulent|arid/.test(combined)) return 'jade_echeveria';

  const seed = hashBotanicalSeed(combined.trim() || 'botanical-specimen');
  return BOTANICAL_ARCHETYPES[seed % BOTANICAL_ARCHETYPES.length];
}

function renderArchetypeLinework(archetype: BotanicalStampArchetype, p: StampPalette) {
  switch (archetype) {
    case 'monstera':
      return (
        <g stroke={p.ink} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 132 C80 108 77 92 66 72" fill="none" />
          <path d="M80 132 C83 110 92 92 104 74" fill="none" />
          <path
            d="M64 40 C42 44 34 65 41 84 L55 78 L45 92 C52 101 62 103 70 98 C78 93 84 78 78 60 L66 64 L74 51 C71 44 68 41 64 40 Z"
            fill={p.wash}
          />
          <path d="M64 44 C64 64 65 80 67 96" stroke={p.accent} strokeWidth="1.5" fill="none" />
          <path
            d="M104 52 C122 55 128 73 121 90 L108 84 L117 97 C110 104 101 105 94 100 C88 94 86 80 91 66 L101 70 L95 58 C98 53 101 52 104 52 Z"
            fill={p.wash}
          />
          <path d="M103 56 C103 72 101 86 98 98" stroke={p.accent} strokeWidth="1.5" fill="none" />
        </g>
      );

    case 'snake_plant':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M58 134 C53 104 54 66 62 34 C69 66 70 104 66 134 Z" fill={p.wash} />
          <path d="M80 134 C74 96 76 54 83 24 C90 54 91 96 86 134 Z" fill={p.accent} fillOpacity="0.28" />
          <path d="M100 134 C97 104 100 70 108 42 C112 72 110 106 105 134 Z" fill={p.wash} />
          <path d="M77 62 H87 M76 80 H88 M76 98 H87 M57 76 H66 M58 96 H67 M99 84 H108" stroke={p.accent} strokeWidth="1.4" />
        </g>
      );

    case 'tulsi_basil':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 134 V34" fill="none" />
          <path d="M80 112 L52 94 M80 106 L108 88 M80 80 L54 64 M80 74 L106 58" fill="none" />
          <path d="M52 94 C36 92 34 78 46 74 C56 76 58 86 52 94 Z" fill={p.wash} />
          <path d="M108 88 C124 86 126 72 114 68 C104 70 102 80 108 88 Z" fill={p.wash} />
          <path d="M54 64 C40 60 39 48 50 46 C59 49 60 58 54 64 Z" fill={p.accent} fillOpacity="0.32" />
          <path d="M106 58 C120 54 121 42 110 40 C101 43 100 52 106 58 Z" fill={p.accent} fillOpacity="0.32" />
          <circle cx="80" cy="30" r="3" fill={p.bloom} />
          <circle cx="75" cy="40" r="2.2" fill={p.bloom} />
          <circle cx="85" cy="40" r="2.2" fill={p.bloom} />
        </g>
      );

    case 'aloe_agave':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 130 C71 96 72 56 80 28 C88 56 89 96 80 130 Z" fill={p.wash} />
          <path d="M76 130 C56 102 45 72 44 46 C60 66 71 98 76 130 Z" fill={p.accent} fillOpacity="0.3" />
          <path d="M84 130 C104 102 115 72 116 46 C100 66 89 98 84 130 Z" fill={p.accent} fillOpacity="0.3" />
          <path d="M72 130 C48 118 32 98 28 78 C48 88 64 106 72 130 Z" fill={p.wash} />
          <path d="M88 130 C112 118 128 98 132 78 C112 88 96 106 88 130 Z" fill={p.wash} />
          <path d="M73 56 L70 54 M87 56 L90 54 M49 66 L45 65 M111 66 L115 65" strokeWidth="1.5" />
        </g>
      );

    case 'cactus':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="68" y="42" width="24" height="90" rx="12" fill={p.wash} />
          <path d="M68 88 H56 C49 88 46 83 46 76 V58 C46 52 50 48 54 48 C58 48 61 52 61 58 V74 H68" fill={p.wash} />
          <path d="M92 76 H104 C111 76 114 71 114 64 V50 C114 44 110 40 106 40 C102 40 99 44 99 50 V62 H92" fill={p.wash} />
          <path d="M80 46 V128 M75 48 V126 M85 48 V126" stroke={p.accent} strokeWidth="1.3" />
          <circle cx="80" cy="36" r="6" fill={p.bloom} />
          <path d="M64 60 L60 58 M96 54 L100 52 M64 98 L60 97 M96 92 L100 91" strokeWidth="1.4" />
        </g>
      );

    case 'jade_echeveria':
      return (
        <g stroke={p.ink} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="80" cy="80" r="10" fill={p.accent} fillOpacity="0.35" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <path
              key={deg}
              d="M80 70 C70 50 74 34 80 28 C86 34 90 50 80 70 Z"
              fill={deg % 90 === 0 ? p.wash : p.accent}
              fillOpacity={deg % 90 === 0 ? 1 : 0.25}
              transform={`rotate(${deg} 80 80)`}
            />
          ))}
          <circle cx="80" cy="80" r="4" fill={p.bloom} />
        </g>
      );

    case 'palm_areca':
      return (
        <g stroke={p.ink} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 134 C80 100 72 68 42 40" fill="none" />
          <path d="M80 134 C81 98 92 68 120 42" fill="none" />
          <path d="M80 134 C80 94 80 60 80 28" fill="none" />
          {[-24, -14, -4, 8].map((dy, idx) => (
            <g key={idx}>
              <path d={`M${68 - idx * 6} ${76 + dy} Q${44 - idx * 4} ${72 + dy} ${34 - idx * 3} ${84 + dy}`} fill="none" />
              <path d={`M${92 + idx * 6} ${76 + dy} Q${116 + idx * 4} ${72 + dy} ${126 + idx * 3} ${84 + dy}`} fill="none" />
              <path d={`M80 ${64 + dy} Q64 ${56 + dy} 56 ${66 + dy}`} fill="none" />
              <path d={`M80 ${64 + dy} Q96 ${56 + dy} 104 ${66 + dy}`} fill="none" />
            </g>
          ))}
        </g>
      );

    case 'fern':
      return (
        <g stroke={p.ink} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M74 134 C74 96 80 62 96 34 C102 26 112 30 108 38 C105 42 99 40 100 35" fill="none" />
          {[116, 102, 88, 74, 60, 48].map((y, idx) => {
            const w = 28 - idx * 3.5;
            const cx = 75 + idx * 3;
            return (
              <g key={y}>
                <ellipse cx={cx - w * 0.55} cy={y - 2} rx={w * 0.45} ry="4.5" fill={p.wash} transform={`rotate(-18 ${cx - w * 0.55} ${y - 2})`} />
                <ellipse cx={cx + w * 0.55} cy={y - 5} rx={w * 0.45} ry="4.5" fill={p.wash} transform={`rotate(18 ${cx + w * 0.55} ${y - 5})`} />
              </g>
            );
          })}
        </g>
      );

    case 'rose_hibiscus':
      return (
        <g stroke={p.ink} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 134 C79 106 80 86 80 66" fill="none" />
          <path d="M80 112 C62 108 50 96 48 84 C63 86 74 96 80 112 Z" fill={p.wash} />
          <path d="M80 102 C98 98 110 86 112 74 C97 76 86 86 80 102 Z" fill={p.wash} />
          {[0, 72, 144, 216, 288].map((deg) => (
            <path
              key={deg}
              d="M80 54 C64 42 66 24 80 22 C94 24 96 42 80 54 Z"
              fill={p.bloom}
              fillOpacity="0.45"
              transform={`rotate(${deg} 80 54)`}
            />
          ))}
          <circle cx="80" cy="54" r="6" fill={p.ink} />
          <path d="M80 54 L94 38" stroke={p.ink} strokeWidth="1.6" />
        </g>
      );

    case 'lily_orchid':
      return (
        <g stroke={p.ink} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 134 C78 106 79 86 80 68" fill="none" />
          <path d="M80 126 C56 114 44 88 52 68 C65 82 74 104 80 126 Z" fill={p.wash} />
          <path d="M80 126 C104 114 116 88 108 68 C95 82 86 104 80 126 Z" fill={p.wash} />
          <path d="M80 78 C60 66 64 34 80 24 C96 34 100 66 80 78 Z" fill="#FFFFFF" fillOpacity="0.82" />
          <path d="M80 68 V38" stroke={p.bloom} strokeWidth="4" />
        </g>
      );

    case 'pothos_vine':
      return (
        <g stroke={p.ink} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M46 32 C68 46 98 62 102 84 C105 104 72 114 58 132" fill="none" />
          <path d="M58 40 C42 40 38 58 56 68 C68 58 70 42 58 40 Z" fill={p.wash} />
          <path d="M98 60 C118 56 122 76 104 88 C90 78 88 64 98 60 Z" fill={p.accent} fillOpacity="0.32" />
          <path d="M94 94 C112 96 112 116 92 122 C82 112 82 98 94 94 Z" fill={p.wash} />
          <path d="M62 102 C44 102 42 120 60 128 C70 118 70 106 62 102 Z" fill={p.accent} fillOpacity="0.28" />
        </g>
      );

    case 'fiddle_rubber':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 134 V56" fill="none" />
          <path d="M80 96 L56 76 M80 86 L104 68" fill="none" />
          <path d="M58 78 C40 72 34 52 46 42 C58 44 68 62 58 78 Z" fill={p.wash} />
          <path d="M104 68 C122 62 126 42 112 34 C98 38 92 56 104 68 Z" fill={p.wash} />
          <path d="M80 58 C66 48 66 28 80 22 C94 28 94 48 80 58 Z" fill={p.accent} fillOpacity="0.32" />
          <path d="M80 26 V54" stroke={p.ink} strokeWidth="1.4" />
        </g>
      );

    case 'bamboo_money':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M64 134 V46 M82 134 V32 M100 134 V56" fill="none" strokeWidth="5" stroke={p.wash} />
          <path d="M64 134 V46 M82 134 V32 M100 134 V56" fill="none" />
          <path d="M60 108 H68 M60 80 H68 M78 96 H86 M78 66 H86 M96 104 H104 M96 78 H104" strokeWidth="1.6" />
          <path d="M64 58 C46 50 40 38 44 30 C54 34 62 46 64 58 Z" fill={p.accent} fillOpacity="0.35" />
          <path d="M82 42 C98 32 108 24 114 26 C110 36 96 44 82 42 Z" fill={p.wash} />
          <path d="M100 66 C116 58 126 52 130 56 C122 64 112 70 100 66 Z" fill={p.wash} />
        </g>
      );

    case 'citrus_fruit':
      return (
        <g stroke={p.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M72 134 C74 102 78 72 86 38" fill="none" />
          <path d="M78 92 C58 84 52 66 64 58 C76 62 80 78 78 92 Z" fill={p.wash} />
          <path d="M84 56 C100 44 118 46 122 58 C108 66 92 64 84 56 Z" fill={p.wash} />
          <circle cx="94" cy="96" r="18" fill={p.bloom} fillOpacity="0.52" />
          <circle cx="62" cy="46" r="11" fill={p.bloom} fillOpacity="0.4" />
          <circle cx="90" cy="90" r="1.3" fill={p.ink} />
          <circle cx="99" cy="100" r="1.3" fill={p.ink} />
        </g>
      );

    case 'curry_neem':
      return (
        <g stroke={p.ink} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M80 134 C78 98 80 62 80 28" fill="none" />
          {[112, 92, 72, 52].map((y, idx) => {
            const scale = 1 - idx * 0.1;
            return (
              <g key={y}>
                <path
                  d={`M80 ${y} C64 ${y - 4} 52 ${y - 12 * scale} 48 ${y - 18 * scale} C60 ${y - 18 * scale} 74 ${y - 10 * scale} 80 ${y} Z`}
                  fill={p.wash}
                />
                <path
                  d={`M80 ${y - 6} C96 ${y - 10} 108 ${y - 18 * scale} 112 ${y - 24 * scale} C100 ${y - 24 * scale} 86 ${y - 16 * scale} 80 ${y - 6} Z`}
                  fill={p.wash}
                />
              </g>
            );
          })}
          <path d="M80 34 C74 22 76 16 80 14 C84 16 86 22 80 34 Z" fill={p.accent} fillOpacity="0.35" />
        </g>
      );

    case 'zz_calathea':
    default:
      return (
        <g stroke={p.ink} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M72 134 C66 102 62 68 58 34" fill="none" />
          <path d="M88 134 C94 102 98 68 102 38" fill="none" />
          {[108, 86, 64, 46].map((y, idx) => (
            <g key={y}>
              <ellipse cx={48 - idx * 2} cy={y} rx="12" ry="6.5" fill={p.wash} transform={`rotate(-24 ${48 - idx * 2} ${y})`} />
              <ellipse cx={74 - idx * 2} cy={y - 4} rx="11" ry="6" fill={p.accent} fillOpacity="0.28" transform={`rotate(22 ${74 - idx * 2} ${y - 4})`} />
              <ellipse cx={110 + idx * 1.5} cy={y + 2} rx="12" ry="6.5" fill={p.wash} transform={`rotate(24 ${110 + idx * 1.5} ${y + 2})`} />
            </g>
          ))}
        </g>
      );
  }
}

export interface BotanicalStampArtworkProps {
  commonName?: string | null;
  scientificName?: string | null;
  category?: string | null;
  label?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}

export const BotanicalStampArtwork: React.FC<BotanicalStampArtworkProps> = ({
  commonName,
  scientificName,
  category,
  label,
  compact = false,
  className = '',
  testId,
}) => {
  const cleanLabel = label?.trim() || commonName?.trim() || scientificName?.trim() || 'Botanical specimen';
  const seed = hashBotanicalSeed(
    `${scientificName || ''}|${commonName || ''}|${category || ''}`.toLowerCase() || 'specimen',
  );
  const archetype = pickBotanicalArchetype(commonName, scientificName, category);
  const palette = STAMP_PALETTES[seed % STAMP_PALETTES.length];
  const specimenNum = String((seed % 899) + 100);

  return (
    <div
      data-testid={testId}
      data-stamp-archetype={archetype}
      className={`w-full h-full flex items-center justify-center relative select-none overflow-hidden ${className}`.trim()}
      style={{ backgroundColor: palette.bg }}
      role="img"
      aria-label={cleanLabel}
    >
      <svg
        viewBox="0 0 160 160"
        className="w-full h-full max-w-[190px] max-h-[190px]"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect
          x="8"
          y="8"
          width="144"
          height="144"
          rx="4"
          stroke={palette.ink}
          strokeOpacity="0.22"
          strokeWidth="1.2"
        />
        <circle cx="80" cy="80" r="50" fill={palette.wash} fillOpacity="0.52" />
        {!compact && (
          <>
            <text
              x="16"
              y="23"
              fill={palette.ink}
              fillOpacity="0.65"
              fontSize="8.5"
              fontFamily="JetBrains Mono, ui-monospace, monospace"
              fontWeight="700"
            >
              No.{specimenNum}
            </text>
            <circle
              cx="132"
              cy="26"
              r="11"
              stroke={palette.ink}
              strokeOpacity="0.26"
              strokeDasharray="2 2"
              strokeWidth="1.1"
            />
          </>
        )}
        {renderArchetypeLinework(archetype, palette)}
      </svg>
    </div>
  );
};
