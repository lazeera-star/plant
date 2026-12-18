import React from 'react';
import {
  ArrowLeft,
  Camera,
  Database,
  Download,
  Phone,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { SupportedLanguage } from '../types';

interface PrivacyNoticePageProps {
  language: SupportedLanguage;
  onClose: () => void;
}

export const PrivacyNoticePage: React.FC<PrivacyNoticePageProps> = ({
  language,
  onClose,
}) => {
  const isHi = language === 'hi';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-notice-title"
      data-testid="privacy-notice-page"
      className="fixed inset-0 z-50 overflow-y-auto bg-[#F7F3E8] dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6]"
    >
      <div className="max-w-3xl mx-auto px-4 sm:px-8 py-6 sm:py-10 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px]"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'वापस जाएँ' : 'Back'}</span>
          </button>

          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#123524] dark:text-[#9BB39E]">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'क्लोज़्ड बीटा गोपनीयता' : 'Closed Beta Privacy'}</span>
          </span>
        </div>

        <header className="space-y-2">
          <h1
            id="privacy-notice-title"
            className="font-display text-2xl sm:text-3xl font-semibold text-[#123524] dark:text-[#F3EFE6]"
          >
            {isHi ? 'Plantify गोपनीयता सूचना' : 'Plantify Privacy Notice'}
          </h1>
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            {isHi
              ? 'यह पृष्ठ सरल भाषा में बताता है कि Plantify क्या डेटा सहेजता है, Pl@ntNet और Google Gemini को क्या भेजा जाता है, और केयरटेकर संपर्क विवरण कैसे संभाले जाते हैं।'
              : 'Plain-language overview of what Plantify stores, what is sent to Pl@ntNet and Google Gemini, how caretaker phone numbers are handled, and how you control your data.'}
          </p>
        </header>

        <div className="space-y-4">
          {/* 1. What is stored */}
          <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
              <Database className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? '1. क्या डेटा सहेजा जाता है' : '1. What is stored'}
              </h2>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              <li>
                {isHi
                  ? 'खाता विवरण: आपका ईमेल, प्रोफ़ाइल नाम, भाषा और थीम प्राथमिकताएँ, तथा आपका उपयोग किया गया बीटा इनवाइट कोड।'
                  : 'Account details: your email address, profile name, language and theme preferences, and your redeemed beta invite code.'}
              </li>
              <li>
                {isHi
                  ? 'पौधों का डेटा: आपके पौधों के नाम, कमरे/स्थान, देखभाल शेड्यूल, कार्य इतिहास, स्वास्थ्य नोट्स और सहेजी गई देखभाल गाइड।'
                  : 'Plant records: your plant names, rooms/locations, care schedules, task history, health notes, and cached care guides.'}
              </li>
              <li>
                {isHi
                  ? 'निजी पौधों की फ़ोटो: आपके अपने खाते के निजी फ़ोल्डर में सहेजी जाती हैं और केवल अल्पकालिक साइन किए गए लिंक के ज़रिए केवल आपके लिए खुलती हैं।'
                  : 'Private plant photos: stored in a private per-user folder and accessed only for your signed-in account via short-lived signed URLs.'}
              </li>
              <li>
                {isHi
                  ? 'दैनिक AI उपयोग गणना: प्रति-उपयोगकर्ता दैनिक सीमा (30 अनुरोध/दिन) लागू करने के लिए केवल दैनिक अनुरोध संख्या सहेजी जाती है।'
                  : 'Daily AI usage count: a simple daily counter used to enforce the per-user daily AI limit.'}
              </li>
            </ul>
          </section>

          {/* 2. Photos and chat text sent to Pl@ntNet and Google Gemini */}
          <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
              <Camera className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi
                  ? '2. Pl@ntNet और Google Gemini को भेजा जाने वाला डेटा'
                  : '2. Scan photos and chat text sent to Pl@ntNet & Google Gemini'}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {isHi
                ? 'जब आप पौधे की पहचान के लिए कैमरा स्कैन करते हैं, तो आपके द्वारा अपलोड की गई स्कैन फ़ोटो हमारे सर्वर के माध्यम से Pl@ntNet और Google Gemini को भेजी जाती हैं ताकि प्रजाति की पहचान, पृष्ठभूमि रोशनी के संकेत और देखभाल सुझाव तैयार किए जा सकें। रोग की जाँच, देखभाल गाइड और प्लांट हेल्पर चैट प्रश्न Google Gemini को भेजे जाते हैं। कृपया संवेदनशील व्यक्तिगत जानकारी या निजी दस्तावेज़ों की फ़ोटो अपलोड न करें।'
                : 'When you scan a plant to identify it, the scan photos you submit are sent through our server to Pl@ntNet and Google Gemini to identify the species, check background lighting hints, and explain care. Health diagnosis photos, care guide requests, and Plant Helper chat messages are sent to Google Gemini. Please avoid uploading photos or messages containing sensitive personal information.'}
            </p>
          </section>

          {/* 3. Caretaker numbers are third-party data */}
          <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
              <Phone className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? '3. केयरटेकर का नंबर तृतीय-पक्ष डेटा है' : '3. Caretaker numbers are third-party personal data'}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {isHi
                ? 'आपातकालीन केयरटेकर का नाम और WhatsApp नंबर किसी अन्य व्यक्ति (तृतीय पक्ष) का व्यक्तिगत डेटा है। कृपया इसे तभी सहेजें जब आपके पास उनकी स्पष्ट सहमति हो। Plantify कभी भी अपने आप संदेश नहीं भेजता — आप हर बार WhatsApp संदेश की समीक्षा करके स्वयं भेजते हैं, और आप सेटिंग्स से उनका नंबर कभी भी हटा सकते हैं।'
                : 'An emergency caretaker name and WhatsApp phone number is third-party personal data belonging to another person. Only enter and save a caretaker contact after getting their permission. Plantify never sends automated messages — WhatsApp updates are always reviewed and sent manually by you, and you can edit or delete the caretaker contact anytime.'}
            </p>
          </section>

          {/* 4. Your controls */}
          <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#E4EAD9]/60 dark:bg-[#1A231E] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
              <Download className="w-4 h-4 shrink-0" />
              <Trash2 className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? '4. डेटा निर्यात और खाता हटाना' : '4. Export your data or delete your account'}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-[#2B4334] dark:text-[#B9C5BD] leading-relaxed">
              {isHi
                ? 'आप सेटिंग्स → खाता और गोपनीयता में जाकर कभी भी अपना पूरा डेटा JSON फ़ाइल के रूप में डाउनलोड कर सकते हैं या अपने खाते, पौधों के रिकॉर्ड और निजी फ़ोटो को स्थायी रूप से हटा सकते हैं।'
                : 'At any time in Settings → Account & Privacy, you can download a JSON copy of your account data (Export my data) or permanently erase your account, database records, private photos, and local browser caches (Delete my account).'}
            </p>
          </section>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto rounded-xl bg-[#123524] px-6 py-3 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px]"
          >
            {isHi ? 'समझ गया, वापस जाएँ' : 'Got it, return to app'}
          </button>
        </div>
      </div>
    </div>
  );
};
