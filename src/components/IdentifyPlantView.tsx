import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarCheck2,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  Flag,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Sun,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { PLANTS_CATALOG_SEED } from '../data/plantsCatalogSeed';
import {
  ApiClientError,
  apiFetchJson,
  FRIENDLY_AI_BUSY_TEXT,
  sanitizeClientErrorMessage,
} from '../lib/apiClient';
import { HOME_LOCATION_PRESETS, evaluateLocationLightFit, inferLightNeedFromText } from '../lib/homeLocations';
import {
  computeNextDueDateOnDone,
  getLocalTodayYYYYMMDD,
  getSupabaseAuthHeaders,
} from '../lib/supabase';
import {
  captureVideoFrame,
  clearCapturedPhotosFromSession,
  compressImageFile,
  DEFAULT_JPEG_QUALITY,
  loadCapturedPhotosFromSession,
  MAX_OUTPUT_DIMENSION,
  MAX_SCAN_PHOTOS,
  saveCapturedPhotosToSession,
  type PersistedScanPhoto,
} from '../lib/imageUtils';
import { ExplainSimplyButton } from './ExplainSimplyButton';
import { AiCareGuideCard } from './AiCareGuideCard';
import { PlantImage } from './PlantImage';
import { SelectableListMenu } from './SelectableListMenu';
import { isUserOwnedPhotoRef } from '../lib/plantPhotoStorage';
import { ScientificDetailsToggle } from './ScientificDetailsToggle';
import { getDisplayCommonName } from '../lib/botanicalPlainLanguage';
import { play } from '../lib/sound';
import { formatTime12h } from '../lib/timeFormat';
import { fetchAiPlantCareGuideApi, fetchScanDiagnosticsApi } from '../services/plantApiService';
import type {
  CareTask,
  Plant,
  PlantCareGuide,
  PlantCatalogItem,
  PlantDiagnosisResult,
  PlantIdentificationCandidate,
  PlantIdentificationResult,
  PlantScanOrgan,
  PlantScanRecord,
  ResearchSource,
  ScanDiagnosticEntry,
  SupportedLanguage,
  UserSchedule,
} from '../types';

type CameraMode = 'identify' | 'diagnose';
type CapturedScanPhoto = PersistedScanPhoto;

export function detectInAppBrowser(userAgent?: string): string | null {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  if (!ua) return null;
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook';
  if (/WhatsApp/i.test(ua)) return 'WhatsApp';
  if (/Line\//i.test(ua)) return 'LINE';
  if (/MicroMessenger/i.test(ua)) return 'WeChat';
  if (/Snapchat/i.test(ua)) return 'Snapchat';
  if (/TikTok|BytedanceWebview/i.test(ua)) return 'TikTok';
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn';
  if (/Twitter/i.test(ua)) return 'X / Twitter';
  if (/;\s*wv\)/i.test(ua)) return 'an in-app browser';
  return null;
}

const ORGAN_OPTIONS: Array<{ value: PlantScanOrgan; labelEn: string; labelHi: string }> = [
  { value: 'auto', labelEn: 'Auto / Whole plant', labelHi: 'ऑटो / पूरा पौधा' },
  { value: 'leaf', labelEn: 'Leaf', labelHi: 'पत्ती' },
  { value: 'flower', labelEn: 'Flower', labelHi: 'फूल' },
  { value: 'fruit', labelEn: 'Fruit', labelHi: 'फल' },
  { value: 'bark', labelEn: 'Stem / Bark', labelHi: 'तना / छाल' },
];

const PHOTO_TIPS_EN = [
  'Add up to 2 photos: whole plant plus a sharp close-up of leaves or flowers.',
  'Shoot in bright, natural daylight with a clear background.',
  'Photograph the real plant — avoid taking photos of screens or printed images.',
];

const PHOTO_TIPS_HI = [
  'अधिकतम 2 फ़ोटो लें: पूरा पौधा और पत्तियों या फूल का स्पष्ट क्लोज़-अप।',
  'प्राकृतिक दिन की रोशनी में स्पष्ट पृष्ठभूमि के साथ फ़ोटो लें।',
  'सीधे असली पौधे की फ़ोटो लें — मोबाइल या कंप्यूटर स्क्रीन की फ़ोटो न लें।',
];

const PlantNetCreditBadge: React.FC<{ language: SupportedLanguage }> = ({ language }) => (
  <a
    href="https://plantnet.org"
    target="_blank"
    rel="noreferrer noopener"
    data-testid="plantnet-attribution"
    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#1C2A22] px-2.5 py-1 text-[11px] font-semibold text-[#1F4E3D] dark:text-[#C5DFCA] hover:underline"
  >
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10" fill="#1F4E3D" />
      <path
        d="M7.5 14.5C7.5 10.2 10.6 7.5 16.5 7.5C16.5 13.4 13.8 16.5 9.5 16.5C8.7 16.5 8 16.3 7.5 16V14.5Z"
        fill="#A9D6B5"
      />
      <path d="M8 16.5L13.5 11" stroke="#123524" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
    <span>{language === 'hi' ? 'Pl@ntNet द्वारा संचालित' : 'Powered by Pl@ntNet'}</span>
  </a>
);
type LightProximity = 'right_by_window' | 'near_window' | 'across_room' | 'outdoors';

interface IdentifyPlantViewProps {
  language: SupportedLanguage;
  plants: Plant[];
  schedule: UserSchedule | null;
  plantScans: PlantScanRecord[];
  onAddIdentifiedPlant: (params: {
    plantName?: string;
    recommendedTask?: string;
    nextDueDate?: string;
    commonName: string;
    localizedCommonName?: string;
    scientificName: string;
    family?: string;
    photoDataUrl?: string;
    photoBase64?: string;
    photoMimeType?: string;
    confirmedLocation: string;
    indoorOutdoor: 'indoor' | 'outdoor' | 'both';
    growthStage: 'seedling' | 'young' | 'mature' | 'flowering' | 'dormant';
    wateringIntervalDays: number;
    wateringAmount?: string;
    soilMoisturePreference?: string;
    sunlight: string;
    fertilizingIntervalDays: number;
    fertilizerType?: string;
    pruningIntervalDays: number;
    pestInspectionDays: number;
    humidity?: string;
    temperatureRange?: string;
    soilType?: string;
    toxicityWarnings?: string[];
    researchSources?: ResearchSource[];
    careGuide?: PlantCareGuide;
    identificationScan: PlantIdentificationResult;
  }) => Promise<{
    plantId: string;
    scanId: string;
    signedUrl?: string;
    scheduledTasks: Array<Omit<CareTask, 'id' | 'createdAt' | 'updatedAt'>>;
  }>;
  onSaveScanRecord: (params: {
    mode: 'identify' | 'diagnose';
    plantId?: string;
    identified: boolean;
    commonName: string;
    scientificName: string;
    likelyIssue?: string;
    category?: string;
    severity?: 'low' | 'moderate' | 'high';
    confidence: number;
    backgroundEnvironment?: string;
    suggestedLocation?: string;
    treatmentApplied?: boolean;
    explanation: string;
    photo?: { mimeType: string; base64: string };
  }) => Promise<{ scanId: string; storageKey?: string; signedUrl?: string }>;
  onApplyTreatmentPlan: (params: {
    scanId?: string;
    diagnosis: PlantDiagnosisResult;
    targetPlantId?: string;
    photoDataUrl?: string;
  }) => Promise<{ addedTasksCount: number; updatedIntervalDays?: number; targetPlantName: string }>;
  onReportWrongScan: (scanId: string, reason: string, correctName?: string) => Promise<void>;
  onSearchCatalog: (
    query: string,
    languageOverride?: SupportedLanguage,
    options?: { preferLiveSearch?: boolean },
  ) => Promise<{ item: PlantCatalogItem; cached: boolean; provider?: string }>;
  onAutoFillCareGuide?: (params: {
    commonName: string;
    scientificName?: string;
    category?: string;
    environmentNote?: string;
    language?: SupportedLanguage;
    forceRefresh?: boolean;
  }) => Promise<PlantCareGuide>;
  onDoneNavigate: (plantId?: string) => void;
  onOpenPlanner: () => void;
}

const LOCALE_INTL: Record<SupportedLanguage, string> = {
  en: 'en-US',
  hi: 'hi-IN',
};

function formatWeekdayName(dateStr: string, lang: SupportedLanguage): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  try {
    return new Intl.DateTimeFormat(LOCALE_INTL[lang] || 'en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(dt);
  } catch {
    return dateStr;
  }
}

function buildLocalizedConfirmationSummary(params: {
  language: SupportedLanguage;
  commonName: string;
  scientificName: string;
  sunlight: string;
  confirmedLocation: string;
  scheduledDate: string;
  recommendedTime: string;
  wateringIntervalDays: number;
}): string {
  const dayLabel = formatWeekdayName(params.scheduledDate, params.language);
  const timeLabel = formatTime12h(params.recommendedTime, params.language);
  const speciesLabel = getDisplayCommonName(
    params.commonName,
    params.scientificName,
    params.language,
  );

  switch (params.language) {
    case 'hi':
      return `यह ${speciesLabel} है। इसे ${params.sunlight} वाले स्थान (${params.confirmedLocation}) के पास रखें। हमने आपके खाली समय के अनुसार हर ${dayLabel} ${timeLabel} बजे (हर ${params.wateringIntervalDays} दिन में) पानी देने का समय तय किया है।`;
    default:
      return `This is a ${speciesLabel}. Place it near a ${params.sunlight.toLowerCase()} spot (${params.confirmedLocation}). We scheduled watering on ${dayLabel} at ${timeLabel} (every ${params.wateringIntervalDays} days), which fits your free time.`;
  }
}

function formatProximityLabel(proximity: LightProximity): string {
  switch (proximity) {
    case 'right_by_window':
      return 'Right by sunny window';
    case 'near_window':
      return '1–2m near bright window';
    case 'across_room':
      return 'Across room / soft shade';
    case 'outdoors':
      return 'Outdoors / open sky';
  }
}

export const IdentifyPlantView: React.FC<IdentifyPlantViewProps> = ({
  language,
  plants,
  plantScans,
  onAddIdentifiedPlant,
  onSaveScanRecord,
  onApplyTreatmentPlan,
  onReportWrongScan,
  onSearchCatalog,
  onAutoFillCareGuide,
  onDoneNavigate,
  onOpenPlanner,
}) => {
  const { t } = useTranslation();
  const shouldReduceMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<CameraMode>('identify');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const inAppBrowserName = useMemo(() => detectInAppBrowser(), []);

  const [capturedImages, setCapturedImages] = useState<CapturedScanPhoto[]>(() =>
    loadCapturedPhotosFromSession(),
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStage, setAnalyzeStage] = useState<0 | 1 | 2 | 3>(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [retryingNotice, setRetryingNotice] = useState(false);
  const [serverWakingNotice, setServerWakingNotice] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Independent non-blocking background research state (never blocks placement step)
  const [bgResearchStatus, setBgResearchStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [bgResearchError, setBgResearchError] = useState<string | null>(null);
  const [bgResearchQuery, setBgResearchQuery] = useState('');
  const bgResearchRunIdRef = useRef(0);

  // Plant List Picker fallback search state (shown when AI identify is busy/unavailable or "Not my plant?")
  const [pickerSearch, setPickerSearch] = useState('');

  // Identify state
  const [identifyResult, setIdentifyResult] = useState<PlantIdentificationResult | null>(null);
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState<number | null>(null);
  const [candidateConfirmed, setCandidateConfirmed] = useState(false);
  const [showMoreCandidates, setShowMoreCandidates] = useState(false);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const [editablePlantName, setEditablePlantName] = useState('');
  const [locationChoice, setLocationChoice] = useState('Living Room Window');
  const [customLocation, setCustomLocation] = useState('');
  const [lightProximity, setLightProximity] = useState<LightProximity>('near_window');
  const [wateringDays, setWateringDays] = useState(7);
  const [sunlight, setSunlight] = useState('Medium indirect light');
  const [fertilizingDays, setFertilizingDays] = useState(30);
  const [indoorOutdoor, setIndoorOutdoor] = useState<'indoor' | 'outdoor' | 'both'>('indoor');
  const [savingPlant, setSavingPlant] = useState(false);
  const [pickingCandidate, setPickingCandidate] = useState<string | null>(null);

  // Scan diagnostics debug panel state (last 10 scans, zero image data)
  const [debugOpen, setDebugOpen] = useState(false);
  const [scanDiagnostics, setScanDiagnostics] = useState<ScanDiagnosticEntry[]>([]);
  const [debugLoading, setDebugLoading] = useState(false);

  // Confirmed plant + schedule summary
  const [confirmedSummary, setConfirmedSummary] = useState<{
    plantId: string;
    scanId: string;
    summarySentence: string;
    scheduledDate: string;
    recommendedTime: string;
    confirmedLocation: string;
  } | null>(null);

  // Diagnose state
  const [targetPlantId, setTargetPlantId] = useState<string>(plants[0]?.id || '');
  const [diagnosisResult, setDiagnosisResult] = useState<PlantDiagnosisResult | null>(null);
  const [diagnosisScanId, setDiagnosisScanId] = useState<string | null>(null);
  const [applyingTreatment, setApplyingTreatment] = useState(false);
  const [treatmentAppliedSummary, setTreatmentAppliedSummary] = useState<{
    addedTasksCount: number;
    updatedIntervalDays?: number;
    targetPlantName: string;
  } | null>(null);

  // Report Wrong Result state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportCorrectName, setReportCorrectName] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);

  // Optional secondary manual search / presets
  const [showManualLookup, setShowManualLookup] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [researchingManual, setResearchingManual] = useState(false);

  // Automatic AI Care Guide state (zero manual typing)
  const [careGuide, setCareGuide] = useState<PlantCareGuide | null>(null);
  const [careGuideBusy, setCareGuideBusy] = useState(false);
  const [careGuideError, setCareGuideError] = useState<string | null>(null);
  const careGuideRunRef = useRef(0);

  useEffect(() => {
    if (!targetPlantId && plants.length > 0) {
      setTargetPlantId(plants[0].id);
    }
  }, [plants, targetPlantId]);

  const stopCamera = () => {
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    saveCapturedPhotosToSession(capturedImages);
  }, [capturedImages]);

  useEffect(() => {
    let active = true;
    const slowTimer = window.setTimeout(() => {
      if (active) setServerWakingNotice(true);
    }, 2_500);
    fetch('/api/health', { cache: 'no-store' })
      .then(() => {
        if (active) setServerWakingNotice(false);
      })
      .catch(() => {
        // Keep quiet on offline; scan handler displays offline notice
      })
      .finally(() => {
        window.clearTimeout(slowTimer);
      });
    return () => {
      active = false;
      window.clearTimeout(slowTimer);
    };
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, []);

  useEffect(() => {
    if (!cameraActive || !streamRef.current || !videoRef.current) return;
    const video = videoRef.current;
    if (video.srcObject !== streamRef.current) {
      video.srcObject = streamRef.current;
    }
    const ensurePlay = () => {
      void video.play().catch(() => undefined);
    };
    ensurePlay();
    video.addEventListener('loadedmetadata', ensurePlay);
    return () => {
      video.removeEventListener('loadedmetadata', ensurePlay);
    };
  }, [cameraActive, facingMode]);

  const refreshScanDiagnostics = async () => {
    setDebugLoading(true);
    try {
      const items = await fetchScanDiagnosticsApi();
      setScanDiagnostics(items);
    } catch {
      // Keep last known diagnostics
    } finally {
      setDebugLoading(false);
    }
  };

  useEffect(() => {
    if (debugOpen) {
      void refreshScanDiagnostics();
    }
  }, [debugOpen]);

  const clearResults = () => {
    bgResearchRunIdRef.current += 1;
    careGuideRunRef.current += 1;
    setIdentifyResult(null);
    setSelectedCandidateIdx(null);
    setCandidateConfirmed(false);
    setShowMoreCandidates(false);
    setDiagnosisResult(null);
    setActiveScanId(null);
    setDiagnosisScanId(null);
    setConfirmedSummary(null);
    setTreatmentAppliedSummary(null);
    setReportOpen(false);
    setReportSubmitted(false);
    setReportReason('');
    setReportCorrectName('');
    setEditablePlantName('');
    setBgResearchStatus('idle');
    setBgResearchError(null);
    setBgResearchQuery('');
    setCareGuide(null);
    setCareGuideBusy(false);
    setCareGuideError(null);
    setRetryingNotice(false);
    setApiError(null);
  };

  const formatCameraErrorMessage = (err: unknown): string => {
    const errName = err instanceof Error ? err.name : '';
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      return t('identify.cameraDenied');
    }
    if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      return language === 'hi'
        ? 'इस डिवाइस पर कोई कैमरा नहीं मिला। कृपया नीचे से पौधे की फ़ोटो अपलोड करें।'
        : 'No camera was detected on this device. You can upload a plant photo instead.';
    }
    if (errName === 'NotReadableError' || errName === 'TrackStartError') {
      return language === 'hi'
        ? 'कैमरा किसी अन्य ऐप में उपयोग हो रहा है। उसे बंद करें या फ़ोटो अपलोड करें।'
        : 'Your camera is currently busy in another app. Close it and retry, or upload a photo.';
    }
    if (errName === 'OverconstrainedError') {
      return language === 'hi'
        ? 'कैमरा लेंस शुरू नहीं हो सका। कैमरा बदलकर देखें या फ़ोटो अपलोड करें।'
        : 'Could not open the selected camera lens. Try flipping the camera or uploading a photo.';
    }
    const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
    return `${t('identify.cameraDenied')}${reason}`;
  };

  const handleOpenCamera = async (overrideFacing?: 'environment' | 'user') => {
    setCameraError(null);
    setApiError(null);
    stopCamera();
    const targetFacing = overrideFacing || facingMode;
    try {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        setCameraError(
          language === 'hi'
            ? 'कैमरे के लिए सुरक्षित HTTPS कनेक्शन आवश्यक है। आप नीचे से फ़ोटो अपलोड कर सकते हैं।'
            : 'Camera access requires a secure HTTPS connection. You can still upload a plant photo below.',
        );
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          language === 'hi'
            ? 'इस ब्राउज़र में लाइव कैमरा उपलब्ध नहीं है। कृपया नीचे से फ़ोटो अपलोड करें।'
            : 'Live camera is unavailable in this browser. Please upload a plant photo instead.',
        );
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (constraintErr) {
        if (
          constraintErr instanceof Error &&
          (constraintErr.name === 'OverconstrainedError' || constraintErr.name === 'NotFoundError')
        ) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        } else {
          throw constraintErr;
        }
      }
      streamRef.current = stream;
      setCameraActive(true);
    } catch (err) {
      const errName = err instanceof Error ? err.name : 'CameraError';
      const errMsg = err instanceof Error ? err.message : 'Unable to start camera';
      console.error('[IdentifyPlantView] Camera open failed:', errName, errMsg);
      setCameraError(formatCameraErrorMessage(err));
    }
  };

  const handleToggleFacing = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraActive) {
      void handleOpenCamera(next);
    }
  };

  const handleCapture = () => {
    if (!videoRef.current) {
      setCameraError(
        language === 'hi'
          ? 'कैमरा प्रीव्यू अभी तैयार नहीं है। एक सेकंड प्रतीक्षा करें और पुनः प्रयास करें।'
          : 'Camera preview is not ready yet. Wait a second and try again.',
      );
      return;
    }
    try {
      const frame = captureVideoFrame(videoRef.current, MAX_OUTPUT_DIMENSION, DEFAULT_JPEG_QUALITY);
      if (!frame.base64 || frame.base64.length < 16 || !frame.mimeType) {
        throw new Error('Captured camera frame was empty.');
      }
      play('scanShutter');
      const photoId = `cam-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setCapturedImages((prev) =>
        [...prev, { ...frame, id: photoId, organ: 'auto' as PlantScanOrgan }].slice(-MAX_SCAN_PHOTOS),
      );
      clearResults();
      stopCamera();
    } catch (err) {
      play('error');
      const msg = err instanceof Error ? err.message : 'Unable to capture camera frame.';
      console.error('[IdentifyPlantView] Camera capture failed:', msg);
      setCameraError(msg);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, MAX_SCAN_PHOTOS);
    if (files.length === 0) return;
    setCameraError(null);
    setApiError(null);
    try {
      const compressedList: CapturedScanPhoto[] = [];
      for (const file of files) {
        const compressed = await compressImageFile(file, MAX_OUTPUT_DIMENSION, DEFAULT_JPEG_QUALITY);
        const photoId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        compressedList.push({ ...compressed, id: photoId, organ: 'auto' });
      }
      play('scanShutter');
      setCapturedImages((prev) => [...prev, ...compressedList].slice(-MAX_SCAN_PHOTOS));
      clearResults();
      stopCamera();
    } catch (err) {
      play('error');
      const msg = err instanceof Error ? err.message : 'Failed to prepare selected image.';
      console.error('[IdentifyPlantView] File upload compression failed:', msg);
      setApiError(msg);
    } finally {
      e.target.value = '';
    }
  };

  const populateProposalFromResult = (res: PlantIdentificationResult) => {
    setEditablePlantName(
      res.commonName && res.commonName !== 'Unknown plant'
        ? res.localizedCommonName || res.commonName
        : res.plant_name || '',
    );
    setWateringDays(res.watering_frequency_days || res.careRequirements.wateringIntervalDays || 7);
    setSunlight(res.careRequirements.sunlight || 'Medium indirect light');
    setFertilizingDays(res.careRequirements.fertilizingIntervalDays || 30);
    setIndoorOutdoor(res.indoorOutdoorSuitability || 'indoor');

    const hintRoom = res.backgroundHints?.suggestedRoom || res.suggestedLocation || '';
    const matchedPreset = HOME_LOCATION_PRESETS.find(
      (p) =>
        p.name.toLowerCase() === hintRoom.toLowerCase() ||
        hintRoom.toLowerCase().includes(p.name.toLowerCase()),
    );
    setLocationChoice(matchedPreset?.name || 'Living Room Window');
    if (res.backgroundHints?.windowProximity) {
      setLightProximity(res.backgroundHints.windowProximity);
    } else if (matchedPreset?.typicalLight === 'bright_direct') {
      setLightProximity('outdoors');
    } else if (matchedPreset?.typicalLight === 'low') {
      setLightProximity('across_room');
    } else {
      setLightProximity('near_window');
    }
  };

  const runBackgroundCareResearch = (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || clean === 'Unknown plant') return;
    const runId = ++bgResearchRunIdRef.current;
    setBgResearchQuery(clean);
    setBgResearchStatus('loading');
    setBgResearchError(null);

    void onSearchCatalog(clean, language, { preferLiveSearch: true })
      .then((enriched) => {
        if (bgResearchRunIdRef.current !== runId) return;
        const item = enriched.item;
        setIdentifyResult((prev) => {
          if (!prev) return prev;
          const mergedSources = [
            ...(item.researchSources || []),
            ...(prev.researchSources || []),
          ]
            .filter(
              (src, idx, arr) =>
                Boolean(src?.url) &&
                /^https?:\/\//i.test(src.url) &&
                arr.findIndex((x) => x.url === src.url) === idx,
            )
            .slice(0, 5);
          const itemGrounded = item.dataSourceTier === 'grounded_research';
          const prevGrounded = prev.dataSourceTier === 'grounded_research';
          return {
            ...prev,
            searchEnriched:
              item.dataSourceTier === 'grounded_research' ||
              item.dataSourceTier === 'supabase_cache' ||
              prev.searchEnriched,
            searchProvider: itemGrounded || !prevGrounded ? enriched.provider || item.searchProvider : prev.searchProvider,
            dataSourceTier: itemGrounded
              ? 'grounded_research'
              : prevGrounded
              ? 'grounded_research'
              : item.dataSourceTier || prev.dataSourceTier,
            sourceBadge: itemGrounded
              ? item.sourceBadge || prev.sourceBadge
              : prevGrounded
              ? prev.sourceBadge
              : item.sourceBadge || prev.sourceBadge,
            researchSources: mergedSources,
            upstreamError: item.upstreamError || prev.upstreamError,
            watering_frequency_days: item.waterFrequencyDays || prev.watering_frequency_days,
            careRequirements: {
              ...prev.careRequirements,
              watering: item.wateringGuidance || prev.careRequirements.watering,
              wateringIntervalDays: item.waterFrequencyDays || prev.careRequirements.wateringIntervalDays,
              sunlight: item.lightDescription || prev.careRequirements.sunlight,
              soil: item.soilType || prev.careRequirements.soil,
              humidity: item.humidity || prev.careRequirements.humidity,
              temperature: item.temperatureRange || prev.careRequirements.temperature,
              fertilizer: item.fertilizerType || prev.careRequirements.fertilizer,
              fertilizingIntervalDays:
                item.fertilizingIntervalDays || prev.careRequirements.fertilizingIntervalDays,
              pruningIntervalDays: item.pruningIntervalDays || prev.careRequirements.pruningIntervalDays,
              pestInspectionDays: item.pestInspectionDays || prev.careRequirements.pestInspectionDays,
            },
            warnings:
              !item.petSafe && item.toxicityToPets && !prev.warnings.includes(item.toxicityToPets)
                ? [item.toxicityToPets, ...prev.warnings].slice(0, 6)
                : prev.warnings,
          };
        });
        if (item.waterFrequencyDays) setWateringDays(item.waterFrequencyDays);
        if (item.lightDescription) setSunlight(item.lightDescription);
        if (item.fertilizingIntervalDays) setFertilizingDays(item.fertilizingIntervalDays);
        setBgResearchStatus('ready');
      })
      .catch((err) => {
        if (bgResearchRunIdRef.current !== runId) return;
        setBgResearchStatus('error');
        setBgResearchError(
          sanitizeClientErrorMessage(
            err instanceof Error ? err.message : FRIENDLY_AI_BUSY_TEXT,
            FRIENDLY_AI_BUSY_TEXT,
          ),
        );
      });
  };

  const loadCareGuideForIdentity = async (
    commonName: string,
    scientificName?: string,
    environmentNote?: string,
    forceRefresh = false,
  ) => {
    const clean = commonName.trim();
    if (!clean || clean === 'Unknown plant') return;
    const runId = ++careGuideRunRef.current;
    setCareGuideBusy(true);
    setCareGuideError(null);
    try {
      const guide = onAutoFillCareGuide
        ? await onAutoFillCareGuide({
            commonName: clean,
            scientificName,
            environmentNote,
            language,
            forceRefresh,
          })
        : await fetchAiPlantCareGuideApi({
            commonName: clean,
            scientificName,
            environmentNote,
            language,
            forceRefresh,
          });
      if (careGuideRunRef.current !== runId) return;
      setCareGuide(guide);
      if (guide.watering?.frequencyDays) {
        setWateringDays(guide.watering.frequencyDays);
      }
      if (guide.sunlight?.summary) {
        setSunlight(guide.sunlight.summary);
      }
      if (guide.fertilization?.frequencyDays) {
        setFertilizingDays(guide.fertilization.frequencyDays);
      }
      if (guide.indoorOutdoor) {
        setIndoorOutdoor(guide.indoorOutdoor);
      }
      setIdentifyResult((prev) => {
        if (!prev) return prev;
        const mergedSources = [...(prev.researchSources || []), ...(guide.sources || [])]
          .filter(
            (src, idx, arr) =>
              Boolean(src?.url) &&
              /^https?:\/\//i.test(src.url) &&
              arr.findIndex((x) => x.url === src.url) === idx,
          )
          .slice(0, 5);
        const upgradeTier =
          guide.dataSourceTier === 'grounded_research' && prev.dataSourceTier !== 'grounded_research';
        return {
          ...prev,
          dataSourceTier: upgradeTier ? 'grounded_research' : prev.dataSourceTier,
          sourceBadge: upgradeTier ? guide.sourceBadge || prev.sourceBadge : prev.sourceBadge,
          researchSources: mergedSources,
          watering_frequency_days: guide.watering.frequencyDays || prev.watering_frequency_days,
          careRequirements: {
            ...prev.careRequirements,
            watering: guide.watering.amount || prev.careRequirements.watering,
            wateringIntervalDays:
              guide.watering.frequencyDays || prev.careRequirements.wateringIntervalDays,
            sunlight: guide.sunlight.summary || prev.careRequirements.sunlight,
            soil: guide.soilMix || prev.careRequirements.soil,
            humidity: guide.humidity || prev.careRequirements.humidity,
            temperature: guide.temperatureRange || prev.careRequirements.temperature,
            fertilizer: guide.fertilization.fertilizerType || prev.careRequirements.fertilizer,
            fertilizingIntervalDays:
              guide.fertilization.frequencyDays || prev.careRequirements.fertilizingIntervalDays,
            pruningIntervalDays:
              guide.pruning.intervalDays || prev.careRequirements.pruningIntervalDays,
            pestInspectionDays:
              guide.pestInspectionDays || prev.careRequirements.pestInspectionDays,
          },
          warnings:
            guide.toxicityWarnings && guide.toxicityWarnings.length > 0
              ? Array.from(new Set([...guide.toxicityWarnings, ...prev.warnings])).slice(0, 6)
              : prev.warnings,
        };
      });
    } catch (err) {
      if (careGuideRunRef.current !== runId) return;
      setCareGuideError(
        sanitizeClientErrorMessage(
          err instanceof Error ? err.message : FRIENDLY_AI_BUSY_TEXT,
          FRIENDLY_AI_BUSY_TEXT,
        ),
      );
    } finally {
      if (careGuideRunRef.current === runId) {
        setCareGuideBusy(false);
      }
    }
  };

  const handleSelectFromPlantPicker = (item: PlantCatalogItem) => {
    const friendlyName = getDisplayCommonName(item.commonName, item.scientificName, language);
    const synthesized: PlantIdentificationResult = {
      isPlantDetected: true,
      identified: true,
      plant_name: friendlyName,
      health_status: 'Selected from verified plant list',
      recommended_task: 'Water thoroughly',
      watering_frequency_days: item.waterFrequencyDays,
      care_tips: item.careSummary,
      commonName: friendlyName,
      localizedCommonName: friendlyName,
      scientificName: item.scientificName,
      family: item.family || '',
      likelySpecies: item.scientificName,
      confidence: 1,
      alternatives: [],
      candidates: [],
      characteristics: [item.careSummary],
      indoorOutdoorSuitability: item.indoorOutdoor,
      careRequirements: {
        watering: item.wateringGuidance || `Water every ${item.waterFrequencyDays} days.`,
        wateringIntervalDays: item.waterFrequencyDays,
        sunlight: item.lightDescription,
        soil: item.soilType || 'Well-draining potting mix',
        soilMoisturePreference: item.wateringGuidance || 'Moderately moist',
        humidity: item.humidity,
        temperature: item.temperatureRange,
        fertilizer: item.fertilizerType || 'Balanced liquid houseplant fertilizer',
        fertilizingIntervalDays: item.fertilizingIntervalDays,
        pruningIntervalDays: item.pruningIntervalDays,
        pestInspectionDays: item.pestInspectionDays || 14,
      },
      suggestedLocation: item.indoorOutdoor === 'outdoor' ? 'Balcony' : 'Living Room Window',
      locationReason: item.careSummary,
      warnings: item.petSafe ? [] : [item.toxicityToPets],
      explanation: item.careSummary,
      searchEnriched: true,
      searchProvider: 'plant-list-picker',
      dataSourceTier: 'supabase_cache',
      sourceBadge: language === 'hi' ? 'पौधों की सूची से चुना गया' : 'Selected from Plant List',
      researchSources: item.researchSources || [],
    };
    setApiError(null);
    setIdentifyResult(synthesized);
    setCandidateConfirmed(true);
    setShowMoreCandidates(false);
    populateProposalFromResult(synthesized);
    void loadCareGuideForIdentity(friendlyName, item.scientificName, item.indoorOutdoor);
  };

  const getUploadableScanImages = () =>
    capturedImages
      .filter(
        (img) =>
          Boolean(img.base64 && img.base64.trim().length >= 16) &&
          (img.mimeType === 'image/jpeg' ||
            img.mimeType === 'image/png' ||
            img.mimeType === 'image/webp'),
      )
      .slice(0, MAX_SCAN_PHOTOS);

  const formatScanRequestError = (err: unknown): string => {
    const isHi = language === 'hi';
    if (err instanceof ApiClientError) {
      const code = (err.code || '').toUpperCase();
      if (code === 'SERVICE_BUSY' || err.status === 503) {
        return isHi
          ? 'पौधा पहचान सेवा अभी व्यस्त है। कुछ सेकंड बाद पुनः प्रयास करें या नीचे नाम से पौधा खोजें।'
          : 'The plant identification service is busy right now. Try again in a moment, or search the plant list by name below.';
      }
      if (code === 'TIMEOUT' || err.status === 408 || err.status === 504) {
        return isHi
          ? 'स्कैन में उम्मीद से अधिक समय लगा और टाइमआउट हो गया। एक स्पष्ट फ़ोटो से दोबारा कोशिश करें या नाम से खोजें।'
          : 'The scan timed out before finishing. Try again with 1 clear photo, or search the plant list by name below.';
      }
      if (code === 'NETWORK_ERROR' || err.status === 0) {
        return isHi
          ? 'नेटवर्क कनेक्शन अस्थिर होने के कारण स्कैन पूरा नहीं हो सका। इंटरनेट जांचकर फिर प्रयास करें या नाम से खोजें।'
          : 'Network error while uploading your photo. Check your signal and try again, or search the plant list by name below.';
      }
      if (code === 'RATE_LIMITED' || code === 'SCAN_DAILY_QUOTA_EXCEEDED' || err.status === 429) {
        return isHi
          ? 'अभी स्कैन कोटा सीमा पूरी हो गई है। थोड़ी देर बाद प्रयास करें या नीचे नाम से पौधा खोजें।'
          : 'Scan quota limit reached for now. Please wait a moment and retry, or search the plant list by name below.';
      }
      if (code === 'GEMINI_KEY_MISSING_OR_INVALID' || code === 'MODEL_OR_REQUEST_INVALID') {
        return isHi
          ? 'सर्वर के AI मॉडल या API कुंजी में समस्या है। आप अभी भी नीचे नाम से पौधा खोज सकते हैं।'
          : 'There is an AI key or model issue on the server right now. You can still search the plant list by name below.';
      }
      if (
        code === 'INVALID_IMAGE_UPLOAD' ||
        code === 'PAYLOAD_TOO_LARGE' ||
        code === 'SAFETY_BLOCKED' ||
        err.status === 413
      ) {
        return isHi
          ? 'यह फ़ोटो प्रोसेस नहीं हो सकी (आकार या फ़ॉर्मेट समस्या)। कृपया स्पष्ट JPEG फ़ोटो लें या नाम से खोजें।'
          : 'There was an issue with this photo (size or format). Try taking 1 clear JPEG photo or search the plant list by name.';
      }
      return sanitizeClientErrorMessage(err.message, FRIENDLY_AI_BUSY_TEXT);
    }
    return sanitizeClientErrorMessage(
      err instanceof Error ? err.message : FRIENDLY_AI_BUSY_TEXT,
      FRIENDLY_AI_BUSY_TEXT,
    );
  };

  const handleIdentify = async () => {
    const uploadable = getUploadableScanImages();
    if (uploadable.length === 0) {
      setApiError(
        language === 'hi'
          ? 'स्कैन करने के लिए कृपया पहले एक स्पष्ट पौधे की फ़ोटो लें या अपलोड करें।'
          : 'Please capture or upload a valid plant photo before scanning.',
      );
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setApiError(
        language === 'hi'
          ? 'आप अभी ऑफ़लाइन हैं। लाइव पौधा पहचान के लिए इंटरनेट कनेक्शन की आवश्यकता है।'
          : 'You appear to be offline. Connect to the internet to identify plants, or pick one from the catalog below.',
      );
      return;
    }

    setAnalyzing(true);
    clearResults();
    setAnalyzeStage(1);
    setUploadProgress(18);
    setProgressMessage(
      language === 'hi'
        ? '1/3 · फ़ोटो अपलोड के लिए तैयार की जा रही हैं...'
        : '1/3 · Preparing compressed photos (<= 1024px)...',
    );

    const stage2Timer = window.setTimeout(() => {
      setAnalyzeStage(2);
      setUploadProgress(52);
      setProgressMessage(
        language === 'hi'
          ? '2/3 · पौधे की पहचान की जा रही है...'
          : '2/3 · Uploading & identifying species...',
      );
    }, 450);

    const stage3Timer = window.setTimeout(() => {
      setAnalyzeStage(3);
      setUploadProgress(80);
      setProgressMessage(
        language === 'hi'
          ? '3/3 · कैटलॉग मिलान और देखभाल विवरण तैयार किए जा रहे हैं...'
          : '3/3 · Matching plant catalog & care guide...',
      );
    }, 3200);

    try {
      const headers = await getSupabaseAuthHeaders();
      const res = await apiFetchJson<PlantIdentificationResult>('/api/ai/identify', {
        method: 'POST',
        headers,
        timeoutMs: 45_000,
        slowThresholdMs: 5_000,
        retryOnNetworkError: true,
        onNetworkRetry: () => {
          setRetryingNotice(true);
          setUploadProgress(40);
          setProgressMessage(
            language === 'hi'
              ? 'नेटवर्क में हल्की रुकावट आई — एक बार फिर अपलोड किया जा रहा है...'
              : 'Network hiccup — retrying upload once...',
          );
        },
        onSlowNotice: () => {
          setRetryingNotice(true);
          setServerWakingNotice(true);
          setUploadProgress((p) => Math.max(p, 88));
          setProgressMessage(
            language === 'hi'
              ? 'सर्वर शुरू हो रहा है या बैकअप मॉडल जांच रहा है — इसमें थोड़ा समय लग सकता है...'
              : 'Waking up the server or checking backup model — this can take a minute...',
          );
        },
        body: JSON.stringify({
          images: uploadable.map((img) => ({
            base64: img.base64,
            mimeType: img.mimeType,
            organ: img.organ || 'auto',
          })),
          organs: uploadable.map((img) => img.organ || 'auto'),
          language,
          skipCareEnrichment: true,
        }),
      });

      setUploadProgress(100);
      setServerWakingNotice(false);

      // NEVER auto-create silently: always show candidate cards & explicit Confirm button.
      // Preselect top candidate ONLY if server margin rule passed (score >= 0.75 & lead >= 0.2).
      setIdentifyResult(res);
      setCandidateConfirmed(false);
      setShowMoreCandidates(false);
      setSelectedCandidateIdx(
        typeof res.preselectedCandidateIndex === 'number' ? res.preselectedCandidateIndex : null,
      );
      populateProposalFromResult(res);

      if (res.diagnostic) {
        setScanDiagnostics((prev) => [res.diagnostic!, ...prev.filter((d) => d.id !== res.diagnostic!.id)].slice(0, 10));
      }

      if (res.isPlantDetected && (res.candidates?.length || 0) > 0 && !res.bothProvidersFailed) {
        play('scanSuccess');
      } else {
        play('toast');
      }

      // Save uncertain/non-plant scan non-blockingly so user can report wrong result cleanly
      if (!res.identified) {
        onSaveScanRecord({
          mode: 'identify',
          identified: false,
          commonName: res.commonName || 'Unconfirmed plant',
          scientificName: res.scientificName || 'Species undetermined',
          confidence: res.confidence,
          backgroundEnvironment: res.backgroundHints?.detectedEnvironment,
          suggestedLocation: res.suggestedLocation,
          explanation: res.explanation || 'Candidate review required.',
          photo: uploadable[0] ? { mimeType: uploadable[0].mimeType, base64: uploadable[0].base64 } : undefined,
        })
          .then((savedScan) => setActiveScanId(savedScan.scanId))
          .catch(() => undefined);
      }
    } catch (err) {
      play('error');
      const code = err instanceof ApiClientError ? err.code : 'IDENTIFY_ERROR';
      const friendlyMsg = formatScanRequestError(err);
      console.error('[IdentifyPlantView] Identify request failed:', code, friendlyMsg);
      setApiError(friendlyMsg);
      if (debugOpen) {
        void refreshScanDiagnostics();
      }
    } finally {
      window.clearTimeout(stage2Timer);
      window.clearTimeout(stage3Timer);
      setRetryingNotice(false);
      setAnalyzeStage(0);
      setUploadProgress(0);
      setProgressMessage('');
      setAnalyzing(false);
    }
  };

  const handlePickCandidate = async (candidate: PlantIdentificationCandidate) => {
    if (!identifyResult) return;
    setPickingCandidate(candidate.scientificName || candidate.commonName);
    setApiError(null);
    try {
      let enrichedItem: PlantCatalogItem | null = null;
      let researchSources: PlantIdentificationResult['researchSources'] = [];
      let provider = '';
      try {
        const res = await onSearchCatalog(candidate.scientificName || candidate.commonName, language, {
          preferLiveSearch: true,
        });
        enrichedItem = res.item;
        researchSources = res.item.researchSources || [];
        provider = res.provider || res.item.searchProvider || '';
      } catch {
        // Non-blocking fallback: continue smoothly with selected candidate details
      }

      const promoted: PlantIdentificationResult = {
        ...identifyResult,
        isPlantDetected: true,
        identified: true,
        commonName: enrichedItem?.commonName || candidate.commonName,
        localizedCommonName: candidate.localizedCommonName || enrichedItem?.commonName || candidate.commonName,
        scientificName: enrichedItem?.scientificName || candidate.scientificName,
        family: enrichedItem?.family || identifyResult.family,
        likelySpecies: enrichedItem?.scientificName || candidate.scientificName,
        confidence: Math.max(0.65, candidate.confidence),
        indoorOutdoorSuitability: enrichedItem?.indoorOutdoor || identifyResult.indoorOutdoorSuitability,
        careRequirements: enrichedItem
          ? {
              watering: enrichedItem.wateringGuidance || identifyResult.careRequirements.watering,
              wateringIntervalDays: enrichedItem.waterFrequencyDays,
              sunlight: enrichedItem.lightDescription,
              soil: enrichedItem.soilType || identifyResult.careRequirements.soil,
              soilMoisturePreference: enrichedItem.wateringGuidance || identifyResult.careRequirements.soilMoisturePreference,
              humidity: enrichedItem.humidity,
              temperature: enrichedItem.temperatureRange,
              fertilizer: enrichedItem.fertilizerType || identifyResult.careRequirements.fertilizer,
              fertilizingIntervalDays: enrichedItem.fertilizingIntervalDays,
              pruningIntervalDays: enrichedItem.pruningIntervalDays,
              pestInspectionDays: enrichedItem.pestInspectionDays || 14,
            }
          : identifyResult.careRequirements,
        warnings:
          enrichedItem && !enrichedItem.petSafe && enrichedItem.toxicityToPets
            ? [enrichedItem.toxicityToPets]
            : identifyResult.warnings,
        explanation: enrichedItem?.careSummary || candidate.reason || identifyResult.explanation,
        searchEnriched:
          enrichedItem?.dataSourceTier === 'grounded_research' ||
          enrichedItem?.dataSourceTier === 'supabase_cache',
        searchProvider: provider || undefined,
        dataSourceTier: enrichedItem?.dataSourceTier || identifyResult.dataSourceTier,
        sourceBadge: enrichedItem?.sourceBadge || identifyResult.sourceBadge,
        upstreamError: enrichedItem?.upstreamError,
        researchSources,
      };
      setIdentifyResult(promoted);
      setCandidateConfirmed(true);
      setShowMoreCandidates(false);
      populateProposalFromResult(promoted);
      void loadCareGuideForIdentity(
        promoted.commonName,
        promoted.scientificName,
        promoted.suggestedLocation,
      );
      if (promoted.scientificName && promoted.scientificName !== 'Species undetermined') {
        runBackgroundCareResearch(promoted.scientificName);
      }
    } finally {
      setPickingCandidate(null);
    }
  };

  const handleEditAndAddAnyway = () => {
    if (!identifyResult) return;
    const customName =
      editablePlantName.trim() ||
      (identifyResult.commonName && identifyResult.commonName !== 'Unknown plant'
        ? identifyResult.commonName
        : language === 'hi'
        ? 'मेरा पौधा'
        : 'My Plant');
    const promoted: PlantIdentificationResult = {
      ...identifyResult,
      isPlantDetected: true,
      identified: true,
      plant_name: customName,
      commonName: customName,
      localizedCommonName: customName,
      watering_frequency_days: wateringDays || 7,
      careRequirements: {
        ...identifyResult.careRequirements,
        wateringIntervalDays: wateringDays || 7,
        sunlight: sunlight || 'Medium indirect light',
      },
      sourceBadge: identifyResult.sourceBadge || 'Estimated, please review',
    };
    setIdentifyResult(promoted);
    setCandidateConfirmed(true);
    populateProposalFromResult(promoted);
    void loadCareGuideForIdentity(
      customName,
      promoted.scientificName,
      promoted.suggestedLocation,
    );
  };

  const handleConfirmAndSchedulePlant = async () => {
    if (!identifyResult) return;
    const baseRoom =
      locationChoice === 'Custom'
        ? customLocation.trim() || 'Home Spot'
        : locationChoice;
    const finalLocation = `${baseRoom} (${formatProximityLabel(lightProximity)})`.slice(0, 80);

    const combinedSourceLinks = [
      ...(identifyResult.researchSources || []),
      ...(careGuide?.sources || []),
    ].filter(
      (src, idx, arr) =>
        Boolean(src?.url) &&
        /^https?:\/\//i.test(src.url) &&
        arr.findIndex((x) => x.url === src.url) === idx,
    );

    const mappedSources: ResearchSource[] = combinedSourceLinks.map((src) => ({
      title: src.title,
      url: src.url,
      publisher: src.publisher,
      retrievedAt: new Date().toISOString(),
      extractedSummary: identifyResult.explanation || identifyResult.careRequirements.watering,
      confidence: 'high',
      category: 'horticulture_publication',
    }));

    const wateringDaysSafe = Math.max(
      1,
      Number(wateringDays) || identifyResult.watering_frequency_days || 7,
    );
    const today = getLocalTodayYYYYMMDD();
    const calculatedDueDate = computeNextDueDateOnDone(wateringDaysSafe, today);
    const editedCommon =
      editablePlantName.trim() ||
      getDisplayCommonName(identifyResult.commonName, identifyResult.scientificName, language);
    const resolvedPlantName =
      editedCommon ||
      getDisplayCommonName(
        identifyResult.plant_name || identifyResult.commonName,
        identifyResult.scientificName,
        language,
      );

    setSavingPlant(true);
    setApiError(null);
    try {
      const primaryPhoto = capturedImages[0];
      const created = await onAddIdentifiedPlant({
        plantName: resolvedPlantName,
        recommendedTask: identifyResult.recommended_task || 'Water thoroughly',
        nextDueDate: calculatedDueDate,
        commonName: editedCommon,
        localizedCommonName: editedCommon || identifyResult.localizedCommonName,
        scientificName: identifyResult.scientificName,
        family: identifyResult.family,
        photoDataUrl: primaryPhoto?.dataUrl || '',
        photoBase64: primaryPhoto?.base64 || '',
        photoMimeType: primaryPhoto?.mimeType || 'image/jpeg',
        confirmedLocation: finalLocation,
        indoorOutdoor,
        growthStage: 'mature',
        wateringIntervalDays: wateringDaysSafe,
        wateringAmount: identifyResult.careRequirements.watering,
        soilMoisturePreference: identifyResult.careRequirements.soilMoisturePreference,
        sunlight,
        fertilizingIntervalDays: Math.max(7, Number(fertilizingDays) || 30),
        fertilizerType: identifyResult.careRequirements.fertilizer,
        pruningIntervalDays: identifyResult.careRequirements.pruningIntervalDays || 60,
        pestInspectionDays: identifyResult.careRequirements.pestInspectionDays || 14,
        humidity: identifyResult.careRequirements.humidity,
        temperatureRange: identifyResult.careRequirements.temperature,
        soilType: identifyResult.careRequirements.soil,
        toxicityWarnings: identifyResult.warnings,
        researchSources: mappedSources,
        careGuide: careGuide || undefined,
        identificationScan: identifyResult,
      });

      const firstWatering =
        created.scheduledTasks.find((task) => task.taskType === 'watering') ||
        created.scheduledTasks[0];
      const scheduledDate = firstWatering?.scheduledDate || calculatedDueDate;
      const recommendedTime = firstWatering?.recommendedTime || '07:30';

      const summarySentence = buildLocalizedConfirmationSummary({
        language,
        commonName: editedCommon || identifyResult.localizedCommonName || identifyResult.commonName,
        scientificName: identifyResult.scientificName,
        sunlight,
        confirmedLocation: baseRoom,
        scheduledDate,
        recommendedTime,
        wateringIntervalDays: wateringDaysSafe,
      });

      setActiveScanId(created.scanId);
      clearCapturedPhotosFromSession();
      setConfirmedSummary({
        plantId: created.plantId,
        scanId: created.scanId,
        summarySentence,
        scheduledDate,
        recommendedTime,
        confirmedLocation: finalLocation,
      });
    } catch (err) {
      play('error');
      setApiError(err instanceof Error ? err.message : 'Unable to save plant and schedule care.');
    } finally {
      setSavingPlant(false);
    }
  };

  const handleDiagnose = async () => {
    const uploadable = getUploadableScanImages();
    if (uploadable.length === 0) {
      setApiError(
        language === 'hi'
          ? 'जांच करने के लिए कृपया पहले एक स्पष्ट पौधे की फ़ोटो लें या अपलोड करें।'
          : 'Please capture or upload a valid plant photo before diagnosing.',
      );
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setApiError(
        language === 'hi'
          ? 'आप अभी ऑफ़लाइन हैं। लाइव पौधा जांच के लिए इंटरनेट कनेक्शन की आवश्यकता है।'
          : 'You appear to be offline. Connect to the internet to run plant health diagnosis.',
      );
      return;
    }

    setAnalyzing(true);
    clearResults();
    setProgressMessage(
      language === 'hi'
        ? 'पत्तियों और मिट्टी के लक्षणों की जांच की जा रही है...'
        : 'Analyzing leaf, stem, and soil symptoms...',
    );
    try {
      const selectedPlant = plants.find((p) => p.id === targetPlantId);
      const headers = await getSupabaseAuthHeaders();
      const diag = await apiFetchJson<PlantDiagnosisResult>('/api/ai/diagnose', {
        method: 'POST',
        headers,
        timeoutMs: 45_000,
        slowThresholdMs: 4_500,
        retryOnNetworkError: true,
        onNetworkRetry: () => {
          setRetryingNotice(true);
          setProgressMessage(
            language === 'hi'
              ? 'नेटवर्क में हल्की रुकावट आई — एक बार फिर अपलोड किया जा रहा है...'
              : 'Network hiccup — retrying upload once...',
          );
        },
        onSlowNotice: () => {
          setRetryingNotice(true);
          setProgressMessage(
            language === 'hi'
              ? 'सर्वर तैयार हो रहा है। कृपया प्रतीक्षा करें...'
              : 'Waking up the server, this can take a minute...',
          );
        },
        body: JSON.stringify({
          images: uploadable.map((img) => ({ base64: img.base64, mimeType: img.mimeType })),
          language,
          plantContext: selectedPlant
            ? {
                commonName: selectedPlant.commonName,
                scientificName: selectedPlant.scientificName,
                location: selectedPlant.confirmedLocation,
              }
            : undefined,
        }),
      });
      setDiagnosisResult(diag);
      if (diag.isPlantDetected) {
        play('scanSuccess');
      } else {
        play('toast');
      }

      if (selectedPlant) {
        void loadCareGuideForIdentity(
          selectedPlant.localizedCommonName || selectedPlant.commonName,
          selectedPlant.scientificName,
          selectedPlant.confirmedLocation,
        );
      }

      // Persist immediately in private plantScans storage with compressed photo
      onSaveScanRecord({
        mode: 'diagnose',
        plantId: selectedPlant?.id,
        identified: diag.isPlantDetected,
        commonName: selectedPlant?.commonName || 'Leaf Health Scan',
        scientificName: selectedPlant?.scientificName || 'Visual diagnosis',
        likelyIssue: diag.likelyIssue,
        category: diag.category,
        severity: diag.severity,
        confidence: diag.confidence,
        treatmentApplied: false,
        explanation: diag.summaryExplanation,
        photo: uploadable[0] ? { mimeType: uploadable[0].mimeType, base64: uploadable[0].base64 } : undefined,
      })
        .then((saved) => {
          setDiagnosisScanId(saved.scanId);
          setActiveScanId(saved.scanId);
        })
        .catch(() => undefined);
    } catch (err) {
      play('error');
      const code = err instanceof ApiClientError ? err.code : 'DIAGNOSE_ERROR';
      const friendlyMsg = formatScanRequestError(err);
      console.error('[IdentifyPlantView] Diagnose request failed:', code, friendlyMsg);
      setApiError(friendlyMsg);
    } finally {
      setRetryingNotice(false);
      setProgressMessage('');
      setAnalyzing(false);
    }
  };

  const handleApplyTreatment = async () => {
    if (!diagnosisResult) return;
    setApplyingTreatment(true);
    setApiError(null);
    try {
      const res = await onApplyTreatmentPlan({
        scanId: diagnosisScanId || undefined,
        diagnosis: diagnosisResult,
        targetPlantId: targetPlantId || undefined,
        photoDataUrl: capturedImages[0]?.dataUrl,
      });
      play('taskDone');
      setTreatmentAppliedSummary(res);
    } catch (err) {
      play('error');
      setApiError(err instanceof Error ? err.message : 'Unable to apply treatment plan.');
    } finally {
      setApplyingTreatment(false);
    }
  };

  const handleSubmitWrongReport = async (e: React.FormEvent) => {
    e.preventDefault();
    let scanIdToUpdate = activeScanId || diagnosisScanId;
    if (!scanIdToUpdate && (identifyResult || diagnosisResult)) {
      const saved = await onSaveScanRecord({
        mode,
        identified: Boolean(identifyResult?.identified),
        commonName: identifyResult?.commonName || 'Reported scan',
        scientificName: identifyResult?.scientificName || 'Species undetermined',
        likelyIssue: diagnosisResult?.likelyIssue,
        confidence: identifyResult?.confidence ?? diagnosisResult?.confidence ?? 0.5,
        explanation: identifyResult?.explanation || diagnosisResult?.summaryExplanation || 'User flagged scan.',
      });
      scanIdToUpdate = saved.scanId;
      setActiveScanId(saved.scanId);
    }
    if (scanIdToUpdate) {
      await onReportWrongScan(
        scanIdToUpdate,
        reportReason || 'Inaccurate AI visual estimate',
        reportCorrectName,
      );
      setReportSubmitted(true);
      setReportOpen(false);
    }
  };

  const handleManualCatalogLookup = async () => {
    if (!manualQuery.trim()) return;
    setResearchingManual(true);
    clearResults();
    try {
      const found = await onSearchCatalog(manualQuery.trim());
      const item = found.item;
      const synthesized: PlantIdentificationResult = {
        isPlantDetected: true,
        identified: true,
        commonName: item.commonName,
        localizedCommonName: item.commonName,
        scientificName: item.scientificName,
        family: item.family || '',
        likelySpecies: item.scientificName,
        confidence: 1.0,
        alternatives: [],
        candidates: [],
        characteristics: [item.careSummary],
        indoorOutdoorSuitability: item.indoorOutdoor,
        careRequirements: {
          watering: item.wateringGuidance || 'Check top 2–3 cm before watering.',
          wateringIntervalDays: item.waterFrequencyDays,
          sunlight: item.lightDescription,
          soil: item.soilType || 'Well-draining potting mix',
          soilMoisturePreference: item.wateringGuidance || 'Moderately moist',
          humidity: item.humidity,
          temperature: item.temperatureRange,
          fertilizer: item.fertilizerType || 'Balanced liquid houseplant fertilizer',
          fertilizingIntervalDays: item.fertilizingIntervalDays,
          pruningIntervalDays: item.pruningIntervalDays,
          pestInspectionDays: item.pestInspectionDays || 14,
        },
        suggestedLocation: item.indoorOutdoor === 'outdoor' ? 'Balcony' : 'Living Room Window',
        locationReason: item.careSummary,
        warnings: item.petSafe ? [] : [item.toxicityToPets],
        explanation: item.careSummary,
        searchEnriched:
          item.dataSourceTier === 'grounded_research' || item.dataSourceTier === 'supabase_cache',
        searchProvider: found.provider || item.searchProvider,
        dataSourceTier: item.dataSourceTier,
        sourceBadge: item.sourceBadge,
        upstreamError: item.upstreamError,
        researchSources: item.researchSources,
      };
      setIdentifyResult(synthesized);
      setCandidateConfirmed(true);
      populateProposalFromResult(synthesized);
      void loadCareGuideForIdentity(
        item.commonName,
        item.scientificName,
        item.indoorOutdoor,
      );
    } catch (err) {
      setApiError(err instanceof Error ? err.message : t('common.errorNetwork'));
    } finally {
      setResearchingManual(false);
    }
  };


  const liveLightCheck = useMemo(() => {
    const roomName = locationChoice === 'Custom' ? customLocation || 'Custom spot' : locationChoice;
    const inferred = inferLightNeedFromText(sunlight);
    return evaluateLocationLightFit(roomName, inferred, identifyResult?.commonName);
  }, [locationChoice, customLocation, sunlight, identifyResult?.commonName]);

  const totalCompressedKb = useMemo(() => {
    const totalBytes = capturedImages.reduce((acc, img) => acc + (img.bytes || 0), 0);
    return totalBytes > 0 ? Math.max(1, Math.round(totalBytes / 1024)) : 0;
  }, [capturedImages]);

  const filteredPickerPlants = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return PLANTS_CATALOG_SEED.slice(0, 12);
    return PLANTS_CATALOG_SEED.filter(
      (p) =>
        p.commonName.toLowerCase().includes(q) ||
        p.scientificName.toLowerCase().includes(q) ||
        (p.hindiName || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q),
    ).slice(0, 12);
  }, [pickerSearch]);

  const showFallbackPlantPicker = Boolean(
    mode === 'identify' &&
      !confirmedSummary &&
      !candidateConfirmed &&
      (apiError ||
        showMoreCandidates ||
        Boolean(identifyResult?.bothProvidersFailed) ||
        Boolean(identifyResult?.showNameSearchFallback) ||
        (identifyResult && (!identifyResult.identified || (identifyResult.confidence ?? 0) < 0.75))),
  );

  const hasResultVisible = Boolean(identifyResult || diagnosisResult || confirmedSummary);

  return (
    <div className="space-y-3.5 sm:space-y-6 max-w-5xl mx-auto">
      {/* Studio Header & Mode Segmented Switcher */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {t('identify.title')}
          </h1>
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">{t('identify.subtitle')}</p>
        </div>

        <div
          role="tablist"
          aria-label={language === 'hi' ? 'स्कैन मोड' : 'Camera Studio Mode'}
          className="inline-grid grid-cols-2 gap-1.5 rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-1.5 shrink-0 w-full sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'identify'}
            onClick={() => {
              setMode('identify');
              clearResults();
            }}
            className={`inline-flex items-center justify-center gap-1.5 min-[375px]:gap-2 rounded-xl px-2.5 min-[375px]:px-4 py-2 text-xs font-semibold min-h-[48px] min-w-0 whitespace-nowrap transition-colors ${
              mode === 'identify'
                ? 'bg-[#123524] text-[#F7F3E8]'
                : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923] dark:hover:text-[#F3EFE6]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t('identify.modeIdentify')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'diagnose'}
            onClick={() => {
              setMode('diagnose');
              clearResults();
            }}
            className={`inline-flex items-center justify-center gap-1.5 min-[375px]:gap-2 rounded-xl px-2.5 min-[375px]:px-4 py-2 text-xs font-semibold min-h-[48px] min-w-0 whitespace-nowrap transition-colors ${
              mode === 'diagnose'
                ? 'bg-[#8B4D35] text-[#FAF8F3]'
                : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923] dark:hover:text-[#F3EFE6]'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t('identify.modeDiagnose')}</span>
          </button>
        </div>
      </div>

      {/* Clear 3-Step Scan Progress Bar */}
      {(() => {
        const currentStep = confirmedSummary || treatmentAppliedSummary
          ? 3
          : analyzing || identifyResult || diagnosisResult
          ? 2
          : capturedImages.length > 0
          ? 2
          : 1;
        const steps = [
          {
            num: 1,
            label: language === 'hi' ? 'फ़ोटो लें' : 'Capture photo',
          },
          {
            num: 2,
            label:
              mode === 'identify'
                ? language === 'hi'
                  ? 'पौधा पहचानें'
                  : 'Identify plant'
                : language === 'hi'
                ? 'लक्षण जांचें'
                : 'Check symptoms',
          },
          {
            num: 3,
            label:
              mode === 'identify'
                ? language === 'hi'
                  ? 'सहेजें व शेड्यूल'
                  : 'Save & schedule'
                : language === 'hi'
                ? 'उपचार लागू करें'
                : 'Apply care plan',
          },
        ];
        return (
          <ol
            aria-label={language === 'hi' ? 'स्कैन चरण' : 'Scan progress'}
            className="grid grid-cols-3 gap-1.5 min-[375px]:gap-2 rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-2 min-[375px]:p-2.5"
          >
            {steps.map((s) => {
              const done = currentStep > s.num || (s.num === 3 && (confirmedSummary || treatmentAppliedSummary));
              const active = currentStep === s.num;
              return (
                <li
                  key={s.num}
                  className={`min-w-0 flex items-center gap-1.5 sm:gap-2 rounded-xl px-1.5 sm:px-2.5 py-2 text-[11px] sm:text-xs font-semibold transition-colors ${
                    done
                      ? 'bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#A9CBB2]'
                      : active
                      ? 'bg-[#F9E8B2]/80 dark:bg-[#2F2813] text-[#3D2E06] dark:text-[#F6DC8C]'
                      : 'text-[#526057] dark:text-[#9BB39E]'
                  }`}
                >
                  <span className="font-mono-tabular w-5 h-5 rounded-full border border-current flex items-center justify-center text-[10px] shrink-0">
                    {done ? '✓' : s.num}
                  </span>
                  <span className="truncate">{s.label}</span>
                </li>
              );
            })}
          </ol>
        );
      })()}

      {/* Camera Viewport + Compression + Capture Controls */}
      <section className="rounded-2xl sm:rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3.5 sm:space-y-5">
        {mode === 'diagnose' && plants.length > 0 && (
          <div className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {language === 'hi'
                  ? 'इस जांच को अपने किसी पौधे से जोड़ें (वैकल्पिक)'
                  : 'Link diagnosis to one of your plants (optional)'}
              </p>
              <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                {language === 'hi'
                  ? 'इससे एक टैप में उपचार योजना और शेड्यूल अपडेट हो जाता है।'
                  : 'Allows one-tap treatment plan & automatic schedule updates on that plant.'}
              </p>
            </div>
            <div className="w-full sm:w-64 shrink-0">
              <SelectableListMenu<string>
                testId="identify-target-plant-select"
                ariaLabel={language === 'hi' ? 'जांच के लिए पौधा चुनें' : 'Target plant for diagnosis'}
                value={targetPlantId}
                onChange={setTargetPlantId}
                options={[
                  {
                    value: '',
                    label: language === 'hi' ? 'सामान्य पत्ती जांच' : 'Unknown / General Leaf Check',
                  },
                  ...plants.map((p) => ({
                    value: p.id,
                    label: p.localizedCommonName || p.commonName,
                    sublabel: p.confirmedLocation,
                  })),
                ]}
              />
            </div>
          </div>
        )}

        {serverWakingNotice && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-[#D97706]/35 bg-[#FEF6E7] dark:bg-[#2F2515] p-3 text-xs font-medium text-[#8F530B] dark:text-[#F3C677] flex items-center gap-2"
          >
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>
              {language === 'hi'
                ? 'सर्वर शुरू हो रहा है, इसमें लगभग एक मिनट लग सकता है।'
                : 'Waking up the server, this can take a minute.'}
            </span>
          </div>
        )}

        {inAppBrowserName && (
          <div
            role="status"
            className="rounded-xl border border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#1C2A22] p-3 text-xs text-[#1D2923] dark:text-[#D9E5DC]"
          >
            {language === 'hi'
              ? `आप ${inAppBrowserName} के इन-ऐप ब्राउज़र में हैं, जहाँ लाइव कैमरा ब्लॉक हो सकता है। बेहतर अनुभव के लिए Chrome/Safari में खोलें या नीचे "फ़ोटो खींचें" बटन का उपयोग करें।`
              : `You're viewing PLANTIFY inside ${inAppBrowserName}. In-app browsers often block live camera access — open in Chrome or Safari, or tap "Take Photo" below.`}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => void handleOpenCamera()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-3 text-sm font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px]"
            >
              <Camera className="w-4 h-4" />
              <span>
                {cameraActive
                  ? language === 'hi'
                    ? 'कैमरा पुनः चालू करें'
                    : 'Restart Camera'
                  : t('identify.openCamera')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => nativeCameraInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-[#123524]/30 dark:border-[#3A5144] bg-[#EBF0EA] dark:bg-[#1C2A22] px-4 py-3 text-sm font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#DCE7DC] dark:hover:bg-[#23352B] min-h-[48px]"
            >
              <Camera className="w-4 h-4" />
              <span>{language === 'hi' ? 'फ़ोटो खींचें' : 'Take Photo'}</span>
            </button>
            <input
              ref={nativeCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleFileUpload(e)}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-3 text-sm font-medium text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px]"
            >
              <Upload className="w-4 h-4" />
              <span>{t('identify.uploadPhoto')}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*"
              onChange={(e) => void handleFileUpload(e)}
              className="hidden"
            />
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#526057] dark:text-[#9BB39E]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1F4E3D] dark:text-[#9BB39E]" />
            <span>
              {language === 'hi'
                ? 'कम्प्रेस्ड लोकल अपलोड · अधिकतम 2 फ़ोटो'
                : 'Compressed local upload · Up to 2 photos'}
            </span>
          </div>
        </div>

        {cameraError && (
          <div
            role="alert"
            className="rounded-xl border border-[#C26A4A]/35 bg-[#FDF2EE] dark:bg-[#3A211A] p-3.5 text-xs text-[#C26A4A] space-y-2"
          >
            <p>{cameraError}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => nativeCameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#123524] px-3 py-2 text-xs font-semibold text-[#F7F3E8] min-h-[44px]"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{language === 'hi' ? 'फ़ोन कैमरा खोलें' : 'Use Phone Camera'}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C26A4A]/40 bg-white dark:bg-[#1A231E] px-3 py-2 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{language === 'hi' ? 'गैलरी से चुनें' : 'Pick from Gallery'}</span>
              </button>
            </div>
          </div>
        )}

        {cameraActive && (
          <div className="space-y-3">
            <div className="relative rounded-2xl overflow-hidden bg-black aspect-video max-h-[420px] flex items-center justify-center">
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
              <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2 pointer-events-none">
                <span className="min-w-0 line-clamp-2 rounded-md bg-black/70 px-2.5 py-1 text-[11px] font-medium text-[#FAF8F3]">
                  {mode === 'identify'
                    ? language === 'hi'
                      ? 'पूरा पौधा या 2–3 स्पष्ट पत्तियाँ फ़्रेम में रखें'
                      : 'Frame full plant or 2–3 clear leaves'
                    : language === 'hi'
                    ? 'प्रभावित पत्तियों, निचली सतह या मिट्टी के पास ज़ूम करें'
                    : 'Zoom in on affected leaves, undersides, or soil'}
                </span>
                <button
                  type="button"
                  onClick={handleToggleFacing}
                  className="pointer-events-auto shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-black/75 px-3.5 py-2 text-xs font-medium text-[#FAF8F3] min-h-[48px]"
                >
                  <SwitchCamera className="w-4 h-4" />
                  <span>{language === 'hi' ? 'पलटें' : 'Flip'}</span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                data-sound="none"
                onClick={handleCapture}
                className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-5 py-2.5 text-sm font-semibold text-[#F7F3E8] min-h-[48px]"
              >
                <Camera className="w-4 h-4" />
                <span>{t('identify.capture')}</span>
              </button>
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-4 py-2.5 text-sm font-medium min-h-[48px]"
              >
                <X className="w-4 h-4" />
                <span>{t('identify.cancel')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Photo Tips Banner for Reliable Scans */}
        {mode === 'identify' && !confirmedSummary && (
          <div className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5 space-y-1.5">
            <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {language === 'hi' ? 'सटीक पहचान के लिए फ़ोटो सुझाव:' : 'Photo tips for accurate identification:'}
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#526057] dark:text-[#B9C5BD]">
              {(language === 'hi' ? PHOTO_TIPS_HI : PHOTO_TIPS_EN).map((tip, idx) => (
                <li key={idx}>{tip}</li>
              ))}
            </ul>
          </div>
        )}

        {capturedImages.length > 0 && !cameraActive && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {capturedImages.map((img, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-2 space-y-2"
                >
                  <div className="relative rounded-xl overflow-hidden aspect-[4/3] bg-[#F3EFE6] dark:bg-[#111714]">
                    <PlantImage
                      userPhotoUrl={img.dataUrl}
                      alt={`Plant capture ${idx + 1}`}
                      lazy={false}
                      aspectClassName="aspect-[4/3]"
                      className="w-full h-full"
                    />
                    <button
                      type="button"
                      aria-label="Remove captured photo"
                      onClick={() => {
                        setCapturedImages((prev) => prev.filter((_, i) => i !== idx));
                        clearResults();
                      }}
                      className="absolute top-1.5 right-1.5 min-h-[44px] min-w-[44px] rounded-xl bg-black/70 text-white flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                    {img.bytes && (
                      <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-mono-tabular text-[#FAF8F3]">
                        {Math.max(1, Math.round(img.bytes / 1024))} KB
                      </span>
                    )}
                  </div>
                  {mode === 'identify' && (
                    <div>
                      <label
                        htmlFor={`scan-organ-select-${idx}`}
                        className="block text-[10px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E] mb-1"
                      >
                        {language === 'hi' ? `फ़ोटो #${idx + 1} का भाग` : `Photo #${idx + 1} part`}
                      </label>
                      <select
                        id={`scan-organ-select-${idx}`}
                        value={img.organ}
                        onChange={(e) => {
                          const nextOrgan = e.target.value as PlantScanOrgan;
                          setCapturedImages((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, organ: nextOrgan } : item)),
                          );
                        }}
                        className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-2 text-xs text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
                      >
                        {ORGAN_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {language === 'hi' ? opt.labelHi : opt.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2.5">
                {capturedImages.some((img) => Boolean(img.base64)) && (
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => void (mode === 'identify' ? handleIdentify() : handleDiagnose())}
                    className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-[#FAF8F3] min-h-[48px] disabled:opacity-60 ${
                      mode === 'identify'
                        ? 'bg-[#1F4E3D] hover:bg-[#173B2E]'
                        : 'bg-[#8B4D35] hover:bg-[#6E3C29]'
                    }`}
                  >
                    {analyzing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : mode === 'identify' ? (
                      <Sparkles className="w-4 h-4" />
                    ) : (
                      <Stethoscope className="w-4 h-4" />
                    )}
                    <span>
                      {analyzing
                        ? mode === 'identify'
                          ? t('identify.analyzing')
                          : t('identify.diagnosing')
                        : mode === 'identify'
                        ? t('identify.analyze')
                        : t('identify.diagnoseBtn')}
                    </span>
                  </button>
                )}

                {capturedImages.length < MAX_SCAN_PHOTOS && (
                  <button
                    type="button"
                    onClick={() => void handleOpenCamera()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-sm font-medium min-h-[48px]"
                  >
                    <Camera className="w-4 h-4" />
                    <span>
                      {language === 'hi'
                        ? `और एंगल जोड़ें (${capturedImages.length}/${MAX_SCAN_PHOTOS})`
                        : `Add Photo (${capturedImages.length}/${MAX_SCAN_PHOTOS})`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setCapturedImages([]);
                    clearCapturedPhotosFromSession();
                    clearResults();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-[#526057] dark:text-[#B9C5BD] min-h-[48px]"
                >
                  <span>{t('identify.cancel')}</span>
                </button>
              </div>

              {totalCompressedKb > 0 && (
                <p className="text-xs font-mono-tabular text-[#526057] dark:text-[#9BB39E]">
                  {language === 'hi'
                    ? `कम्प्रेस्ड आकार: ${totalCompressedKb} KB (${capturedImages.length}/${MAX_SCAN_PHOTOS})`
                    : `Compressed payload: ${totalCompressedKb} KB (${capturedImages.length}/${MAX_SCAN_PHOTOS})`}
                </p>
              )}
            </div>
          </div>
        )}

        {analyzing && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-xl border p-4 space-y-2.5 text-sm ${
              retryingNotice
                ? 'border-[#D97706]/40 bg-[#FEF6E7] dark:bg-[#2F2515] text-[#8F530B] dark:text-[#F3C677]'
                : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6]'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                <span className="font-medium">
                  {progressMessage ||
                    (mode === 'identify' ? t('identify.analyzing') : t('identify.diagnosing'))}
                </span>
              </div>
              <span className="font-mono-tabular text-xs font-semibold shrink-0">
                {uploadProgress > 0 ? `${uploadProgress}%` : retryingNotice ? (language === 'hi' ? 'बैकअप' : 'Retrying') : ''}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={uploadProgress || 25}
              aria-label={language === 'hi' ? 'अपलोड और स्कैन प्रगति' : 'Upload and scan progress'}
              className="h-2 w-full rounded-full bg-[#E4DDD0] dark:bg-[#26342C] overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-[#1F4E3D] dark:bg-[#78B58A] transition-all duration-300"
                style={{ width: `${Math.max(12, Math.min(100, uploadProgress || 30))}%` }}
              />
            </div>
            {mode === 'identify' && analyzeStage > 0 && (
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                {[
                  {
                    step: 1,
                    label: language === 'hi' ? 'फ़ोटो तैयार' : 'Prepare photos',
                  },
                  {
                    step: 2,
                    label: language === 'hi' ? 'प्रजाति पहचान' : 'Identify species',
                  },
                  {
                    step: 3,
                    label: language === 'hi' ? 'कैटलॉग व देखभाल' : 'Catalog & care',
                  },
                ].map((st) => (
                  <div
                    key={st.step}
                    className={`rounded-lg px-2 py-1 text-center font-medium ${
                      analyzeStage > st.step
                        ? 'bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#A9CBB2]'
                        : analyzeStage === st.step
                        ? 'bg-[#123524] text-[#F7F3E8]'
                        : 'bg-white/70 dark:bg-[#1A231E] text-[#6B7A71]'
                    }`}
                  >
                    {st.label}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {apiError && (
          <div
            role="alert"
            className="rounded-xl border border-[#D97706]/40 bg-[#FEF6E7] dark:bg-[#2F2515] p-3.5 text-xs text-[#8F530B] dark:text-[#F3C677] flex flex-wrap items-center justify-between gap-3"
          >
            <span className="font-medium break-words">{sanitizeClientErrorMessage(apiError)}</span>
            {capturedImages.some((img) => Boolean(img.base64)) && (
              <button
                type="button"
                onClick={() => void (mode === 'identify' ? handleIdentify() : handleDiagnose())}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#8F530B]/40 bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] shrink-0 min-h-[44px]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{language === 'hi' ? 'फिर से प्रयास करें' : 'Try again'}</span>
              </button>
            )}
          </div>
        )}

        {/* Calm "Search the plant list by name" Fallback when both providers fail or user clicks "Not my plant?" */}
        {showFallbackPlantPicker && (
          <div
            data-testid="search-plant-list-fallback"
            className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {language === 'hi'
                    ? 'नाम से पौधों की सूची खोजें'
                    : 'Search the plant list by name'}
                </p>
                <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                  {language === 'hi'
                    ? 'अपना पौधा चुनकर सीधे घर में स्थान और देखभाल शेड्यूल सेट करें।'
                    : 'Pick your plant directly and continue to choosing where it sits in your home.'}
                </p>
              </div>
              {capturedImages.some((img) => Boolean(img.base64)) && (
                <button
                  type="button"
                  onClick={() => void handleIdentify()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F4E3D]/35 bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'फिर से प्रयास करें' : 'Try again'}</span>
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#6B7A71] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder={
                  language === 'hi'
                    ? 'पौधे का नाम खोजें (जैसे Money Plant, Tulsi, Monstera)...'
                    : 'Filter plant list (e.g. Money Plant, Tulsi, Monstera, Snake Plant)...'
                }
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] pl-9 pr-3 py-2 text-xs"
              />
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
              {filteredPickerPlants.map((item) => {
                const friendlyName = getDisplayCommonName(item.commonName, item.scientificName, language);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectFromPlantPicker(item)}
                    className="text-left rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-2.5 hover:border-[#1F4E3D] transition-colors"
                  >
                    <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                      {friendlyName}
                    </p>
                    <p className="text-[10px] text-[#526057] dark:text-[#9BB39E] truncate">
                      {item.indoorOutdoor === 'outdoor'
                        ? language === 'hi'
                          ? 'बाहरी धूप'
                          : 'Outdoor sun'
                        : language === 'hi'
                        ? 'घर की रोशनी'
                        : 'Indoor light'}{' '}
                      ·{' '}
                      {language === 'hi'
                        ? `हर ${item.waterFrequencyDays} दिन पानी`
                        : `Water every ${item.waterFrequencyDays}d`}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Post-Save Localized Confirmation Summary Banner */}
      <AnimatePresence mode="wait">
        {confirmedSummary && (
          <motion.section
            key="confirmed-summary"
            initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="rounded-3xl border border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#192820] p-4 sm:p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#1F4E3D] dark:text-[#9BB39E]">
                  Plant Added & Care Scheduled
                </p>
                <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {confirmedSummary.summarySentence}
                </h2>
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                  First watering session:{' '}
                  <span className="font-mono-tabular font-semibold">
                    {confirmedSummary.scheduledDate} · {formatTime12h(confirmedSummary.recommendedTime, language)}
                  </span>{' '}
                  · {confirmedSummary.confirmedLocation}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => onDoneNavigate(confirmedSummary.plantId)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
              >
                <Eye className="w-4 h-4" />
                <span>Open Plant Profile</span>
              </button>
              <button
                type="button"
                onClick={onOpenPlanner}
                className="inline-flex items-center gap-2 rounded-xl border border-[#1F4E3D]/40 bg-white dark:bg-[#111714] px-4 py-2.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px]"
              >
                <CalendarCheck2 className="w-4 h-4" />
                <span>View Today&apos;s Planner</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCapturedImages([]);
                  clearResults();
                  void handleOpenCamera();
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-xs font-medium min-h-[44px]"
              >
                <Camera className="w-4 h-4" />
                <span>Scan Another Plant</span>
              </button>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* IDENTIFY: No Plant Detected — Still allow manual name & add with safe defaults */}
      {identifyResult && !identifyResult.isPlantDetected && !confirmedSummary && (
        <section className="rounded-3xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#2E1B15] p-4 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-[#C26A4A]">
            <AlertTriangle className="w-5 h-5" />
            <h2 className="font-display text-xl font-semibold">{t('identify.notPlantTitle')}</h2>
          </div>
          <p className="text-sm text-[#526057] dark:text-[#E5CFC7]">
            {identifyResult.explanation || t('identify.notPlantDesc')}
          </p>
          <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 space-y-3">
            <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              Or enter a plant name manually to save with safe care defaults:
            </p>
            <div className="flex flex-wrap gap-2.5">
              <input
                type="text"
                value={editablePlantName}
                onChange={(e) => setEditablePlantName(e.target.value)}
                placeholder="e.g. Money Plant, Monstera, Tulsi..."
                className="w-full sm:flex-1 sm:min-w-[200px] min-w-0 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={handleEditAndAddAnyway}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[42px]"
              >
                <Check className="w-4 h-4" />
                <span>Edit &amp; Add Plant</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearResults();
              void handleOpenCamera();
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px]"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('identify.retake')}</span>
          </button>
        </section>
      )}

      {/* IDENTIFY: Candidate Review & Explicit Confirmation (NEVER auto-creates silently) */}
      {identifyResult && identifyResult.isPlantDetected && !candidateConfirmed && !confirmedSummary && (
        <section
          data-testid="identify-candidate-review"
          className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4 sm:space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {identifyResult.bothProvidersFailed
                    ? language === 'hi'
                      ? 'ऑटो पहचान विफल — नाम से खोजें'
                      : 'Could not identify automatically'
                    : language === 'hi'
                    ? 'सही पौधा चुनें और पुष्टि करें'
                    : 'Choose the matching plant & confirm'}
                </h2>
                {(identifyResult.providerUsed === 'plantnet' ||
                  identifyResult.attribution?.provider === 'plantnet') && (
                  <PlantNetCreditBadge language={language} />
                )}
              </div>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">
                {identifyResult.explanation ||
                  (language === 'hi'
                    ? 'नीचे दिए गए संभावित पौधों में से अपना पौधा चुनें और पुष्टि करें।'
                    : 'Tap the best matching plant below and confirm before setting its spot in your home.')}
              </p>
            </div>
          </div>

          {identifyResult.upstreamError?.message && (
            <div className="rounded-xl border border-[#D97706]/30 bg-[#FEF6E7] dark:bg-[#2F2515] px-3.5 py-2.5 text-xs text-[#8F530B] dark:text-[#F3C677] flex flex-wrap items-center justify-between gap-2">
              <span>{sanitizeClientErrorMessage(identifyResult.upstreamError.message)}</span>
              {capturedImages.some((img) => Boolean(img.base64)) && (
                <button
                  type="button"
                  onClick={() => void handleIdentify()}
                  className="underline font-semibold"
                >
                  {language === 'hi' ? 'फिर से प्रयास करें' : 'Try again'}
                </button>
              )}
            </div>
          )}

          {(() => {
            const allCandidates: PlantIdentificationCandidate[] =
              identifyResult.candidates && identifyResult.candidates.length > 0
                ? identifyResult.candidates
                : identifyResult.alternatives.map((a) => ({
                    commonName: a.commonName,
                    scientificName: a.scientificName,
                    confidence: a.confidence ?? identifyResult.confidence,
                    score: a.confidence ?? identifyResult.confidence,
                    reason: a.reason,
                  }));

            const visibleCandidates = allCandidates.slice(0, showMoreCandidates ? 5 : 3);
            const selectedCandidate =
              selectedCandidateIdx !== null ? allCandidates[selectedCandidateIdx] ?? null : null;

            return (
              <>
                {visibleCandidates.length > 0 && (
                  <div className="space-y-3">
                    <div className="grid sm:grid-cols-3 gap-3">
                      {visibleCandidates.map((cand, i) => {
                        const score = Number(cand.score ?? cand.confidence ?? 0);
                        const isVeryLikely =
                          cand.confidenceLabel === 'Very likely' || score >= 0.75;
                        const isSelected = selectedCandidateIdx === i;
                        const friendlyCandName = getDisplayCommonName(
                          cand.commonName,
                          cand.scientificName,
                          language,
                        );
                        return (
                          <button
                            key={`${cand.scientificName}-${i}`}
                            type="button"
                            data-testid={`scan-candidate-card-${i}`}
                            aria-pressed={isSelected}
                            onClick={() => setSelectedCandidateIdx(i)}
                            className={`text-left rounded-2xl border p-3.5 transition-colors space-y-2.5 min-h-[48px] ${
                              isSelected
                                ? 'border-[#123524] dark:border-[#9BB39E] bg-[#EBF0EA] dark:bg-[#1E2E25] ring-2 ring-[#123524]/25'
                                : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] hover:border-[#1F4E3D]'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <PlantImage
                                commonName={friendlyCandName}
                                scientificName={cand.scientificName}
                                catalogImageUrl={cand.catalogPhotoUrl}
                                alt={friendlyCandName}
                                lazy={false}
                                aspectClassName="aspect-square"
                                className="w-16 h-16 rounded-xl shrink-0 border border-[#E4DDD0] dark:border-[#2A3830]"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center justify-between gap-1.5">
                                  <span
                                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                      isVeryLikely
                                        ? 'bg-[#123524] text-[#F7F3E8]'
                                        : 'bg-[#FEF6E7] dark:bg-[#2F2515] text-[#8F530B] dark:text-[#F3C677] border border-[#D97706]/30'
                                    }`}
                                  >
                                    {isVeryLikely
                                      ? language === 'hi'
                                        ? 'अत्यधिक संभावित'
                                        : 'Very likely'
                                      : language === 'hi'
                                      ? 'संभावित'
                                      : 'Possible'}
                                  </span>
                                  {isSelected && (
                                    <CheckCircle2 className="w-4 h-4 text-[#123524] dark:text-[#A9CBB2] shrink-0" />
                                  )}
                                </div>
                                <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] leading-snug">
                                  {friendlyCandName}
                                </p>
                                {cand.hindiName && (
                                  <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E]">
                                    {cand.hindiName}
                                  </p>
                                )}
                                <p className="text-[11px] italic text-[#526057] dark:text-[#B9C5BD] truncate">
                                  {cand.scientificName}
                                </p>
                              </div>
                            </div>
                            {cand.reason && (
                              <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] line-clamp-2">
                                {cand.reason}
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        data-testid="not-my-plant-btn"
                        onClick={() => setShowMoreCandidates((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-4 py-2.5 text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923] min-h-[48px]"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>
                          {language === 'hi'
                            ? showMoreCandidates
                              ? 'अन्य विकल्प छिपाएँ'
                              : 'यह मेरा पौधा नहीं है?'
                            : showMoreCandidates
                            ? 'Hide extra options'
                            : 'Not my plant?'}
                        </span>
                      </button>

                      <button
                        type="button"
                        data-testid="confirm-candidate-btn"
                        disabled={!selectedCandidate || Boolean(pickingCandidate)}
                        onClick={() => {
                          if (selectedCandidate) {
                            void handlePickCandidate(selectedCandidate);
                          }
                        }}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-6 py-3 text-sm font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] disabled:opacity-50"
                      >
                        {pickingCandidate ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Check className="w-4 h-4" />
                        )}
                        <span>
                          {pickingCandidate
                            ? language === 'hi'
                              ? 'विवरण लोड हो रहे हैं...'
                              : 'Loading care details...'
                            : selectedCandidate
                            ? language === 'hi'
                              ? `पुष्टि करें: ${getDisplayCommonName(
                                  selectedCandidate.commonName,
                                  selectedCandidate.scientificName,
                                  language,
                                )}`
                              : `Confirm: ${getDisplayCommonName(
                                  selectedCandidate.commonName,
                                  selectedCandidate.scientificName,
                                  language,
                                )}`
                            : language === 'hi'
                            ? 'ऊपर एक पौधा चुनें'
                            : 'Select a plant above to confirm'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {showMoreCandidates && (
                  <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-3">
                    <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                      {language === 'hi'
                        ? 'या पौधे का नाम स्वयं दर्ज करें:'
                        : 'Or type your plant name directly to continue:'}
                    </p>
                    <div className="flex flex-wrap gap-2.5">
                      <input
                        type="text"
                        value={editablePlantName}
                        onChange={(e) => setEditablePlantName(e.target.value)}
                        placeholder={
                          language === 'hi'
                            ? 'जैसे तुलसी, मनी प्लांट, गुड़हल...'
                            : 'e.g. Tulsi, Money Plant, Hibiscus...'
                        }
                        className="w-full sm:flex-1 sm:min-w-[200px] min-w-0 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-sm min-h-[48px]"
                      />
                      <button
                        type="button"
                        onClick={handleEditAndAddAnyway}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[48px]"
                      >
                        <Check className="w-4 h-4" />
                        <span>{language === 'hi' ? 'आगे बढ़ें' : 'Continue with name'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {identifyResult.retakeTips && identifyResult.retakeTips.length > 0 && (
            <div className="rounded-2xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] p-4 space-y-1.5">
              <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {language === 'hi' ? 'स्पष्ट स्कैन के लिए सुझाव:' : 'Retake tips:'}
              </p>
              <ul className="list-disc pl-5 text-xs text-[#526057] dark:text-[#B9C5BD] space-y-1">
                {identifyResult.retakeTips.map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                clearResults();
                void handleOpenCamera();
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[48px]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t('identify.retake')}</span>
            </button>
          </div>
        </section>
      )}

      {/* IDENTIFY: Confirmed Plant -> Verified Care + Photo Background Hint + Where-in-Home -> Schedule */}
      {identifyResult && identifyResult.isPlantDetected && candidateConfirmed && identifyResult.identified && !confirmedSummary && (
        <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-5 sm:space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E4DDD0] dark:border-[#2A3830] pb-4">
            <div className="flex items-start gap-3.5 sm:gap-4 min-w-0 flex-1">
              <PlantImage
                commonName={
                  editablePlantName.trim() ||
                  identifyResult.plant_name ||
                  identifyResult.localizedCommonName ||
                  identifyResult.commonName
                }
                scientificName={identifyResult.scientificName}
                userPhotoUrl={capturedImages[0]?.dataUrl}
                alt={getDisplayCommonName(
                  editablePlantName.trim() ||
                    identifyResult.plant_name ||
                    identifyResult.localizedCommonName ||
                    identifyResult.commonName,
                  identifyResult.scientificName,
                  language,
                )}
                lazy={false}
                aspectClassName="aspect-square"
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl shrink-0 border border-[#E4DDD0] dark:border-[#2A3830]"
              />
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {(identifyResult.providerUsed === 'plantnet' ||
                    identifyResult.attribution?.provider === 'plantnet') && (
                    <PlantNetCreditBadge language={language} />
                  )}
                  {identifyResult.sourceBadge && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        identifyResult.dataSourceTier === 'grounded_research' ||
                        identifyResult.dataSourceTier === 'supabase_cache'
                          ? 'border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                          : 'border-[#D97706]/35 bg-[#FEF6E7] dark:bg-[#2F2515] text-[#8F530B] dark:text-[#F3C677]'
                      }`}
                    >
                      <Globe className="w-3 h-3" />
                      <span>{identifyResult.sourceBadge}</span>
                    </span>
                  )}
                  {identifyResult.visionProvider && (
                    <span className="rounded-md border border-[#E4DDD0] dark:border-[#2A3830] px-2 py-0.5 text-[11px] font-mono-tabular text-[#526057] dark:text-[#B9C5BD]">
                      {identifyResult.visionProvider}
                    </span>
                  )}
                </div>
                <h2 className="font-display text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {getDisplayCommonName(
                    editablePlantName.trim() ||
                      identifyResult.plant_name ||
                      identifyResult.localizedCommonName ||
                      identifyResult.commonName,
                    identifyResult.scientificName,
                    language,
                  )}
                </h2>
                <ScientificDetailsToggle
                  compact
                  commonName={
                    editablePlantName.trim() ||
                    identifyResult.plant_name ||
                    identifyResult.localizedCommonName ||
                    identifyResult.commonName
                  }
                  scientificName={identifyResult.scientificName}
                  family={identifyResult.family}
                  language={language}
                />
                {identifyResult.upstreamError?.message && (
                  <p className="text-[11px] text-[#8F530B] dark:text-[#F3C677]">
                    {sanitizeClientErrorMessage(identifyResult.upstreamError.message)}
                  </p>
                )}
                {bgResearchStatus === 'loading' && (
                  <p className="inline-flex items-center gap-1.5 text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>
                      {language === 'hi'
                        ? 'पृष्ठभूमि में विस्तृत देखभाल जानकारी खोजी जा रही है — आप नीचे स्थान चुन सकते हैं।'
                        : 'Checking live botanical care details in the background — you can confirm your home spot below now.'}
                    </span>
                  </p>
                )}
                {bgResearchStatus === 'error' && bgResearchError && (
                  <div className="inline-flex flex-wrap items-center gap-2 text-[11px] text-[#8F530B] dark:text-[#F3C677]">
                    <span>{sanitizeClientErrorMessage(bgResearchError)}</span>
                    {bgResearchQuery && (
                      <button
                        type="button"
                        onClick={() => void runBackgroundCareResearch(bgResearchQuery)}
                        className="underline font-semibold"
                      >
                        {language === 'hi' ? 'फिर से प्रयास करें' : 'Try again'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {t('identify.aiConfidenceLabel')}:{' '}
                <span className="font-mono-tabular font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                  {Math.round(identifyResult.confidence * 100)}%
                </span>
              </p>
              <p className="text-[11px] text-[#6B7A71] dark:text-[#9BB39E]">{t('identify.aiConfidenceNote')}</p>
            </div>
          </div>

          {/* Structured Gemini Vision Assessment Card */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3.5 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                Health Status
              </p>
              <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {identifyResult.health_status || (language === 'hi' ? 'जांच बाकी' : 'Not assessed yet')}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3.5 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                Recommended Task
              </p>
              <p className="text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                {identifyResult.recommended_task || 'Water thoroughly'}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3.5 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                Watering Schedule
              </p>
              <p className="text-xs font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Every {wateringDays} day(s)
              </p>
            </div>
            <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3.5 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                Actionable Care Tips
              </p>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {identifyResult.care_tips || identifyResult.careRequirements.watering}
              </p>
            </div>
          </div>

          <p className="text-sm text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">{identifyResult.explanation}</p>

          <div>
            {(() => {
              const friendlyTopicName = getDisplayCommonName(
                identifyResult.plant_name || identifyResult.localizedCommonName || identifyResult.commonName,
                identifyResult.scientificName,
                language,
              );
              return (
                <ExplainSimplyButton
                  language={language}
                  topic={`Explain ${friendlyTopicName} and its care`}
                  context={`Health: ${identifyResult.health_status || 'Healthy'}. Recommended task: ${identifyResult.recommended_task || 'Water'}. Water every ${wateringDays} days. ${identifyResult.care_tips || ''}`}
                  fallbackCareText={`${friendlyTopicName}: ${identifyResult.care_tips || identifyResult.careRequirements.watering} Light: ${sunlight}. Water every ${wateringDays} days. Soil: ${identifyResult.careRequirements.soil}.`}
                />
              );
            })()}
          </div>

          {identifyResult.warnings.length > 0 && (
            <div className="rounded-2xl bg-[#FDF2EE] dark:bg-[#3A211A] p-4 space-y-1">
              {identifyResult.warnings.map((w, idx) => (
                <p key={idx} className="text-xs font-medium text-[#C26A4A] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </p>
              ))}
            </div>
          )}

          {/* Auto-Filled AI Plant Care Guide */}
          <AiCareGuideCard
            guide={careGuide}
            loading={careGuideBusy}
            error={careGuideError}
            language={language}
            onRefresh={() =>
              void loadCareGuideForIdentity(
                editablePlantName.trim() || identifyResult.commonName || identifyResult.plant_name || '',
                identifyResult.scientificName,
                identifyResult.suggestedLocation,
                true,
              )
            }
          />

          {/* Interactive Home Location & Photo Background Light Hint Confirmation */}
          <div className="rounded-2xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-2">
                  <Sun className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E]" />
                  <span>{t('identify.suggestedPlacement')}</span>
                </h3>
                {identifyResult.backgroundHints && (
                  <p className="text-xs text-[#1F4E3D] dark:text-[#9BB39E]">
                    Detected photo cue:{' '}
                    <span className="font-semibold capitalize">
                      {identifyResult.backgroundHints.detectedEnvironment.replace(/_/g, ' ')}
                    </span>{' '}
                    — {identifyResult.backgroundHints.observation}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-2">
                {t('identify.confirmLocation')}
              </label>
              <div className="flex flex-wrap gap-2">
                {HOME_LOCATION_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => setLocationChoice(preset.name)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-medium min-h-[44px] transition-colors ${
                      locationChoice === preset.name
                        ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                        : 'border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6]'
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setLocationChoice('Custom')}
                  className={`rounded-xl px-3.5 py-2 text-xs font-medium min-h-[44px] ${
                    locationChoice === 'Custom'
                      ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                      : 'border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6]'
                  }`}
                >
                  Custom Spot
                </button>
              </div>
              {locationChoice === 'Custom' && (
                <input
                  type="text"
                  value={customLocation}
                  onChange={(e) => setCustomLocation(e.target.value)}
                  placeholder={t('identify.customLocationPlaceholder')}
                  className="mt-2.5 w-full sm:w-80 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-xs min-h-[44px]"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-2">
                Distance from window / light
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['right_by_window', 'near_window', 'across_room', 'outdoors'] as LightProximity[]).map((prox) => (
                  <button
                    key={prox}
                    type="button"
                    onClick={() => setLightProximity(prox)}
                    className={`rounded-xl px-3 py-2 text-xs font-medium min-h-[44px] text-left ${
                      lightProximity === prox
                        ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                        : 'border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#526057] dark:text-[#B9C5BD]'
                    }`}
                  >
                    {formatProximityLabel(prox)}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Room-to-Species Light Fit Hint */}
            <div
              className={`rounded-xl p-3 text-xs border ${
                liveLightCheck.fitStatus === 'optimal'
                  ? 'border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#1C2A22] text-[#1F4E3D] dark:text-[#D9E5DC]'
                  : liveLightCheck.fitStatus === 'acceptable'
                  ? 'border-[#D97706]/30 bg-[#FEF6E7] dark:bg-[#2F2515] text-[#8F530B] dark:text-[#F3C677]'
                  : 'border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#C26A4A]'
              }`}
            >
              {liveLightCheck.hintText}
            </div>
          </div>

          {/* Care Requirements Review */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('identify.reviewCareTitle')}
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="sm:col-span-2 lg:col-span-1">
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                  Plant Name
                </label>
                <input
                  type="text"
                  value={editablePlantName}
                  onChange={(e) => setEditablePlantName(e.target.value)}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {t('identify.wateringEvery')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={wateringDays}
                  onChange={(e) => setWateringDays(Number(e.target.value))}
                  className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">Sunlight</label>
                <input
                  type="text"
                  value={sunlight}
                  onChange={(e) => setSunlight(e.target.value)}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">Fertilizing (days)</label>
                <input
                  type="number"
                  min={7}
                  max={180}
                  value={fertilizingDays}
                  onChange={(e) => setFertilizingDays(Number(e.target.value))}
                  className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">Placement Type</label>
                <select
                  value={indoorOutdoor}
                  onChange={(e) => setIndoorOutdoor(e.target.value as 'indoor' | 'outdoor' | 'both')}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                >
                  <option value="indoor">Indoor</option>
                  <option value="outdoor">Outdoor</option>
                  <option value="both">Indoor / Outdoor</option>
                </select>
              </div>
            </div>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {identifyResult.careRequirements.watering} · {identifyResult.careRequirements.soil} ·{' '}
              {identifyResult.careRequirements.humidity}
            </p>
          </div>

          {identifyResult.researchSources && identifyResult.researchSources.length > 0 && (
            <div className="border-t border-[#E4DDD0] dark:border-[#2A3830] pt-4 space-y-2">
              <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5" />
                <span>Verified Care Sources</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {identifyResult.researchSources
                  .filter((src) => src?.url && /^https?:\/\//i.test(src.url))
                  .slice(0, 5)
                  .map((src, idx) => (
                    <a
                      key={`${src.url}-${idx}`}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2.5 py-1 text-[11px] text-[#1F4E3D] dark:text-[#9BB39E] hover:underline"
                    >
                      {src.publisher}: {src.title.slice(0, 42)}
                    </a>
                  ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => setReportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3.5 py-2.5 text-xs font-medium text-[#526057] dark:text-[#B9C5BD] min-h-[44px]"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{t('identify.reportWrong')}</span>
            </button>

            <button
              type="button"
              disabled={savingPlant}
              onClick={() => void handleConfirmAndSchedulePlant()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[48px] disabled:opacity-60"
            >
              {savingPlant ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>{savingPlant ? t('common.loading') : t('identify.addToMyPlants')}</span>
            </button>
          </div>
        </section>
      )}

      {/* DIAGNOSE: Disease, Pests & Deficiency Scan Card */}
      {diagnosisResult && (
        <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E4DDD0] dark:border-[#2A3830] pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                    diagnosisResult.severity === 'high'
                      ? 'border-[#C26A4A]/50 bg-[#FDF2EE] text-[#C26A4A]'
                      : diagnosisResult.severity === 'moderate'
                      ? 'border-[#D97706]/50 bg-[#FEF6E7] text-[#8F530B]'
                      : 'border-[#1F4E3D]/30 bg-[#EBF0EA] text-[#1F4E3D]'
                  }`}
                >
                  {diagnosisResult.category.replace(/_/g, ' ')} · {diagnosisResult.severity} severity
                </span>
                {diagnosisResult.sourceBadge && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      diagnosisResult.dataSourceTier === 'grounded_research'
                        ? 'border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                        : 'border-[#D97706]/35 bg-[#FEF6E7] dark:bg-[#2F2515] text-[#8F530B] dark:text-[#F3C677]'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    <span>{diagnosisResult.sourceBadge}</span>
                  </span>
                )}
                {diagnosisResult.visionProvider && (
                  <span className="rounded-md border border-[#E4DDD0] dark:border-[#2A3830] px-2 py-0.5 text-[11px] font-mono-tabular text-[#526057]">
                    {diagnosisResult.visionProvider}
                  </span>
                )}
              </div>
              <h2 className="font-display text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {diagnosisResult.likelyIssue}
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                Affected area: {diagnosisResult.affectedArea}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {t('identify.aiConfidenceLabel')}:{' '}
                <span className="font-mono-tabular font-semibold text-[#8B4D35] dark:text-[#E5B8A5]">
                  {Math.round(diagnosisResult.confidence * 100)}%
                </span>
              </p>
              <p className="text-[11px] text-[#6B7A71] dark:text-[#9BB39E]">{t('identify.aiConfidenceNote')}</p>
            </div>
          </div>

          <p className="text-sm text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
            {diagnosisResult.summaryExplanation}
          </p>

          <div>
            <ExplainSimplyButton
              language={language}
              topic={`What is ${diagnosisResult.likelyIssue} and how do I fix it?`}
              context={`Category: ${diagnosisResult.category}, Severity: ${diagnosisResult.severity}, Affected area: ${diagnosisResult.affectedArea}. ${diagnosisResult.summaryExplanation}`}
              fallbackCareText={`${diagnosisResult.likelyIssue}: ${diagnosisResult.summaryExplanation} ${diagnosisResult.treatmentSteps.map((s) => `${s.stepNumber}. ${s.title}: ${s.action}`).join(' ')}`}
            />
          </div>

          {diagnosisResult.observations.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                Visual Observations
              </h3>
              <ul className="list-disc pl-5 text-xs text-[#1D2923] dark:text-[#F3EFE6] space-y-1">
                {diagnosisResult.observations.map((obs, idx) => (
                  <li key={idx}>{obs}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Step-by-Step Treatment Plan */}
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              Step-by-Step Treatment Plan
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              {diagnosisResult.treatmentSteps.map((step) => (
                <div
                  key={step.stepNumber}
                  className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono-tabular font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                      Step {step.stepNumber}
                    </span>
                    <span className="text-[11px] text-[#526057] dark:text-[#B9C5BD]">{step.timeframe}</span>
                  </div>
                  <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">{step.title}</p>
                  <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">{step.action}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Recommended Schedule Adjustment */}
          <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-1">
            <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              Recommended Care Schedule Adjustment
            </p>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {diagnosisResult.scheduleAdjustment.summary}
              {diagnosisResult.scheduleAdjustment.newWateringIntervalDays
                ? ` (Proposed watering interval: every ${diagnosisResult.scheduleAdjustment.newWateringIntervalDays} days)`
                : ''}
            </p>
          </div>

          {diagnosisResult.researchSources && diagnosisResult.researchSources.length > 0 && (
            <div className="border-t border-[#E4DDD0] dark:border-[#2A3830] pt-4 space-y-2">
              <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5" />
                <span>{language === 'hi' ? 'सत्यापित उपचार स्रोत' : 'Verified Treatment Sources'}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {diagnosisResult.researchSources
                  .filter((src) => src?.url && /^https?:\/\//i.test(src.url))
                  .slice(0, 5)
                  .map((src, idx) => (
                    <a
                      key={`${src.url}-${idx}`}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2.5 py-1 text-[11px] text-[#1F4E3D] dark:text-[#9BB39E] hover:underline"
                    >
                      {src.publisher}: {src.title.slice(0, 42)}
                    </a>
                  ))}
              </div>
            </div>
          )}

          {(careGuide || careGuideBusy) && (
            <AiCareGuideCard
              compact
              guide={careGuide}
              loading={careGuideBusy}
              error={careGuideError}
              language={language}
              titleOverride={
                language === 'hi'
                  ? `${careGuide?.localizedCommonName || careGuide?.commonName || ''} — सामान्य देखभाल गाइड`
                  : `${careGuide?.localizedCommonName || careGuide?.commonName || 'Plant'} — Baseline Care Reference`
              }
              onRefresh={() => {
                const selectedPlant = plants.find((p) => p.id === targetPlantId);
                if (selectedPlant) {
                  void loadCareGuideForIdentity(
                    selectedPlant.localizedCommonName || selectedPlant.commonName,
                    selectedPlant.scientificName,
                    selectedPlant.confirmedLocation,
                    true,
                  );
                }
              }}
            />
          )}

          {treatmentAppliedSummary && (
            <div className="rounded-2xl border border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#1C2A22] p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#1F4E3D] dark:text-[#D9E5DC]">
                <p className="font-semibold">
                  Treatment Plan Applied to {treatmentAppliedSummary.targetPlantName}
                </p>
                <p>
                  Added {treatmentAppliedSummary.addedTasksCount} routine-safe task(s) & logged to Health History
                  {treatmentAppliedSummary.updatedIntervalDays
                    ? ` · Watering adjusted to every ${treatmentAppliedSummary.updatedIntervalDays} days`
                    : ''}
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenPlanner}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1F4E3D] px-3.5 py-2 text-xs font-semibold text-[#FAF8F3]"
              >
                <CalendarCheck2 className="w-3.5 h-3.5" />
                <span>Open Planner</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => setReportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3.5 py-2.5 text-xs font-medium text-[#526057] dark:text-[#B9C5BD] min-h-[44px]"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{t('identify.reportWrong')}</span>
            </button>

            <button
              type="button"
              disabled={applyingTreatment || Boolean(treatmentAppliedSummary)}
              onClick={() => void handleApplyTreatment()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#8B4D35] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#6E3C29] min-h-[48px] disabled:opacity-60"
            >
              <Check className="w-4 h-4" />
              <span>
                {treatmentAppliedSummary
                  ? 'Treatment Plan Applied'
                  : applyingTreatment
                  ? 'Applying...'
                  : t('identify.applyTreatment')}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* Mandatory AI Estimate Disclaimer + Inline Wrong-Result Report Box */}
      {hasResultVisible && (
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[#526057] dark:text-[#B9C5BD]">
              <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {t('identify.aiDisclaimerTitle')}
                </p>
                <p>{t('identify.aiDisclaimerBody')}</p>
              </div>
            </div>
            {!reportSubmitted ? (
              <button
                type="button"
                onClick={() => setReportOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-medium min-h-[44px]"
              >
                <Flag className="w-3.5 h-3.5" />
                <span>{t('identify.reportWrong')}</span>
              </button>
            ) : (
              <span className="text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                Wrong result reported — thank you.
              </span>
            )}
          </div>

          {reportOpen && !reportSubmitted && (
            <form
              onSubmit={(e) => void handleSubmitWrongReport(e)}
              className="border-t border-[#E4DDD0] dark:border-[#2A3830] pt-3 grid sm:grid-cols-3 gap-2.5 items-end"
            >
              <div>
                <label className="block text-[11px] text-[#526057] dark:text-[#B9C5BD] mb-1">
                  What looked wrong?
                </label>
                <input
                  type="text"
                  required
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="e.g. Wrong species or healthy leaves"
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-xs min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#526057] dark:text-[#B9C5BD] mb-1">
                  Actual plant / issue (if known)
                </label>
                <input
                  type="text"
                  value={reportCorrectName}
                  onChange={(e) => setReportCorrectName(e.target.value)}
                  placeholder="Optional correction"
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-xs min-h-[44px]"
                />
              </div>
              <button
                type="submit"
                className="rounded-xl bg-[#1D2923] dark:bg-[#1F4E3D] px-4 py-2 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
              >
                Submit Report
              </button>
            </form>
          )}
        </section>
      )}

      {/* Recent Camera Scans */}
      {plantScans.length > 0 && (
        <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Recent Camera Scans
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#9BB39E]">
                Stored privately on this device for quick reference.
              </p>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {plantScans.slice(0, 6).map((scan) => {
              const linkedPlant = scan.plantId ? plants.find((pl) => pl.id === scan.plantId) : undefined;
              const scanCommon = getDisplayCommonName(
                scan.commonName,
                scan.scientificName,
                language,
              );
              return (
              <div
                key={scan.id}
                className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3 flex gap-3 items-start"
              >
                <PlantImage
                  commonName={scanCommon}
                  scientificName={scan.scientificName}
                  userPhotoUrl={
                    isUserOwnedPhotoRef(linkedPlant?.photoDataUrl)
                      ? linkedPlant?.photoDataUrl
                      : undefined
                  }
                  catalogImageUrl={
                    linkedPlant?.photoDataUrl && !isUserOwnedPhotoRef(linkedPlant.photoDataUrl)
                      ? linkedPlant.photoDataUrl
                      : undefined
                  }
                  category={linkedPlant?.plantCategory}
                  alt={scanCommon}
                  aspectClassName="aspect-square"
                  className="w-16 h-16 rounded-xl shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                      {scan.mode}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-[#1F4E3D] dark:text-[#9BB39E]">
                      {Math.round((scan.confidence || 0) * 100)}%
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                    {scan.likelyIssue || scanCommon}
                  </p>
                  <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] line-clamp-2">
                    {scan.explanation}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {scan.treatmentApplied && (
                      <span className="text-[10px] font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                        Treatment Applied
                      </span>
                    )}
                    {scan.reportedWrong && (
                      <span className="text-[10px] font-semibold text-[#C26A4A]">Reported Inaccurate</span>
                    )}
                    {scan.plantId && (
                      <button
                        type="button"
                        onClick={() => onDoneNavigate(scan.plantId)}
                        className="text-[10px] font-semibold underline text-[#1F4E3D] dark:text-[#9BB39E]"
                      >
                        Open Plant
                      </button>
                    )}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Optional Secondary Collapsible Name Lookup (Zero Manual Name Required for Camera ID) */}
      <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-4">
        <button
          type="button"
          onClick={() => setShowManualLookup((v) => !v)}
          className="w-full flex items-center justify-between text-left gap-3"
        >
          <span className="text-xs font-semibold text-[#526057] dark:text-[#B9C5BD]">
            {t('identify.manualSearchTitle')}
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[#526057] transition-transform ${showManualLookup ? 'rotate-180' : ''}`}
          />
        </button>

        {showManualLookup && (
          <div className="space-y-4 pt-2 border-t border-[#E4DDD0] dark:border-[#2A3830]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!researchingManual && manualQuery.trim().length >= 2) {
                  void handleManualCatalogLookup();
                }
              }}
              className="flex flex-wrap gap-2.5"
            >
              <div className="relative w-full sm:flex-1 sm:min-w-[220px] min-w-0">
                <Search className="w-4 h-4 text-[#6B7A71] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={manualQuery}
                  onChange={(e) => setManualQuery(e.target.value)}
                  placeholder={t('identify.manualSearchPlaceholder')}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] pl-10 pr-3.5 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={researchingManual || manualQuery.trim().length < 2}
                className="inline-flex items-center gap-2 rounded-xl bg-[#EBF0EA] dark:bg-[#223028] px-4 py-2.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px] disabled:opacity-50"
              >
                {researchingManual ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Globe className="w-4 h-4" />
                )}
                <span>{researchingManual ? t('plants.researching') : t('identify.researchOnline')}</span>
              </button>
            </form>

            {researchingManual && (
              <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-2 animate-pulse">
                <div className="h-4 w-44 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
                <div className="h-3 w-full rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsible Scan Debug Diagnostics (Last 10 Scans — Zero Image Data) */}
      <section
        data-testid="scan-diagnostics-section"
        className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-5 space-y-3"
      >
        <button
          type="button"
          onClick={() => setDebugOpen((v) => !v)}
          className="w-full flex items-center justify-between text-left gap-3 min-h-[44px]"
        >
          <span className="text-xs font-semibold text-[#526057] dark:text-[#B9C5BD]">
            {language === 'hi'
              ? 'स्कैन डायग्नोस्टिक्स (अंतिम 10 स्कैन · कोई फ़ोटो डेटा नहीं)'
              : 'Scan Debug Diagnostics (last 10 scans · no image data)'}
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[#526057] transition-transform shrink-0 ${debugOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {debugOpen && (
          <div className="space-y-3 pt-2 border-t border-[#E4DDD0] dark:border-[#2A3830]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                {language === 'hi'
                  ? 'प्रदाता, HTTP स्थिति, लेटेंसी, फ़ोटो संख्या/आकार, MIME और पार्स स्थिति।'
                  : 'Provider, HTTP status/category, latency, image count/bytes, MIME types, and parse status.'}
              </p>
              <button
                type="button"
                onClick={() => void refreshScanDiagnostics()}
                disabled={debugLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DED7C6] dark:border-[#2A3830] px-2.5 py-1.5 text-[11px] font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-h-[36px] shrink-0"
              >
                <RefreshCw className={`w-3 h-3 ${debugLoading ? 'animate-spin' : ''}`} />
                <span>{language === 'hi' ? 'ताज़ा करें' : 'Refresh'}</span>
              </button>
            </div>

            {scanDiagnostics.length === 0 ? (
              <p className="text-xs text-[#6B7A71] dark:text-[#9BB39E]">
                {language === 'hi'
                  ? 'अभी तक कोई स्कैन डायग्नोस्टिक लॉग नहीं है।'
                  : 'No scan diagnostics recorded in this session yet.'}
              </p>
            ) : (
              <div className="space-y-2">
                {scanDiagnostics.slice(0, 10).map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3 text-[11px] font-mono-tabular space-y-1 break-words"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                        {entry.providerUsed}
                        {entry.fallbackUsed ? ' (fallback)' : ''} · {entry.httpStatusOrCategory}
                      </span>
                      <span className="text-[#526057] dark:text-[#9BB39E]">
                        {entry.latencyMs}ms · parse:{entry.parsePassed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[#526057] dark:text-[#B9C5BD]">
                      <span>imgs:{entry.imageCount}</span>
                      <span>bytes:{entry.totalBytes}</span>
                      <span>mime:{entry.mimeTypes.join(',') || 'n/a'}</span>
                      <span>matches:{entry.candidateCount}</span>
                      <span>top:{Math.round(entry.topScore * 100)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
