import type { PlantCatalogItem, SupportedLanguage } from '../types.ts';

export type PlantTypeCategoryId =
  | 'all'
  | 'fruits'
  | 'vegetables'
  | 'flowers'
  | 'indoor_foliage'
  | 'herbs'
  | 'succulents_cacti';

export interface PlantTypeCategoryOption {
  id: PlantTypeCategoryId;
  labelEn: string;
  labelHi: string;
}

export const PLANT_TYPE_CATEGORIES: readonly PlantTypeCategoryOption[] = [
  { id: 'all', labelEn: 'All', labelHi: 'सभी' },
  { id: 'fruits', labelEn: 'Fruits', labelHi: 'फल' },
  { id: 'vegetables', labelEn: 'Vegetables', labelHi: 'सब्ज़ियाँ' },
  { id: 'flowers', labelEn: 'Flowers', labelHi: 'फूल' },
  { id: 'indoor_foliage', labelEn: 'Indoor / Foliage', labelHi: 'इंडोर / पत्तियाँ' },
  { id: 'herbs', labelEn: 'Herbs', labelHi: 'हर्ब्स / जड़ी-बूटी' },
  { id: 'succulents_cacti', labelEn: 'Succulents & Cacti', labelHi: 'सक्युलेंट और कैक्टस' },
];

export interface PlantTypeCareTips {
  categoryId: PlantTypeCategoryId;
  title: string;
  subtitle: string;
  sunlightTip: string;
  wateringTip: string;
  harvestOrBloomTip: string;
  soilTip: string;
}

const FRUIT_KEYWORDS = [
  'lemon',
  'orange',
  'calamondin',
  'kaffir lime',
  'lime',
  'fig tree',
  'ficus carica',
  'pomegranate',
  'punica granatum',
  'strawberry',
  'fragaria',
  'mango',
  'mangifera',
  'guava',
  'psidium',
  'papaya',
  'carica papaya',
  'banana',
  'musa',
  'passion fruit',
  'passiflora',
  'mulberry',
  'morus',
  'blueberry',
  'vaccinium',
  'sapota',
  'chikoo',
  'pineapple',
  'ananas',
  'watermelon',
  'melon',
  'apple',
  'grapevine',
  'vitis vinifera',
  'phyllanthus emblica',
  'gooseberry',
  'manilkara zapota',
  'jackfruit',
  'artocarpus heterophyllus',
  'jamun',
  'syzygium cumini',
  'rose apple',
  'syzygium samarangense',
  'indian jujube',
  'ziziphus mauritiana',
  'custard apple',
  'annona squamosa',
  'wood apple',
  'aegle marmelos',
  'lychee',
  'litchi chinensis',
  'karonda',
  'carissa carandas',
  'phalsa',
  'grewia asiatica',
  'kokum',
  'garcinia indica',
  'star fruit',
  'averrhoa',
  'bilimbi',
  'acid lime',
  'citrus aurantiifolia',
  'mandarin orange',
  'citrus reticulata',
  'sweet orange',
  'citrus × sinensis',
  'pomelo',
  'citrus maxima',
  'tamarind',
  'tamarindus indica',
  'dragon fruit',
  'selenicereus undatus',
];

const VEGETABLE_KEYWORDS = [
  'tomato',
  'solanum lycopersicum',
  'chilli',
  'chili',
  'bell pepper',
  'capsicum',
  'eggplant',
  'brinjal',
  'solanum melongena',
  'okra',
  'bhindi',
  'abelmoschus',
  'spinach',
  'palak',
  'spinacia',
  'cucumber',
  'cucumis sativus',
  'radish',
  'raphanus',
  'bean',
  'phaseolus',
  'lettuce',
  'lactuca',
  'carrot',
  'daucus',
  'karela',
  'bitter gourd',
  'momordica',
  'lauki',
  'bottle gourd',
  'lagenaria',
  'ridge gourd',
  'sponge gourd',
  'luffa',
  'snake gourd',
  'pointed gourd',
  'trichosanthes',
  'ash gourd',
  'benincasa',
  'ivy gourd',
  'coccinia',
  'tinda',
  'praecitrullus',
  'pumpkin',
  'cucurbita',
  'chow-chow',
  'chayote',
  'sechium',
  'moringa',
  'drumstick tree',
  'cyamopsis',
  'lablab',
  'cowpea',
  'vigna unguiculata',
  'amaranthus',
  'basella',
  'roselle',
  'hibiscus sabdariffa',
  'elephant foot yam',
  'amorphophallus paeoniifolius',
  'beetroot',
  'beta vulgaris',
  'allium cepa',
  'red onion',
  'allium sativum',
  'solanum tuberosum',
  'sweet potato',
  'cassava',
  'manihot esculenta',
  'zucchini',
  'squash',
  'garden pea',
  'pisum sativum',
  'vicia faba',
  'fenugreek',
  'methi',
  'trigonella',
  'kale',
  'broccoli',
  'cauliflower',
  'cabbage',
  'brassica oleracea',
];

const HERB_KEYWORDS = [
  'basil',
  'tulsi',
  'ocimum',
  'mint',
  'mentha',
  'rosemary',
  'salvia rosmarinus',
  'thyme',
  'thymus',
  'oregano',
  'origanum',
  'cilantro',
  'coriander',
  'coriandrum',
  'curry leaf',
  'murraya',
  'lemongrass',
  'cymbopogon',
  'parsley',
  'petroselinum',
  'chives',
  'allium schoenoprasum',
  'allium tuberosum',
  'sage',
  'salvia officinalis',
  'dill',
  'anethum',
  'stevia',
  'lemon balm',
  'melissa',
  'bay laurel',
  'laurus',
  'nasturtium',
  'tropaeolum',
  'ginger',
  'zingiber',
  'turmeric',
  'curcuma',
  'black pepper',
  'piper nigrum',
  'piper betle',
  'piper longum',
  'cardamom',
  'elettaria',
  'amomum',
  'cumin',
  'cuminum',
  'fennel',
  'foeniculum',
  'ajwain',
  'trachyspermum',
  'mustard',
  'brassica juncea',
  'brassica nigra',
  'cinnamon',
  'cinnamomum',
  'clove',
  'syzygium aromaticum',
  'nutmeg',
  'myristica',
  'borage',
  'coleus amboinicus',
  'saffron',
  'crocus sativus',
  'ashwagandha',
  'withania',
  'brahmi',
  'bacopa',
  'centella',
  'gotu kola',
  'tinospora',
  'giloy',
  'shatavari',
  'asparagus racemosus',
  'andrographis',
  'kalmegh',
  'gymnema',
  'vetiver',
  'chrysopogon',
  'patchouli',
  'pogostemon',
  'vasaka',
  'justicia adhatoda',
  'sarpagandha',
  'rauvolfia',
  'punarnava',
  'boerhavia',
  'bhringraj',
  'eclipta',
  'isabgol',
  'plantago ovata',
  'senna alexandrina',
  'shankhapushpi',
  'convolvulus prostratus',
  'insulin plant',
  'chamaecostus',
  'henna',
  'lawsonia',
  'coleus barbatus',
  'acorus calamus',
  'safed musli',
  'chlorophytum borivilianum',
  'tribulus',
];

export function inferPlantTypeCategory(
  item: Pick<PlantCatalogItem, 'commonName' | 'scientificName' | 'category' | 'careSummary'>,
): Exclude<PlantTypeCategoryId, 'all'> {
  const nameAndSci = `${item.commonName} ${item.scientificName} ${item.category || ''}`.toLowerCase();

  if (
    FRUIT_KEYWORDS.some(
      (kw) =>
        nameAndSci.includes(kw) &&
        !(kw === 'mango' && nameAndSci.includes('mango ginger')),
    )
  ) {
    return 'fruits';
  }
  if (VEGETABLE_KEYWORDS.some((kw) => nameAndSci.includes(kw))) {
    return 'vegetables';
  }
  if (HERB_KEYWORDS.some((kw) => nameAndSci.includes(kw))) {
    return 'herbs';
  }
  if (item.category === 'Succulent & Cactus') {
    return 'succulents_cacti';
  }
  if (item.category === 'Flowering & Garden') {
    return 'flowers';
  }
  if (item.category === 'Herb & Edible') {
    return 'herbs';
  }
  if (
    item.category === 'Aroid & Tropical' ||
    item.category === 'Fern & Palm' ||
    item.category === 'Foliage & Tree'
  ) {
    return 'indoor_foliage';
  }
  return 'indoor_foliage';
}

export function matchesPlantTypeCategory(
  item: Pick<PlantCatalogItem, 'commonName' | 'scientificName' | 'category' | 'careSummary'>,
  category: PlantTypeCategoryId,
): boolean {
  if (category === 'all') return true;
  return inferPlantTypeCategory(item) === category;
}

export function getPlantTypeCategoryLabel(
  category: PlantTypeCategoryId,
  language: SupportedLanguage = 'en',
): string {
  const found = PLANT_TYPE_CATEGORIES.find((c) => c.id === category);
  if (!found) return category;
  return language === 'hi' ? found.labelHi : found.labelEn;
}

export function getPlantTypeCareTips(
  category: PlantTypeCategoryId,
  language: SupportedLanguage = 'en',
): PlantTypeCareTips {
  const isHi = language === 'hi';

  switch (category) {
    case 'fruits':
      return isHi
        ? {
            categoryId: 'fruits',
            title: 'फलों के पौधों की आसान देखभाल',
            subtitle: 'बालकनी या छत के गमलों में मीठे फल उगाने के मुख्य नियम',
            sunlightTip: 'रोज़ कम से कम 6–8 घंटे सीधी धूप दें, तभी अच्छे फूल और फल बनेंगे।',
            wateringTip: 'फूल और फल लगते समय मिट्टी हल्की नम रखें, लेकिन जड़ों में पानी खड़ा न रहने दें।',
            harvestOrBloomTip: 'फल बनने पर हर 2–3 हफ्ते में जैविक खाद (गोबर/वर्मीकम्पोस्ट या केले के छिलके का पानी) दें और हल्की छंटाई करें।',
            soilTip: 'बड़े और गहरे गमले (14–18 इंच) में अच्छी जल निकासी वाली उपजाऊ मिट्टी इस्तेमाल करें।',
          }
        : {
            categoryId: 'fruits',
            title: 'Everyday Care Tips for Fruit Plants',
            subtitle: 'Simple sun, watering, and fruiting habits for balcony & garden pots',
            sunlightTip: 'Give 6–8+ hours of direct sunshine daily so blossoms turn into healthy fruit.',
            wateringTip: 'Keep soil evenly moist while flowering and fruiting—avoid sudden dry-outs that cause fruit drop.',
            harvestOrBloomTip: 'Feed every 2–3 weeks with compost or organic fruit feed, and pick ripe fruits promptly to boost new harvests.',
            soilTip: 'Use a roomy pot with drainage holes and rich, loose potting mix mixed with compost.',
          };

    case 'vegetables':
      return isHi
        ? {
            categoryId: 'vegetables',
            title: 'सब्ज़ियों के पौधों की आसान देखभाल',
            subtitle: 'घर की रसोई के लिए ताज़ा सब्ज़ियाँ उगाने के सरल टिप्स',
            sunlightTip: 'टमाटर, मिर्च, बैंगन और भिंडी जैसी सब्ज़ियों को 5–7 घंटे सीधी धूप चाहिए; पालक हल्की धूप में भी चलता है।',
            wateringTip: 'सुबह-सुबह सीधे जड़ों के पास मिट्टी में पानी दें—पत्तों पर पानी छिड़कने से बचें।',
            harvestOrBloomTip: 'तैयार सब्ज़ियों को समय पर तोड़ते रहें; इससे पौधे में लगातार नई सब्ज़ियाँ आती रहेंगी।',
            soilTip: 'खाद से भरपूर भुरभुरी मिट्टी इस्तेमाल करें और टमाटर-खीरा जैसी बेलों को डंडी का सहारा दें।',
          }
        : {
            categoryId: 'vegetables',
            title: 'Everyday Care Tips for Vegetables',
            subtitle: 'Quick kitchen-garden habits for healthy leaves and steady harvests',
            sunlightTip: 'Fruiting crops (tomatoes, chillies, okra) need 5–7 hours of direct sun; leafy greens thrive in 3–5 hours.',
            wateringTip: 'Water deeply at the base in the morning rather than splashing leaves, keeping soil steadily damp.',
            harvestOrBloomTip: 'Harvest ripe veggies and outer leaves regularly—picking encourages more blooms and fresh pods.',
            soilTip: 'Mix plenty of vermicompost into loose potting soil and add stakes for tall tomato or climbing cucumber vines.',
          };

    case 'flowers':
      return isHi
        ? {
            categoryId: 'flowers',
            title: 'फूलों के पौधों की आसान देखभाल',
            subtitle: 'ज़्यादा कलियाँ और लंबे समय तक खिलने वाले फूलों के लिए',
            sunlightTip: 'अधिकतर फूलों को 4–6 घंटे सुबह की धूप पसंद है; इनडोर फूलों को उजली खिड़की के पास रखें।',
            wateringTip: 'जड़ों के पास पानी दें ताकि पंखुड़ियों और पत्तों पर फफूंद न लगे।',
            harvestOrBloomTip: 'मुरझाए हुए फूलों को समय-समय पर कैंची से काट दें—इससे तुरंत नई कलियाँ आती हैं।',
            soilTip: 'फूलों के मौसम में हर 2–3 हफ्ते में हल्की खाद दें और गमले में पानी न रुकने दें।',
          }
        : {
            categoryId: 'flowers',
            title: 'Everyday Care Tips for Flowering Plants',
            subtitle: 'Easy habits for brighter color and nonstop buds',
            sunlightTip: 'Outdoor bloomers love 4–6 hours of direct sun; indoor bloomers prefer your brightest filtered window.',
            wateringTip: 'Water at the soil rim instead of over blossoms to keep petals clean and prevent rot.',
            harvestOrBloomTip: 'Snip off faded blooms (deadheading) every week so the plant sends energy into fresh buds.',
            soilTip: 'Feed lightly every 2–3 weeks during active blooming using well-draining, compost-rich soil.',
          };

    case 'herbs':
      return isHi
        ? {
            categoryId: 'herbs',
            title: 'हर्ब्स और औषधीय पौधों की देखभाल',
            subtitle: 'तुलसी, पुदीना, कड़ी पत्ता और धनिया को हरा-भरा रखने के नियम',
            sunlightTip: '4–6 घंटे की उजली धूप (खासकर सुबह की धूप) से पत्तों में स्वाद और खुशबू तेज़ रहती है।',
            wateringTip: 'ऊपरी मिट्टी सूखी लगने पर पानी दें; पुदीना और धनिया को नमी पसंद है, जबकि रोज़मेरी को कम पानी चाहिए।',
            harvestOrBloomTip: 'ऊपरी पत्तियों और फूल की मंजरी को नियमित तोड़ें (पिंचिंग)—इससे पौधा घना और झाड़ीदार बनता है।',
            soilTip: 'हल्की भुरभुरी मिट्टी और नीचे छेद वाला गमला रखें ताकि जड़ें सांस ले सकें।',
          }
        : {
            categoryId: 'herbs',
            title: 'Everyday Care Tips for Kitchen & Wellness Herbs',
            subtitle: 'Keep Tulsi, Mint, Curry Leaf, and Basil bushy and flavorful',
            sunlightTip: '4–6 hours of bright sun builds stronger aroma and essential oils in culinary leaves.',
            wateringTip: 'Water when the top 2 cm feels dry—leafy herbs like Mint like steady moisture, while woody Rosemary prefers drier soil.',
            harvestOrBloomTip: 'Pinch off stem tips and early flower buds regularly to encourage thick, bushy leaf growth.',
            soilTip: 'Grow in fast-draining potting mix with compost; give Mint its own pot so runners do not crowd neighbors.',
          };

    case 'succulents_cacti':
      return isHi
        ? {
            categoryId: 'succulents_cacti',
            title: 'सक्युलेंट और कैक्टस की देखभाल',
            subtitle: 'कम पानी और कम मेहनत में चलने वाले मजबूत पौधे',
            sunlightTip: 'इन्हें बहुत रोशनी या 4–6 घंटे की धूप दें—कम रोशनी में इनके तने लंबे और कमजोर हो जाते हैं।',
            wateringTip: 'हमेशा मिट्टी पूरी तरह सूखने के बाद ही (10–21 दिन में) अच्छे से पानी दें, कभी रोज़ थोड़ा पानी न डालें।',
            harvestOrBloomTip: 'अगर पत्ते नरम और पीले पड़ें तो पानी तुरंत बंद कर दें; हल्की झुर्रियाँ प्यास का संकेत हैं।',
            soilTip: 'रेत, परलाइट या बजरी मिली तेज़ पानी निकलने वाली मिट्टी और मिट्टी का (टेराकोटा) गमला सबसे उत्तम है।',
          }
        : {
            categoryId: 'succulents_cacti',
            title: 'Everyday Care Tips for Succulents & Cacti',
            subtitle: 'Soak-and-dry watering and bright sun keep plump leaves thriving',
            sunlightTip: 'Give bright windowsill light or 4–6 hours of sun so rosettes stay tight instead of stretching.',
            wateringTip: 'Wait until soil dries completely from top to bottom (often 10–21 days), then soak deeply until water drains.',
            harvestOrBloomTip: 'Mushy yellow leaves mean too much water; slightly wrinkled leaves are your friendly cue to water.',
            soilTip: 'Always use gritty cactus/succulent soil mixed with sand or perlite in a pot with drainage holes.',
          };

    case 'indoor_foliage':
      return isHi
        ? {
            categoryId: 'indoor_foliage',
            title: 'इंडोर और हरे पत्तों वाले पौधों की देखभाल',
            subtitle: 'लिविंग रूम, बेडरूम और स्टडी कॉर्नर के लिए आसान देखभाल',
            sunlightTip: 'खिड़की से आने वाली उजली, छनी हुई रोशनी सबसे बढ़िया है—तेज़ दोपहर की धूप से पत्ते झुलस सकते हैं।',
            wateringTip: 'तय दिन गिनने के बजाय उंगली से ऊपरी 2–3 सेमी मिट्टी छूकर जांचें; सूखी हो तभी पानी दें।',
            harvestOrBloomTip: 'हर 2–3 हफ्ते में गीले कपड़े से पत्तों की धूल पोंछें ताकि पौधा अच्छे से सांस ले और चमके।',
            soilTip: 'कोकोपीट और परलाइट मिली हवादार मिट्टी रखें और हर बार गमले को थोड़ा घुमाएं ताकि पौधा सीधा बढ़े।',
          }
        : {
            categoryId: 'indoor_foliage',
            title: 'Everyday Care Tips for Indoor & Foliage Plants',
            subtitle: 'Keep houseplants lush in living rooms, bedrooms, and offices',
            sunlightTip: 'Bright filtered daylight near a window is ideal—sheer curtains protect leaves from harsh afternoon scorch.',
            wateringTip: 'Check the top 2–3 cm of soil with a finger before watering instead of watering by the calendar alone.',
            harvestOrBloomTip: 'Wipe broad leaves gently with a damp cloth monthly and rotate pots a quarter turn weekly for even growth.',
            soilTip: 'Choose airy indoor mix with cocopeat and perlite, and always empty excess water out of saucer trays.',
          };

    default:
      return isHi
        ? {
            categoryId: 'all',
            title: 'सभी पौधों की देखभाल के आसान सिद्धांत',
            subtitle: 'फल, सब्ज़ी, फूल, हर्ब्स या इंडोर पौधे देखने के लिए ऊपर कोई श्रेणी चुनें',
            sunlightTip: 'धूप वाले पौधों (फल, सब्ज़ी, कैक्टस) को बालकनी या खुली धूप में, और हरे इंडोर पौधों को उजली खिड़की के पास रखें।',
            wateringTip: 'हमेशा पानी देने से पहले ऊपरी मिट्टी छूकर जांचें—सूखी लगे तभी पानी दें।',
            harvestOrBloomTip: 'सूखे पत्ते और मुरझाए फूल हटाते रहने से पौधे स्वस्थ और रोगमुक्त रहते हैं।',
            soilTip: 'अच्छी जल निकासी (गमले के नीचे छेद) पौधों की जड़ों को सड़ने से बचाने का सबसे आसान तरीका है।',
          }
        : {
            categoryId: 'all',
            title: 'Browse by Plant Type',
            subtitle: 'Pick Fruits, Vegetables, Flowers, Herbs, Succulents, or Indoor plants above for tailored tips',
            sunlightTip: 'Place sun lovers (fruits, veggies, desert cacti) outdoors or by south windows, and foliage plants in bright filtered shade.',
            wateringTip: 'Always feel the top inch of soil first—only water when it feels dry for that plant type.',
            harvestOrBloomTip: 'Snip yellow leaves, faded flowers, and ripe harvests regularly to keep new growth strong.',
            soilTip: 'A pot with drainage holes is the #1 secret to preventing root rot across every plant type.',
          };
  }
}

export function getCardTailoredCareTip(
  item: PlantCatalogItem,
  activeCategory: PlantTypeCategoryId,
  language: SupportedLanguage = 'en',
): string {
  const isHi = language === 'hi';
  const cat = activeCategory === 'all' ? inferPlantTypeCategory(item) : activeCategory;
  const days = item.waterFrequencyDays;

  if (cat === 'fruits') {
    return isHi
      ? `6–8 घंटे धूप · फूल-फल आने पर हर ${days} दिन में मिट्टी नम रखें और जैविक खाद दें`
      : `Needs 6–8h sun · Keep soil evenly moist while fruiting (water every ${days}d)`;
  }
  if (cat === 'vegetables') {
    return isHi
      ? `5–7 घंटे धूप · हर ${days} दिन जड़ों में पानी दें; समय पर तुड़ाई से नई सब्ज़ियाँ आएंगी`
      : `Needs 5–7h sun · Water at base every ${days}d & harvest often for new growth`;
  }
  if (cat === 'flowers') {
    return isHi
      ? `उजली धूप/रोशनी · हर ${days} दिन पानी दें और मुरझाए फूल काटकर नई कलियाँ लाएं`
      : `Bright sun for buds · Water every ${days}d & snip spent blooms to rebloom`;
  }
  if (cat === 'herbs') {
    return isHi
      ? `4–6 घंटे धूप · हर ${days} दिन पानी दें और ऊपरी पत्तियाँ तोड़कर पौधा घना बनाएं`
      : `Needs 4–6h sun · Water every ${days}d & pinch top leaves for bushy growth`;
  }
  if (cat === 'succulents_cacti') {
    return isHi
      ? `तेज़ धूप/रोशनी · मिट्टी पूरी सूखने पर ही (हर ${days} दिन) गहराई से पानी दें`
      : `Loves bright sun · Let soil dry completely before soaking every ${days}d`;
  }
  return isHi
    ? `उजली छनी रोशनी · हर ${days} दिन ऊपरी मिट्टी जांचकर पानी दें`
    : `Bright indirect light · Water every ${days}d when topsoil dries`;
}
