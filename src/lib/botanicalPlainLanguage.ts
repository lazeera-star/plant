import type { SupportedLanguage } from '../types.ts';

export interface ScientificDetailsInfo {
  scientificName: string;
  familyLabel: string;
  originLabel: string;
  nameMeaning: string;
  beginnerNote: string;
  hasKnownScientificName: boolean;
}

export interface PlainLanguageCareGuide {
  shortTip: string;
  watering: string;
  light: string;
  soil: string;
  troubleshooting: string;
}

interface CuratedBotanicalBio {
  commonEn: string;
  commonHi: string;
  familyEn: string;
  familyHi: string;
  originEn: string;
  originHi: string;
  meaningEn: string;
  meaningHi: string;
  noteEn: string;
  noteHi: string;
}

const CURATED_BOTANICAL_BIOS: Record<string, CuratedBotanicalBio> = {
  'monstera deliciosa': {
    commonEn: 'Swiss Cheese Plant',
    commonHi: 'मॉन्स्टेरा (स्विस चीज़ प्लांट)',
    familyEn: 'Arum family (tropical climbing plants)',
    familyHi: 'एरम परिवार (उष्णकटिबंधीय बेल वाले पौधे)',
    originEn: 'Warm rainforests of Central America',
    originHi: 'मध्य अमेरिका के नम वर्षावन',
    meaningEn: '"Monstera" means unusual for its split leaves, and "deliciosa" refers to its sweet tropical fruit.',
    meaningHi: '"मॉन्स्टेरा" इसके अनोखे कटे पत्तों को दर्शाता है, और "डेलिसियोसा" इसके मीठे फल के कारण नाम पड़ा।',
    noteEn: 'Because it grows under jungle trees, it loves bright indirect light and dislikes harsh noon sun.',
    noteHi: 'जंगल में बड़े पेड़ों की छांव में उगने के कारण इसे तेज सीधी धूप के बजाय छनी हुई रोशनी पसंद है।',
  },
  'epipremnum aureum': {
    commonEn: 'Money Plant',
    commonHi: 'मनी प्लांट (गोल्डन पोथोस)',
    familyEn: 'Arum family (hardy trailing vines)',
    familyHi: 'एरम परिवार (मजबूत बेल वाला पौधा)',
    originEn: 'Moorea island in French Polynesia',
    originHi: 'दक्षिण प्रशांत के उष्णकटिबंधीय द्वीप',
    meaningEn: '"Epipremnum" means growing upon tree trunks, and "aureum" means golden for its yellow leaf streaks.',
    meaningHi: '"एपिप्रेमनम" का अर्थ पेड़ के तने पर चढ़ने वाला और "ऑरियम" का अर्थ पत्तों की सुनहरी धारियां है।',
    noteEn: 'One of the easiest beginner vines—handles missed watering and indoor rooms effortlessly.',
    noteHi: 'शुरुआती लोगों के लिए सबसे आसान पौधा—कम रोशनी और घर के अंदर आसानी से बढ़ता है।',
  },
  'dracaena trifasciata': {
    commonEn: 'Snake Plant',
    commonHi: 'स्नेक प्लांट (मदर-इन-लॉज़ टंग)',
    familyEn: 'Asparagus family (tough leaf-storing plants)',
    familyHi: 'एस्पैरेगस परिवार (पानी जमा करने वाले मजबूत पौधे)',
    originEn: 'Dry rocky regions of West Africa',
    originHi: 'पश्चिम अफ्रीका के शुष्क क्षेत्र',
    meaningEn: '"Trifasciata" means three-banded, describing the wavy green stripes on its upright sword-like leaves.',
    meaningHi: '"ट्राइफैसियाटा" का अर्थ तीन धारियों वाला है, जो इसके सीधे पत्तों के पैटर्न को बताता है।',
    noteEn: 'Stores water inside its thick leaves, so overwatering is the only common mistake to avoid.',
    noteHi: 'इसके मोटे पत्तों में पानी जमा रहता है, इसलिए इसे कम पानी देना ही सबसे सुरक्षित है।',
  },
  'sansevieria trifasciata': {
    commonEn: 'Snake Plant',
    commonHi: 'स्नेक प्लांट',
    familyEn: 'Asparagus family (tough leaf-storing plants)',
    familyHi: 'एस्पैरेगस परिवार (पानी जमा करने वाले मजबूत पौधे)',
    originEn: 'Dry rocky regions of West Africa',
    originHi: 'पश्चिम अफ्रीका के शुष्क क्षेत्र',
    meaningEn: 'Previously named after Italian prince Raimondo di Sangro; "trifasciata" describes its triple leaf bands.',
    meaningHi: 'पत्तों पर सांप जैसी धारियों के कारण इसे आम भाषा में स्नेक प्लांट कहा जाता है।',
    noteEn: 'Thrives in Indian bedrooms and offices with very little watering.',
    noteHi: 'बेडरूम और ऑफिस में बहुत कम पानी के साथ भी हरा-भरा रहता है।',
  },
  'spathiphyllum wallisii': {
    commonEn: 'Peace Lily',
    commonHi: 'पीस लिली',
    familyEn: 'Arum family (shade-loving flowering plants)',
    familyHi: 'एरम परिवार (छाया पसंद करने वाले फूलदार पौधे)',
    originEn: 'Shaded tropical forest floors of Colombia and Venezuela',
    originHi: 'दक्षिण अमेरिका के छायादार वर्षावन',
    meaningEn: '"Spathiphyllum" means leaf-like hood, referring to the white petal-like bract around its flower.',
    meaningHi: '"स्पैथिफिलम" का अर्थ पत्ते जैसा सफेद आवरण है, जो इसके सफेद फूल को शांति के झंडे जैसा रूप देता है।',
    noteEn: 'Droops slightly to tell you when it is thirsty, and perks back up quickly after watering.',
    noteHi: 'प्यास लगने पर इसके पत्ते हल्के झुक जाते हैं और पानी देते ही फिर से ताज़ा हो जाते हैं।',
  },
  'zamioculcas zamiifolia': {
    commonEn: 'ZZ Plant',
    commonHi: 'ज़ेडज़ेड प्लांट (ZZ प्लांट)',
    familyEn: 'Arum family (underground bulb-like roots)',
    familyHi: 'एरम परिवार (जड़ों में पानी जमा रखने वाला पौधा)',
    originEn: 'Dry grasslands and forests of Eastern Africa',
    originHi: 'पूर्वी अफ्रीका के शुष्क मैदान',
    meaningEn: 'Named for its glossy, fern-like leaflets that resemble ancient Zamia cycads; shortened to "ZZ".',
    meaningHi: 'इसके चमकदार पत्तों के लैटिन नाम ज़ैमियोकल्कस ज़ैमिफोलिया को छोटा करके "ZZ प्लांट" कहते हैं।',
    noteEn: 'Potato-like roots store water for weeks—ideal for busy schedules and low-light corners.',
    noteHi: 'इसकी जड़ें हफ्तों तक पानी जमा रखती हैं—व्यस्त लोगों और कम रोशनी वाले कमरों के लिए बढ़िया।',
  },
  'aloe vera': {
    commonEn: 'Aloe Vera',
    commonHi: 'एलोवेरा (घृतकुमारी)',
    familyEn: 'Succulent lily family (gel-filled leaves)',
    familyHi: 'सक्युलेंट परिवार (जेल से भरे रसीले पत्ते)',
    originEn: 'Sunny Arabian Peninsula and arid subtropics',
    originHi: 'अरब और शुष्क धूप वाले क्षेत्र',
    meaningEn: '"Aloe" comes from an Arabic word for bitter sap, and "vera" means true medicinal variety.',
    meaningHi: '"एलो" इसके कड़वे रस और "वेरा" का अर्थ असली औषधीय किस्म है।',
    noteEn: 'Loves bright sunny balconies and sandy soil that dries out completely between waterings.',
    noteHi: 'धूप वाली बालकनी और भुरभुरी मिट्टी में खूब बढ़ता है; मिट्टी सूखने पर ही पानी दें।',
  },
  'ocimum tenuiflorum': {
    commonEn: 'Tulsi (Holy Basil)',
    commonHi: 'तुलसी',
    familyEn: 'Mint family (aromatic culinary & medicinal herbs)',
    familyHi: 'पुदीना परिवार (सुगंधित और औषधीय पौधे)',
    originEn: 'Indian subcontinent',
    originHi: 'भारतीय उपमहाद्वीप',
    meaningEn: '"Ocimum" comes from Greek for fragrant herb, and "tenuiflorum" means slender-flowered stalks.',
    meaningHi: '"ऑसिमम" सुगंधित जड़ी-बूटी को और "टेनुइफ्लोरम" इसकी नाजुक मंजरी (फूलों) को दर्शाता है।',
    noteEn: 'Needs 4–6 hours of morning sun and regular light watering; pinch flower spikes for bushier leaves.',
    noteHi: 'सुबह की 4–6 घंटे की धूप और नियमित हल्के पानी में खुश रहती है; मंजरी तोड़ने से पौधा घना होता है।',
  },
  'dypsis lutescens': {
    commonEn: 'Areca Palm',
    commonHi: 'एरेका पाम',
    familyEn: 'Palm family (feathery tropical palms)',
    familyHi: 'पाम परिवार (पंख जैसे कोमल पत्तों वाले पौधे)',
    originEn: 'Humid coastal forests of Madagascar',
    originHi: 'मेडागास्कर के नम तटीय जंगल',
    meaningEn: '"Lutescens" means turning golden-yellow, describing the warm yellow tint on its bamboo-like stems.',
    meaningHi: '"ल्यूटेसेंस" का अर्थ सुनहरा-पीला है, जो इसके बांस जैसे तनों के हल्के पीले रंग को बताता है।',
    noteEn: 'Naturally humidifies indoor rooms; use filtered water if leaf tips start browning.',
    noteHi: 'कमरे की हवा में नमी बढ़ाता है; पत्तों के सिरे भूरे न हों इसके लिए साफ पानी और छनी रोशनी दें।',
  },
  'chrysalidocarpus lutescens': {
    commonEn: 'Areca Palm',
    commonHi: 'एरेका पाम',
    familyEn: 'Palm family (feathery tropical palms)',
    familyHi: 'पाम परिवार (पंख जैसे कोमल पत्तों वाले पौधे)',
    originEn: 'Humid coastal forests of Madagascar',
    originHi: 'मेडागास्कर के नम तटीय जंगल',
    meaningEn: '"Chrysalidocarpus" means golden fruit, and "lutescens" refers to its golden-tinted canes.',
    meaningHi: 'इसके सुनहरे तनों और फलों के कारण यह वैज्ञानिक नाम रखा गया।',
    noteEn: 'Prefers bright filtered light near a window and evenly moist (never soggy) soil.',
    noteHi: 'खिड़की के पास उजली छनी रोशनी और हल्की नम मिट्टी में सबसे अच्छा बढ़ता है।',
  },
  'crassula ovata': {
    commonEn: 'Jade Plant',
    commonHi: 'जेड प्लांट',
    familyEn: 'Stonecrop succulent family (thick water-storing leaves)',
    familyHi: 'सक्युलेंट परिवार (मोटे चमकदार पत्तों वाला पौधा)',
    originEn: 'Sunny dry slopes of South Africa',
    originHi: 'दक्षिण अफ्रीका की धूप वाली पहाड़ियां',
    meaningEn: '"Crassula" means thick for its plump leaves, and "ovata" means egg-shaped.',
    meaningHi: '"क्रैसुला" इसके मोटे पत्तों और "ओवाटा" अंडाकार आकार को दर्शाता है।',
    noteEn: 'Water only when the soil is completely dry; bright morning sun keeps the stems compact and strong.',
    noteHi: 'मिट्टी पूरी तरह सूखने पर ही पानी दें; सुबह की धूप से इसकी टहनियां मजबूत रहती हैं।',
  },
  'ficus elastica': {
    commonEn: 'Rubber Plant',
    commonHi: 'रबर प्लांट',
    familyEn: 'Fig family (glossy-leaf indoor trees)',
    familyHi: 'अंजीर परिवार (चमकदार पत्तों वाले इंडोर पौधे)',
    originEn: 'Northeast India and Southeast Asia',
    originHi: 'पूर्वोत्तर भारत और दक्षिण-पूर्व एशिया',
    meaningEn: '"Elastica" refers to its stretchy milky sap that was historically used to make natural rubber.',
    meaningHi: '"इलास्टिका" इसके दूधिया लचीले रस के कारण पड़ा, जिससे पहले प्राकृतिक रबर बनता था।',
    noteEn: 'Wipe dust off its broad glossy leaves once a month so it can absorb light easily.',
    noteHi: 'महीने में एक बार इसके चौड़े पत्तों को गीले कपड़े से पोंछें ताकि यह अच्छे से धूप सोख सके।',
  },
  'ficus lyrata': {
    commonEn: 'Fiddle Leaf Fig',
    commonHi: 'फिडल लीफ फिग',
    familyEn: 'Fig family (sculptural indoor trees)',
    familyHi: 'अंजीर परिवार (बड़े पत्तों वाला इंडोर पेड़)',
    originEn: 'Warm lowland rainforests of West Africa',
    originHi: 'पश्चिम अफ्रीका के उष्णकटिबंधीय जंगल',
    meaningEn: '"Lyrata" means lyre-shaped, describing its big violin-shaped leaves.',
    meaningHi: '"लाइराटा" का अर्थ वायलिन जैसा आकार है, जो इसके बड़े पत्तों को बताता है।',
    noteEn: 'Likes a steady bright window spot—avoid moving it around too often.',
    noteHi: 'इसे एक ही उजली जगह पर रखना पसंद है—बार-बार जगह बदलने से पत्ते गिर सकते हैं।',
  },
  'chlorophytum comosum': {
    commonEn: 'Spider Plant',
    commonHi: 'स्पाइडर प्लांट',
    familyEn: 'Asparagus family (arching ribbon-leaf plants)',
    familyHi: 'एस्पैरेगस परिवार (लटकने वाले रिबन जैसे पत्ते)',
    originEn: 'Tropical and southern Africa',
    originHi: 'उष्णकटिबंधीय और दक्षिणी अफ्रीका',
    meaningEn: '"Chlorophytum" means green plant, and "comosum" means tufted for its hanging baby plantlets.',
    meaningHi: '"कोमोसम" इसके लटकते हुए छोटे बेबी प्लांट्स (स्पाइडरेट्स) के कारण नाम पड़ा।',
    noteEn: 'Pet-safe, resilient, and grows baby offshoots you can pot into new plants.',
    noteHi: 'पालतू जानवरों के लिए सुरक्षित है और इसके छोटे बेबी प्लांट्स से नए पौधे आसानी से बन जाते हैं।',
  },
  'hibiscus rosa-sinensis': {
    commonEn: 'Hibiscus (Gudhal)',
    commonHi: 'गुड़हल (हिबिस्कस)',
    familyEn: 'Mallow family (vibrant tropical bloomers)',
    familyHi: 'मैलो परिवार (चमकीले फूलों वाले पौधे)',
    originEn: 'Tropical Asia',
    originHi: 'उष्णकटिबंधीय एशिया',
    meaningEn: '"Rosa-sinensis" translates to "Rose of China", given for its showy red petals.',
    meaningHi: 'इसके बड़े चटक फूलों के कारण पुराने वनस्पतिशास्त्रियों ने इसे "रोज़ा-सिनेंसिस" नाम दिया।',
    noteEn: 'Needs plenty of sunshine and regular watering in summer to keep blooming.',
    noteHi: 'लगातार फूल खिलने के लिए भरपूर धूप और गर्मियों में नियमित पानी जरूरी है।',
  },
  'jasminum sambac': {
    commonEn: 'Mogra (Arabian Jasmine)',
    commonHi: 'मोगरा (चमेली)',
    familyEn: 'Olive family (fragrant flowering shrubs)',
    familyHi: 'ऑलिव परिवार (सुगंधित फूलों वाली झाड़ियां)',
    originEn: 'South and Southeast Asia',
    originHi: 'दक्षिण और दक्षिण-पूर्व एशिया',
    meaningEn: '"Jasminum" comes from the Persian word "yasmin" meaning gift from God, prized for night fragrance.',
    meaningHi: '"जैस्मिनम" फारसी शब्द यास्मीन से आया है, जो इसकी रात में महकने वाली खुशबू को दर्शाता है।',
    noteEn: 'Loves warm Indian sunshine and light pruning right after blooms fade.',
    noteHi: 'गर्म धूप पसंद करता है और फूल झड़ने के बाद हल्की छंटाई से नई कलियां आती हैं।',
  },
  'rosa': {
    commonEn: 'Rose',
    commonHi: 'गुलाब',
    familyEn: 'Rose family (classic flowering shrubs)',
    familyHi: 'गुलाब परिवार (फूलदार झाड़ियां)',
    originEn: 'Temperate and subtropical Asia and Europe',
    originHi: 'एशिया और यूरोप के धूप वाले क्षेत्र',
    meaningEn: 'Derived from the ancient Latin "rosa", celebrated worldwide for layered fragrant blooms.',
    meaningHi: 'प्राचीन लैटिन शब्द "रोज़ा" से आया, जो इसकी खुशबूदार पंखुड़ियों के लिए प्रसिद्ध है।',
    noteEn: 'Give 5–6 hours of direct sunlight and water at the soil base rather than wetting the leaves.',
    noteHi: '5–6 घंटे की सीधी धूप दें और पत्तों के बजाय सीधे जड़ों के पास मिट्टी में पानी डालें।',
  },
  'bougainvillea glabra': {
    commonEn: 'Bougainvillea',
    commonHi: 'बोगनवेलिया (कागज़ के फूल)',
    familyEn: 'Four-o’clock family (sun-loving woody climbers)',
    familyHi: 'धूप पसंद करने वाली फूलदार बेल',
    originEn: 'Warm dry regions of South America',
    originHi: 'दक्षिण अमेरिका के गर्म शुष्क क्षेत्र',
    meaningEn: 'Named after 18th-century explorer Louis Antoine de Bougainville; "glabra" means smooth leaves.',
    meaningHi: 'इसकी रंगीन कागज़ जैसी पत्तियों के कारण आम भाषा में कागज़ के फूल भी कहते हैं।',
    noteEn: 'Blooms best in full blistering sun with slightly dry soil between waterings.',
    noteHi: 'तेज धूप और हल्की सूखी मिट्टी में इसमें सबसे ज़्यादा फूल आते हैं।',
  },
  'mentha spicata': {
    commonEn: 'Mint (Pudina)',
    commonHi: 'पुदीना (मिंट)',
    familyEn: 'Mint family (fast-growing kitchen herbs)',
    familyHi: 'पुदीना परिवार (रसोई की सुगंधित हर्ब्स)',
    originEn: 'Europe and Southern Asia',
    originHi: 'यूरोप और दक्षिण एशिया',
    meaningEn: '"Spicata" means spike-shaped, referring to its pointed tiny flower clusters.',
    meaningHi: '"स्पाइकाटा" इसके छोटे नुकीले फूलों के गुच्छों को दर्शाता है।',
    noteEn: 'Keep soil consistently lightly damp and harvest the top leaves regularly to encourage fresh shoots.',
    noteHi: 'मिट्टी में हल्की नमी बनाए रखें और ऊपरी पत्ते नियमित तोड़ते रहें ताकि पौधा घना हो।',
  },
  'murraya koenigii': {
    commonEn: 'Curry Leaf Plant (Kadi Patta)',
    commonHi: 'कड़ी पत्ता (मीठा नीम)',
    familyEn: 'Citrus family (aromatic leaf trees)',
    familyHi: 'नींबू (सिट्रस) परिवार (सुगंधित पत्तों वाला पौधा)',
    originEn: 'India and Sri Lanka',
    originHi: 'भारत और श्रीलंका',
    meaningEn: 'Named in honor of botanists Johann Murray and Johann König who documented South Indian flora.',
    meaningHi: 'दक्षिण भारतीय वनस्पतियों का अध्ययन करने वाले वैज्ञानिकों के नाम पर इसका वैज्ञानिक नाम रखा गया।',
    noteEn: 'Thrives in warm sunlight with occasional diluted buttermilk or compost feeding.',
    noteHi: 'गर्म धूप में खूब बढ़ता है; महीने में एक बार खाद देने से पत्ते गहरे हरे और सुगंधित होते हैं।',
  },
  'echeveria elegans': {
    commonEn: 'Mexican Snowball',
    commonHi: 'मेक्सिकन स्नोबॉल (रसीला गुलाब)',
    familyEn: 'Stonecrop succulent family (rose-shaped water-storing leaves)',
    familyHi: 'सक्युलेंट परिवार (गुलाब जैसे रसीले पत्ते)',
    originEn: 'Semi-desert highlands of central Mexico',
    originHi: 'मध्य मेक्सिको की पहाड़ियाँ',
    meaningEn: 'Named after botanical artist Atanasio Echeverría; "elegans" means neat and graceful for its blue-green rosette.',
    meaningHi: 'इसके गुलाब जैसे सुंदर नीले-हरे पत्तों के कारण इसे "एलिगेंस" कहा गया।',
    noteEn: 'Needs bright sunny windows and gritty soil; never let water sit inside the center rosette.',
    noteHi: 'उजली धूप और भुरभुरी मिट्टी पसंद है; पत्तों के बीच में पानी न भरने दें।',
  },
  'kalanchoe blossfeldiana': {
    commonEn: 'Flaming Katy',
    commonHi: 'फ्लेमिंग केटी (कलंचो)',
    familyEn: 'Stonecrop succulent family (long-blooming succulents)',
    familyHi: 'सक्युलेंट परिवार (लंबे समय तक खिलने वाले फूल)',
    originEn: 'Highland forests of Madagascar',
    originHi: 'मेडागास्कर की पहाड़ियाँ',
    meaningEn: 'Named after German hybridizer Robert Blossfeld who popularized its bright winter flower clusters.',
    meaningHi: 'सर्दियों में गुच्छों में खिलने वाले चमकीले फूलों वाली मजबूत प्रजाति।',
    noteEn: 'Flowers last for weeks in bright window sun; snip faded flower stalks and let soil dry halfway.',
    noteHi: 'उजली धूप में हफ्तों तक फूल टिकते हैं; मुरझाए फूल काट दें और मिट्टी सूखने पर पानी दें।',
  },
  'aristaloe aristata': {
    commonEn: 'Lace Aloe',
    commonHi: 'लेस एलो',
    familyEn: 'Aloe succulent family (pet-friendly soft-toothed rosettes)',
    familyHi: 'एलो परिवार (पालतू-सुरक्षित रसीला पौधा)',
    originEn: 'Mountain grasslands of South Africa',
    originHi: 'दक्षिण अफ्रीका के पहाड़ी क्षेत्र',
    meaningEn: '"Aristata" means tipped with fine bristles, describing the soft white lace-like edges along every leaf.',
    meaningHi: 'इसके पत्तों पर सफेद जाली जैसी किनारियों के कारण इसे लेस एलो कहते हैं।',
    noteEn: 'Unlike true Aloe vera, Lace Aloe is pet-safe and happiest in bright indoor light with sparse watering.',
    noteHi: 'यह एलोवेरा से अलग पालतू जानवरों के लिए सुरक्षित है और कम पानी में खुश रहता है।',
  },
  'portulacaria afra': {
    commonEn: 'Elephant Bush',
    commonHi: 'एलिफेंट बुश (मिनी जेड)',
    familyEn: 'South African succulent shrub family',
    familyHi: 'दक्षिण अफ्रीकी सक्युलेंट झाड़ी परिवार',
    originEn: 'Dry scrublands of South Africa',
    originHi: 'दक्षिण अफ्रीका के शुष्क मैदान',
    meaningEn: '"Afra" means from Africa; wild elephants graze on its juicy mini-jade branches.',
    meaningHi: 'जंगल में हाथियों के इसे खाने के कारण आम भाषा में इसे एलिफेंट बुश कहते हैं।',
    noteEn: '100% pet-safe lookalike to Jade Plant—loves sunny balconies and well-draining soil.',
    noteHi: 'जेड प्लांट जैसा दिखता है पर पालतू जानवरों के लिए पूरी तरह सुरक्षित है।',
  },
  'streptocarpus': {
    commonEn: 'Cape Primrose',
    commonHi: 'केप प्रिमरोज़',
    familyEn: 'African violet family (velvety indoor bloomers)',
    familyHi: 'अफ्रीकन वायलेट परिवार (कोमल पत्तों वाले फूल)',
    originEn: 'Shaded rocky slopes of South Africa',
    originHi: 'दक्षिण अफ्रीका की छायादार ढलानें',
    meaningEn: 'Named from Greek for "twisted fruit" because its slender seed pods spiral neatly.',
    meaningHi: 'इसके मुड़ी हुई फली जैसे बीजों के कारण यह नाम पड़ा; आम नाम केप प्रिमरोज़ है।',
    noteEn: 'Blooms indoors in gentle morning window light when watered only as the top soil dries.',
    noteHi: 'सुबह की हल्की धूप में घर के अंदर लगातार फूल देता है।',
  },
  'guzmania lingulata': {
    commonEn: 'Scarlet Star',
    commonHi: 'स्कार्लेट स्टार ब्रोमेलियाड',
    familyEn: 'Pineapple / bromeliad family (tropical color rosettes)',
    familyHi: 'ब्रोमेलियाड परिवार (रंगीन उष्णकटिबंधीय पौधे)',
    originEn: 'Rainforest canopies of Central & South America',
    originHi: 'मध्य और दक्षिण अमेरिका के वर्षावन',
    meaningEn: 'Named after 18th-century Spanish pharmacist Anastasio Guzmán; "lingulata" means tongue-shaped leaves.',
    meaningHi: 'चमकीले लाल तारे जैसे फूलों के कारण इसे स्कार्लेट स्टार कहा जाता है।',
    noteEn: 'Keep a little fresh filtered water inside its central leaf cup and flush it monthly.',
    noteHi: 'पत्तों के बीच बने कप में साफ पानी रखें और महीने में एक बार बदल दें।',
  },
  'goeppertia makoyana': {
    commonEn: 'Peacock Plant',
    commonHi: 'पीकॉक प्लांट (मोर पंख पौधा)',
    familyEn: 'Prayer plant family (patterned tropical leaves)',
    familyHi: 'प्रेयर प्लांट परिवार (सुंदर चित्रित पत्ते)',
    originEn: 'Humid forests of eastern Brazil',
    originHi: 'पूर्वी ब्राज़ील के नम जंगल',
    meaningEn: 'Honors 19th-century botanist H.R. Goeppert and nursery grower Lambert Makoy.',
    meaningHi: 'मोर के पंख जैसे पत्तों के पैटर्न के कारण इसे पीकॉक प्लांट कहते हैं।',
    noteEn: 'Keep out of harsh noon sun and use filtered or rainwater to avoid brown leaf tips.',
    noteHi: 'तेज धूप से बचाएं और साफ/फिल्टर पानी दें ताकि पत्तों के सिरे न सूखें।',
  },
  'goeppertia veitchiana': {
    commonEn: 'Medallion Prayer Plant',
    commonHi: 'मेडलियन प्रेयर प्लांट',
    familyEn: 'Prayer plant family (night-folding leaves)',
    familyHi: 'प्रेयर प्लांट परिवार',
    originEn: 'Tropical rainforests of Ecuador',
    originHi: 'इक्वाडोर के वर्षावन',
    meaningEn: 'Named for botanists Goeppert and Veitch; its round leaves look like painted medallions.',
    meaningHi: 'गोल पदक जैसे पत्तों और रात को मुड़ने की आदत के कारण यह नाम मिला।',
    noteEn: 'Pet-safe and happiest in medium light with higher humidity.',
    noteHi: 'पालतू जानवरों के लिए सुरक्षित है और हल्की नमी वाली जगह में खूब बढ़ता है।',
  },
  'goeppertia orbifolia': {
    commonEn: 'Silver-Stripe Prayer Plant',
    commonHi: 'सिल्वर-स्ट्राइप प्रेयर प्लांट',
    familyEn: 'Prayer plant family (broad silver-banded leaves)',
    familyHi: 'प्रेयर प्लांट परिवार',
    originEn: 'Shaded tropical floors of Bolivia',
    originHi: 'बोलीविया के छायादार जंगल',
    meaningEn: '"Orbifolia" means round-leaved, referring to its big dinner-plate foliage.',
    meaningHi: '"ऑर्बिफोलिया" का अर्थ गोल पत्तों वाला पौधा है।',
    noteEn: 'Pet-safe; prefers soft filtered light and distilled or rainwater.',
    noteHi: 'छनी हुई रोशनी और नरम पानी में इसके बड़े गोल पत्ते सुंदर रहते हैं।',
  },
  'alocasia amazonica': {
    commonEn: 'African Mask Plant',
    commonHi: 'अफ्रीकन मास्क प्लांट',
    familyEn: 'Arum family (sculptural shield leaves)',
    familyHi: 'एरम परिवार (चमकीले तीर जैसे पत्ते)',
    originEn: 'Nursery hybrid from Southeast Asian rainforest parents',
    originHi: 'दक्षिण-पूर्व एशियाई मूल का हाइब्रिड पौधा',
    meaningEn: 'Originally sold by Amazon Nursery—hence "amazonica"—with striking white-veined arrow leaves.',
    meaningHi: 'सफेद नसों वाले अनोखे तीर जैसे पत्तों के कारण इसे अफ्रीकन मास्क प्लांट कहते हैं।',
    noteEn: 'Enjoys warm humidity and bright indirect light; keep out of reach of curious pets.',
    noteHi: 'हल्की नमी और उजली छनी रोशनी पसंद है; पालतू जानवरों से दूर रखें।',
  },
  'alocasia micholitziana': {
    commonEn: 'Green Velvet Elephant Ear',
    commonHi: 'ग्रीन वेलवेट प्लांट',
    familyEn: 'Arum family (velvet-textured tropical leaves)',
    familyHi: 'एरम परिवार',
    originEn: 'Mountain forests of the Philippines',
    originHi: 'फिलीपींस के पहाड़ी जंगल',
    meaningEn: 'Named after 19th-century plant collector Wilhelm Micholitz.',
    meaningHi: 'मखमली गहरे हरे पत्तों और सफेद नसों के लिए प्रसिद्ध पौधा।',
    noteEn: 'Water when top 3 cm dries and give airy, chunky potting mix.',
    noteHi: 'ऊपरी मिट्टी सूखने पर पानी दें और हवादार मिट्टी रखें।',
  },
  'alocasia reginula': {
    commonEn: 'Black Velvet Plant',
    commonHi: 'ब्लैक वेलवेट प्लांट',
    familyEn: 'Arum family (compact jewel foliage)',
    familyHi: 'एरम परिवार',
    originEn: 'Shaded forest floors of Borneo',
    originHi: 'बोर्नियो के छायादार जंगल',
    meaningEn: '"Reginula" means little queen, celebrating its dark velvety crown.',
    meaningHi: '"रेगिनुला" का अर्थ छोटी रानी है—इसके मखमली काले-हरे पत्तों के लिए नाम पड़ा।',
    noteEn: 'Compact desk plant; avoid soaking wet roots and cold drafts.',
    noteHi: 'छोटा खूबसूरत पौधा; जड़ों में ज़्यादा पानी जमा न होने दें।',
  },
  'ficus benghalensis': {
    commonEn: 'Banyan Indoor Fig',
    commonHi: 'इंडोर बरगद (बैनियन फिग)',
    familyEn: 'Fig family (India’s classic sacred banyan relative)',
    familyHi: 'अंजीर / बरगद परिवार',
    originEn: 'Indian subcontinent',
    originHi: 'भारतीय उपमहाद्वीप',
    meaningEn: '"Benghalensis" literally means of Bengal, honoring India’s native banyan tree.',
    meaningHi: '"बेंघालेंसिस" भारत के प्रसिद्ध बरगद वृक्ष को दर्शाता है।',
    noteEn: 'Much easier indoors than Fiddle Leaf Fig—loves bright window sun and letting top soil dry.',
    noteHi: 'घर के अंदर बहुत आसानी से चलता है; उजली रोशनी में खूब बढ़ता है।',
  },
  'mangifera indica': {
    commonEn: 'Mango Tree',
    commonHi: 'आम का पौधा',
    familyEn: 'Cashew & mango fruit family',
    familyHi: 'आम और काजू फल परिवार',
    originEn: 'South Asia and India',
    originHi: 'भारत और दक्षिण एशिया',
    meaningEn: '"Mangifera" means mango-bearing, and "indica" means native to India.',
    meaningHi: '"इंडिका" इसके भारतीय मूल को दर्शाता है।',
    noteEn: 'Needs 6–8 hours of full outdoor sun and a deep pot with rich compost.',
    noteHi: 'अच्छी बढ़त और फलों के लिए रोज़ 6–8 घंटे की सीधी धूप जरूरी है।',
  },
  'psidium guajava': {
    commonEn: 'Guava Tree (Amrood)',
    commonHi: 'अमरूद (गवावा)',
    familyEn: 'Myrtle fruit family',
    familyHi: 'अमरूद / मर्टल फल परिवार',
    originEn: 'Tropical Americas, widely grown across India',
    originHi: 'उष्णकटिबंधीय क्षेत्र (भारत में खूब उगाया जाता है)',
    meaningEn: '"Guajava" comes from the Taíno word "guayaba" for sweet tropical guava fruit.',
    meaningHi: 'यह मीठे अमरूद फल का वैज्ञानिक नाम है।',
    noteEn: 'Hardy balcony fruit tree—loves full sun, light pruning, and steady moisture while fruiting.',
    noteHi: 'गमले में आसानी से फल देने वाला पौधा; धूप और फल आने पर नियमित पानी दें।',
  },
  'solanum lycopersicum': {
    commonEn: 'Tomato',
    commonHi: 'टमाटर',
    familyEn: 'Nightshade vegetable family',
    familyHi: 'सब्जी (सोलानेसी) परिवार',
    originEn: 'Andean foothills of South America',
    originHi: 'दक्षिण अमेरिका',
    meaningEn: '"Lycopersicum" playfully means "wolf peach" in old botanical Latin.',
    meaningHi: 'टमाटर का वैज्ञानिक नाम; आज यह हर रसोई बगीचे की मुख्य सब्जी है।',
    noteEn: 'Give 6+ hours of sun, a support stick, and regular base watering.',
    noteHi: '6 घंटे की धूप, सहारे के लिए डंडी और जड़ों में नियमित पानी दें।',
  },
  'solanum melongena': {
    commonEn: 'Eggplant (Brinjal)',
    commonHi: 'बैंगन',
    familyEn: 'Nightshade vegetable family',
    familyHi: 'सब्जी (सोलानेसी) परिवार',
    originEn: 'India and South Asia',
    originHi: 'भारत और दक्षिण एशिया',
    meaningEn: '"Melongena" comes from the Sanskrit/Arabic names for brinjal.',
    meaningHi: 'बैंगन की उत्पत्ति भारत में हुई और नाम भी प्राचीन भारतीय-अरबी शब्दों से आया।',
    noteEn: 'Loves warm sunshine and compost; pick shiny fruits while tender.',
    noteHi: 'गर्म धूप और खाद पसंद है; चमकदार फल नरम रहने पर तोड़ लें।',
  },
  'abelmoschus esculentus': {
    commonEn: 'Okra (Bhindi)',
    commonHi: 'भिंडी',
    familyEn: 'Hibiscus & mallow family',
    familyHi: 'गुड़हल और भिंडी परिवार',
    originEn: 'Northeast Africa & South Asia',
    originHi: 'उत्तर-पूर्वी अफ्रीका और दक्षिण एशिया',
    meaningEn: '"Esculentus" simply means edible, and its yellow flowers closely match hibiscus!',
    meaningHi: '"एस्कुलेंटस" का अर्थ खाने योग्य है; इसके फूल गुड़हल जैसे दिखते हैं।',
    noteEn: 'Loves hot terrace sunshine; harvest pods every 2–3 days for continuous fruiting.',
    noteHi: 'तेज धूप पसंद है; हर 2–3 दिन में भिंडी तोड़ते रहने से लगातार नई फसल आती है।',
  },
  'spinacia oleracea': {
    commonEn: 'Spinach (Palak)',
    commonHi: 'पालक',
    familyEn: 'Beet & amaranth leafy-green family',
    familyHi: 'हरी पत्तेदार सब्जी परिवार',
    originEn: 'Persia (modern Iran)',
    originHi: 'प्राचीन फारस (ईरान)',
    meaningEn: '"Oleracea" means kitchen-garden vegetable or potherb.',
    meaningHi: '"ओलेरेसिया" का अर्थ रसोई बगीचे की हरी सब्जी है।',
    noteEn: 'Cut outer leaves often and keep soil evenly moist in cooler bright spots.',
    noteHi: 'बाहरी पत्ते काटकर इस्तेमाल करें और मिट्टी में हल्की नमी बनाए रखें।',
  },
  'cucumis sativus': {
    commonEn: 'Cucumber',
    commonHi: 'खीरा',
    familyEn: 'Gourd & melon vine family',
    familyHi: 'लौकी-ककड़ी बेल परिवार',
    originEn: 'Northern India (Himalayan foothills)',
    originHi: 'उत्तर भारत (हिमालय की तराई)',
    meaningEn: '"Sativus" means cultivated in home gardens for thousands of years.',
    meaningHi: '"सैटिवस" का अर्थ सदियों से बगीचों में उगाया जाने वाला पौधा है।',
    noteEn: 'Provide a trellis and water daily during hot summer fruiting.',
    noteHi: 'बेल को चढ़ने का सहारा दें और गर्मी में रोज़ मिट्टी में पानी दें।',
  },
  'punica granatum nana': {
    commonEn: 'Dwarf Pomegranate',
    commonHi: 'मिनी अनार',
    familyEn: 'Pomegranate fruit family',
    familyHi: 'अनार फल परिवार',
    originEn: 'Iran to Northern India',
    originHi: 'ईरान से उत्तर भारत',
    meaningEn: '"Punica" refers to ancient Carthage, and "granatum" means many-seeded.',
    meaningHi: '"ग्रेनेटम" का अर्थ कई दानों वाला और "नाना" का अर्थ छोटे आकार की किस्म है।',
    noteEn: 'Pet-safe patio fruit shrub that rewards 6+ hours of sun with bright orange blooms and mini fruits.',
    noteHi: 'बालकनी गमले के लिए बढ़िया छोटा अनार—भरपूर धूप में नारंगी फूल और फल देता है।',
  },
  'citrus × meyeri': {
    commonEn: 'Meyer Lemon',
    commonHi: 'मीठा नींबू (मेयर लेमन)',
    familyEn: 'Citrus fruit family',
    familyHi: 'नींबू / सिट्रस परिवार',
    originEn: 'China (cross between lemon and sweet mandarin)',
    originHi: 'चीन (नींबू और संतरे की प्राकृतिक किस्म)',
    meaningEn: 'Named after plant explorer Frank N. Meyer who introduced this sweeter thin-skinned lemon.',
    meaningHi: 'यह पतले छिलके और कम खट्टास वाला सुगंधित नींबू है।',
    noteEn: 'Give 6–8 hours of sunlight and let top 3 cm dry between deep waterings.',
    noteHi: 'रोज़ 6–8 घंटे की धूप दें और ऊपरी मिट्टी सूखने पर भरपूर पानी दें।',
  },
  'fragaria × ananassa': {
    commonEn: 'Strawberry',
    commonHi: 'स्ट्रॉबेरी',
    familyEn: 'Rose & berry family',
    familyHi: 'गुलाब और बेरी फल परिवार',
    originEn: 'Garden hybrid bred from American strawberries',
    originHi: 'मीठी बगीचा बेरी किस्म',
    meaningEn: '"Fragaria" means fragrant, and "ananassa" compares its sweet aroma to pineapple.',
    meaningHi: '"फ्रागेरिया" का अर्थ खुशबूदार है—इसके मीठे महकते फलों के कारण नाम पड़ा।',
    noteEn: 'Pet-safe; keep soil moist (not soggy) under mulch in sunny pots or hanging baskets.',
    noteHi: 'पालतू-सुरक्षित है; धूप वाले गमले में मिट्टी हल्की नम रखें और पकी बेरी तोड़ें।',
  },
};

const FAMILY_EXPLAINERS: Record<string, { en: string; hi: string }> = {
  araceae: {
    en: 'Arum family — tropical foliage plants that love bright indirect light and airy soil.',
    hi: 'एरम परिवार — उष्णकटिबंधीय हरे पौधे जिन्हें छनी हुई रोशनी और हल्की हवादार मिट्टी पसंद है।',
  },
  asparagaceae: {
    en: 'Asparagus family — sturdy indoor foliage plants that tolerate busy schedules.',
    hi: 'एस्पैरेगस परिवार — मजबूत इंडोर पौधे जो कम देखभाल में भी अच्छे चलते हैं।',
  },
  arecaceae: {
    en: 'Palm family — graceful, feathery indoor & balcony palms that enjoy gentle humidity.',
    hi: 'पाम परिवार — कोमल पंख जैसे पत्तों वाले पौधे जिन्हें हल्की नमी पसंद है।',
  },
  cactaceae: {
    en: 'Cactus family — sun-loving desert plants that store water in thick stems.',
    hi: 'कैक्टस परिवार — धूप पसंद करने वाले पौधे जो अपने तने में पानी जमा रखते हैं।',
  },
  crassulaceae: {
    en: 'Stonecrop succulent family — plump water-storing leaves that dislike soggy roots.',
    hi: 'सक्युलेंट परिवार — मोटे पत्तों वाले पौधे जिन्हें कम पानी और सूखी मिट्टी पसंद है।',
  },
  asphodelaceae: {
    en: 'Aloe & succulent family — sun-hardy rosette plants with moisture-rich leaves.',
    hi: 'एलो और सक्युलेंट परिवार — धूप सहने वाले रसीले पत्तों के पौधे।',
  },
  moraceae: {
    en: 'Fig family — glossy-leaved shrubs and indoor trees that enjoy steady light.',
    hi: 'अंजीर परिवार — चमकदार पत्तों वाले मजबूत इंडोर पेड़ और झाड़ियां।',
  },
  lamiaceae: {
    en: 'Mint & basil family — fragrant kitchen herbs that thrive with sun and regular snipping.',
    hi: 'पुदीना और तुलसी परिवार — सुगंधित रसोई और औषधीय पौधे।',
  },
  orchidaceae: {
    en: 'Orchid family — air-root bloomers that prefer chunky bark mix instead of dense garden soil.',
    hi: 'ऑर्किड परिवार — हवा में सांस लेने वाली जड़ों वाले फूलदार पौधे, जिन्हें भुरभुरी छाल की मिट्टी पसंद है।',
  },
  marantaceae: {
    en: 'Prayer plant family — patterned tropical leaves that fold up gently at night.',
    hi: 'प्रेयर प्लांट परिवार — सुंदर पैटर्न वाले पत्ते जो रात में हल्के मुड़ जाते हैं।',
  },
  malvaceae: {
    en: 'Hibiscus & mallow family — vibrant sun-loving flowering plants.',
    hi: 'गुड़हल परिवार — धूप में खिलने वाले रंगीन फूलदार पौधे।',
  },
  rosaceae: {
    en: 'Rose family — classic fragrant flowering shrubs that love morning sunshine.',
    hi: 'गुलाब परिवार — सुबह की धूप पसंद करने वाले खुशबूदार फूलों के पौधे।',
  },
  rutaceae: {
    en: 'Citrus family — aromatic sun-loving fruiting and culinary plants.',
    hi: 'नींबू (सिट्रस) परिवार — सुगंधित पत्तों और खट्टे फलों वाले धूप पसंद पौधे।',
  },
  solanaceae: {
    en: 'Nightshade & vegetable family — sunny balcony edibles and fragrant night bloomers.',
    hi: 'सब्जी और फूल परिवार — धूप वाली बालकनी में उगने वाले पौधे।',
  },
  polypodiaceae: {
    en: 'Fern family — soft shade-loving fronds that enjoy humidity and evenly moist soil.',
    hi: 'फर्न परिवार — छाया और नमी पसंद करने वाले मुलायम पत्तों के पौधे।',
  },
  nephrolepidaceae: {
    en: 'Sword fern family — lush arching indoor ferns that love misting and soft light.',
    hi: 'फर्न परिवार — घने और मुलायम पत्तों वाले पौधे जिन्हें हल्की नमी पसंद है।',
  },
};

function cleanKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isProbablyScientificName(text: string): boolean {
  const cleaned = cleanKey(text);
  if (!cleaned) return false;
  if (CURATED_BOTANICAL_BIOS[cleaned]) return true;
  // Detect typical Latin binomial suffixes when there is no everyday English word
  return (
    /^[A-Z][a-z]+ [a-z]{3,}(?: [a-z]+)?$/.test(text.trim()) &&
    /(aceae|folia|flora|ensis|fera|iata|ata|osa|ica|eus|um|us|is|ii)\b/i.test(text)
  );
}

const GENUS_FIRST_LATIN_PATTERNS: RegExp[] = [
  /^monstera deliciosa$/i,
  /^echeveria elegans$/i,
  /^kalanchoe blossfeldiana$/i,
  /^bromeliad guzmania$/i,
  /^guzmania hope$/i,
  /^calathea /i,
  /^alocasia /i,
  /^ficus audrey$/i,
  /^sansevieria starfish$/i,
  /^streptocarpus\b/i,
  /^portulacaria afra\b/i,
  /^aloe aristata\b/i,
  /^cooperi haworthia$/i,
  /^jasmine polyanthum$/i,
];

/**
 * Ensures the everyday Common Name is ALWAYS displayed first and prominently,
 * stripping appended "(Scientific Name)" suffixes and translating bare Latin names.
 */
export function getDisplayCommonName(
  rawCommonName?: string | null,
  rawScientificName?: string | null,
  language: SupportedLanguage = 'en',
): string {
  const rawCommon = String(rawCommonName || '').trim();
  const rawSci = String(rawScientificName || '').trim();

  // Strip trailing parenthetical Latin name e.g. "Money Plant (Epipremnum aureum)" -> "Money Plant"
  const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(rawCommon);
  const baseCommon = parenMatch ? parenMatch[1].trim() : rawCommon;
  const extractedParen = parenMatch ? parenMatch[2].trim() : '';

  const sciCandidate = cleanKey(rawSci || extractedParen || baseCommon);
  const bio = CURATED_BOTANICAL_BIOS[sciCandidate];

  if (bio && (!baseCommon || isProbablyScientificName(baseCommon) || GENUS_FIRST_LATIN_PATTERNS.some((rx) => rx.test(rawCommon) || rx.test(baseCommon)))) {
    return language === 'hi' ? bio.commonHi : bio.commonEn;
  }

  // If the stored name literally equals the scientific name and we know a friendly common name
  if (bio && cleanKey(baseCommon) === sciCandidate) {
    return language === 'hi' ? bio.commonHi : bio.commonEn;
  }

  // Fallback friendly labels for botanical genus-first seed names without custom bio overrides
  if (/^bromeliad guzmania$/i.test(baseCommon)) {
    return language === 'hi' ? 'स्कार्लेट स्टार ब्रोमेलियाड' : 'Scarlet Star';
  }
  if (/^guzmania hope$/i.test(baseCommon)) {
    return language === 'hi' ? 'ऑरेंज स्टार ब्रोमेलियाड' : 'Orange Star';
  }
  if (/^sansevieria starfish$/i.test(baseCommon)) {
    return language === 'hi' ? 'स्टारफिश स्नेक प्लांट' : 'Starfish Snake Plant';
  }
  if (/^cooperi haworthia$/i.test(baseCommon)) {
    return language === 'hi' ? 'ग्लास-टिप एलो' : 'Glass-Tip Succulent';
  }
  if (/^jasmine polyanthum$/i.test(baseCommon)) {
    return language === 'hi' ? 'गुलाबी चमेली (पिंक जैस्मिन)' : 'Pink Jasmine';
  }
  if (/^calathea freddie$/i.test(baseCommon)) {
    return language === 'hi' ? 'धारीदार प्रेयर प्लांट' : 'Striped Prayer Plant';
  }
  if (/^calathea white fusion$/i.test(baseCommon)) {
    return language === 'hi' ? 'सफेद मार्बल प्रेयर प्लांट' : 'White Marbled Prayer Plant';
  }
  if (/^calathea medallion$/i.test(baseCommon)) {
    return language === 'hi' ? 'मेडलियन प्रेयर प्लांट' : 'Medallion Prayer Plant';
  }
  if (/^calathea orbifolia$/i.test(baseCommon)) {
    return language === 'hi' ? 'गोल-पत्तों वाला प्रेयर प्लांट' : 'Round-Leaf Prayer Plant';
  }
  if (/^calathea makoyana/i.test(rawCommon)) {
    return language === 'hi' ? 'पीकॉक प्रेयर प्लांट' : 'Peacock Plant';
  }
  if (/^alocasia frydek$/i.test(baseCommon)) {
    return language === 'hi' ? 'ग्रीन वेलवेट प्लांट' : 'Green Velvet Elephant Ear';
  }
  if (/^alocasia black velvet$/i.test(baseCommon)) {
    return language === 'hi' ? 'ब्लैक वेलवेट प्लांट' : 'Black Velvet Plant';
  }
  if (/^alocasia polly$/i.test(baseCommon)) {
    return language === 'hi' ? 'अफ्रीकन मास्क प्लांट' : 'African Mask Plant';
  }
  if (/^aeonium sunburst$/i.test(baseCommon)) {
    return language === 'hi' ? 'सनबर्स्ट पिनव्हील' : 'Sunburst Pinwheel';
  }
  if (/^kalanchoe flapjacks desert$/i.test(baseCommon)) {
    return language === 'hi' ? 'डेज़र्ट पैडल सक्युलेंट' : 'Desert Paddle Plant';
  }
  if (/^philodendron brasil$/i.test(baseCommon)) {
    return language === 'hi' ? 'ब्रासिल हार्टलीफ वाइन' : 'Brasil Heartleaf';
  }
  if (/^philodendron micans$/i.test(baseCommon)) {
    return language === 'hi' ? 'मखमली हार्टलीफ वाइन' : 'Velvet Heartleaf';
  }
  if (/^philodendron xanadu$/i.test(baseCommon)) {
    return language === 'hi' ? 'ज़ानाडू हरे पत्ते' : 'Xanadu Leaf Plant';
  }
  if (/^philodendron prince of orange$/i.test(baseCommon)) {
    return language === 'hi' ? 'ऑरेंज फ्लेम फिलोडेंड्रोन' : 'Orange Flame Plant';
  }

  if (baseCommon) return baseCommon;
  if (bio) return language === 'hi' ? bio.commonHi : bio.commonEn;
  return language === 'hi' ? 'आपका पौधा' : 'Your Plant';
}

export function extractCleanScientificName(
  rawCommonName?: string | null,
  rawScientificName?: string | null,
): string {
  const sci = String(rawScientificName || '').trim();
  const common = String(rawCommonName || '').trim();
  if (
    sci &&
    sci.toLowerCase() !== 'species undetermined' &&
    sci.toLowerCase() !== 'species to confirm' &&
    sci.toLowerCase() !== common.toLowerCase()
  ) {
    return sci;
  }
  const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(common);
  if (parenMatch && parenMatch[2].trim().length >= 3) {
    return parenMatch[2].trim();
  }
  if (sci && sci.toLowerCase() !== 'species undetermined' && sci.toLowerCase() !== 'species to confirm') {
    return sci;
  }
  return '';
}

/**
 * Generates a beginner-friendly explanation of the plant's scientific name,
 * family, and origin for the expandable "Scientific & Botanical Details" toggle.
 */
export function getScientificDetailsExplanation(params: {
  commonName?: string | null;
  scientificName?: string | null;
  family?: string | null;
  language?: SupportedLanguage;
}): ScientificDetailsInfo {
  const lang: SupportedLanguage = params.language === 'hi' ? 'hi' : 'en';
  const isHi = lang === 'hi';
  const cleanSci = extractCleanScientificName(params.commonName, params.scientificName);
  const displayCommon = getDisplayCommonName(params.commonName, params.scientificName, lang);
  const lookupKey = cleanKey(cleanSci);
  const genusKey = lookupKey.split(' ')[0] || '';
  const bio = CURATED_BOTANICAL_BIOS[lookupKey] || CURATED_BOTANICAL_BIOS[genusKey];

  if (bio) {
    return {
      scientificName: cleanSci || (isHi ? 'पुष्टि की जा रही है' : 'To be confirmed'),
      familyLabel: isHi ? bio.familyHi : bio.familyEn,
      originLabel: isHi ? bio.originHi : bio.originEn,
      nameMeaning: isHi ? bio.meaningHi : bio.meaningEn,
      beginnerNote: isHi ? bio.noteHi : bio.noteEn,
      hasKnownScientificName: Boolean(cleanSci),
    };
  }

  const famKey = cleanKey(params.family);
  const famInfo = FAMILY_EXPLAINERS[famKey];
  const rawFamily = String(params.family || '').trim();

  const familyLabel = famInfo
    ? isHi
      ? famInfo.hi
      : famInfo.en
    : rawFamily
    ? isHi
      ? `${rawFamily} वनस्पति परिवार`
      : `${rawFamily} plant family`
    : isHi
    ? 'घरेलू और बागवानी पौधा समूह'
    : 'Home & garden botanical group';

  const parts = cleanSci.split(/\s+/).filter(Boolean);
  const genus = parts[0] || '';
  const species = parts[1] || '';

  const nameMeaning = cleanSci
    ? isHi
      ? `"${genus}" इस पौधे का समूह (जीनस) बताता है${species ? ` और "${species}" इसकी खास किस्म को पहचानता है` : ''}। दुनिया भर के माली एक ही पौधे को पहचानने के लिए यह नाम इस्तेमाल करते हैं।`
      : `"${genus}" names its plant group (genus)${species ? `, while "${species}" identifies this exact variety` : ''}. Gardeners worldwide use this shared Latin name so "${displayCommon}" never gets mixed up with other plants.`
    : isHi
    ? 'पौधे की प्रजाति की सटीक पुष्टि करने के लिए स्कैन या लाइव रिसर्च का उपयोग करें।'
    : 'Run a photo scan or quick plant search to confirm its exact Latin botanical name.';

  const originLabel = isHi
    ? 'गर्म और समशीतोष्ण प्राकृतिक आवास'
    : 'Warm tropical to temperate native habitats';

  const beginnerNote = isHi
    ? 'आपको लैटिन नाम याद रखने की ज़रूरत नहीं है—बस इसके पानी और धूप के आसान संकेत देखें।'
    : 'You never need to memorize the Latin name—just follow the simple light and soil-check tips.';

  return {
    scientificName: cleanSci || (isHi ? 'पुष्टि बाकी है' : 'Not confirmed yet'),
    familyLabel,
    originLabel,
    nameMeaning,
    beginnerNote,
    hasKnownScientificName: Boolean(cleanSci),
  };
}

/**
 * Translates raw care stats into plain, warm, beginner-friendly English or Hindi guidance.
 */
export function getPlainLanguageCareGuide(params: {
  commonName?: string | null;
  wateringDays?: number | null;
  sunlight?: string | null;
  soilType?: string | null;
  humidity?: string | null;
  location?: string | null;
  language?: SupportedLanguage;
}): PlainLanguageCareGuide {
  const isHi = params.language === 'hi';
  const days = Math.max(1, Math.round(Number(params.wateringDays) || 7));
  const rawLight = String(params.sunlight || '').toLowerCase();
  const rawSoil = String(params.soilType || '').trim();

  // Plain-language watering
  let watering: string;
  if (days <= 2) {
    watering = isHi
      ? `लगभग हर ${days} दिन में पानी दें। मिट्टी को हल्का नम रखें, लेकिन गमले में पानी जमा न होने दें।`
      : `Water about every ${days} day${days === 1 ? '' : 's'}. Keep the soil lightly damp, never standing in water.`;
  } else if (days <= 5) {
    watering = isHi
      ? `हर ${days} दिन में पानी दें। पानी देने से पहले उंगली से ऊपरी 2 सेमी मिट्टी सूखी है या नहीं, जांच लें।`
      : `Water every ${days} days. Touch the top inch of soil first—if it feels dry, give it a thorough drink.`;
  } else if (days <= 10) {
    watering = isHi
      ? `लगभग हफ्ते में एक बार (हर ${days} दिन) पानी दें। मिट्टी का ऊपरी हिस्सा सूखने पर ही पानी डालें।`
      : `Water roughly every ${days} days—let the top half of the soil dry out before watering again.`;
  } else {
    watering = isHi
      ? `बहुत कम पानी चाहिए—हर ${days} दिन में मिट्टी पूरी तरह सूखने के बाद ही पानी दें।`
      : `Very low thirst—water only every ${days} days once the soil feels completely dry.`;
  }

  // Plain-language light
  let light: string;
  if (rawLight.includes('direct') || rawLight.includes('full sun')) {
    light = isHi
      ? 'सीधी धूप पसंद है—धूप वाली बालकनी या दक्षिण/पश्चिम खिड़की के पास रखें।'
      : 'Loves sunny spots—place on a bright balcony or right next to a sunny window.';
  } else if (rawLight.includes('low') || rawLight.includes('shade')) {
    light = isHi
      ? 'कम या हल्की रोशनी में भी खुश रहता है—सीधी तेज धूप से दूर कमरे के अंदर रखें।'
      : 'Happy in gentle indoor light—keep away from harsh direct afternoon sun.';
  } else {
    light = isHi
      ? 'उजली लेकिन छनी हुई रोशनी (पर्दे वाली खिड़की के पास) इसके लिए सबसे बढ़िया है।'
      : 'Best in bright, gentle light—near a window with a sheer curtain, out of harsh noon sun.';
  }

  // Plain-language soil
  const soil = rawSoil
    ? isHi
      ? `अच्छी जल निकासी वाली भुरभुरी मिट्टी (${rawSoil}) इस्तेमाल करें और गमले के नीचे छेद जरूर हो।`
      : `Use airy, well-draining potting mix (${rawSoil}) in a pot with drainage holes.`
    : isHi
    ? 'भुरभुरी, पानी निकलने वाली गमले की मिट्टी (कोकोपीट + खाद + थोड़ी रेत/परलाइट) सबसे अच्छी रहती है।'
    : 'Use a loose, well-draining potting mix so extra water flows freely out of the bottom holes.';

  // Plain-language troubleshooting
  const troubleshooting = isHi
    ? 'पीले और नरम पत्ते ज़्यादा पानी का संकेत हैं; सूखे-भुरभुरे किनारे कम पानी या तेज धूप बताते हैं।'
    : 'Yellow, soft leaves usually mean too much water; crispy brown edges mean dry air, missed watering, or too much harsh sun.';

  // Short one-liner for plant cards
  const lightShort = rawLight.includes('direct') || rawLight.includes('full sun')
    ? isHi
      ? 'धूप वाली जगह'
      : 'Sunny spot'
    : rawLight.includes('low') || rawLight.includes('shade')
    ? isHi
      ? 'हल्की रोशनी'
      : 'Low-to-medium light'
    : isHi
    ? 'उजली छनी रोशनी'
    : 'Bright indirect light';

  const shortTip = isHi
    ? `हर ${days} दिन मिट्टी जांचकर पानी दें · ${lightShort}`
    : `Water every ${days}d when topsoil dries · ${lightShort}`;

  return {
    shortTip,
    watering,
    light,
    soil,
    troubleshooting,
  };
}
