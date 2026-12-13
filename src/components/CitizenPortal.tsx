import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  HeartPulse,
  History,
  LocateFixed,
  Mic,
  MicOff,
  Navigation,
  Phone,
  PhoneOff,
  Pill,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase';
import { CitizenCareTruthPanel } from './CitizenCareTruthPanel';
import { CareTruthStatusBadge, formatCareTruthAge } from './CareTruthBadge';
import { evaluateRequestPriority, EMERGENCY_WARNING_TEXT } from '../lib/priorityEngine';
import {
  canonicalizeDistrict,
  detectLanguageFromScript,
  detectLanguageFromText,
  type ExtractedRequestDraft,
} from '../lib/requestExtraction';
import { cleanTextForSpeech, parseVoiceCommand } from '../lib/voiceCommands';
import {
  COMMON_ESSENTIAL_MEDICINE_NEEDS,
  EMERGENCY_HELPLINES,
  getSafeInterimCareTips,
} from '../lib/firstAidSupport';
import type {
  AgentStepRecord,
  AppMode,
  CareTruthFacilityView,
  CareTruthFallbackResponse,
  HealthcareRequestRecord,
  NearbyFacility,
  NotificationRecordItem,
  RequestUpdateRecord,
  StatusCheckSnapshot,
  SupportedLanguage,
  VoiceProviderInfo,
} from '../types';

interface CitizenPortalProps {
  mode: AppMode;
  language: SupportedLanguage;
  onLanguageChange?: (lang: SupportedLanguage) => void;
  onNavigateGuidance: () => void;
  initialTrackCode?: string;
}

interface ChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  timestamp?: string;
  agentSteps?: AgentStepRecord[];
  facilities?: NearbyFacility[];
  careTruthFacilities?: CareTruthFacilityView[];
  careTruthServiceCode?: string | null;
  careTruthFallback?: CareTruthFallbackResponse | null;
  statusSnapshot?: StatusCheckSnapshot | null;
  facilityMeta?: {
    query: string;
    resolvedLabel: string;
    providerUsed: string;
    operationalCaveat: string;
  } | null;
}

interface SavedHistoryEntry {
  referenceCode: string;
  reportedConcern: string;
  district: string;
  priority: string;
  isDemo: boolean;
  createdAt: string;
  transcript: string;
}

interface TrackedPayload {
  request: {
    referenceCode: string;
    isDemo: boolean;
    status: string;
    suggestedPriority: string;
    reviewedPriority: string | null;
    priorityExplanation: string;
    district: string;
    shelterInfo: string;
    reportedConcern: string;
    warningSigns: string[];
    vulnerabilities: string[];
    affectedCount: number;
    preferredLanguage: string;
    contactMasked: string;
    voiceTranscript?: string;
    voiceProvider?: string;
    assignedWorkerName: string;
    createdAt: string;
    updatedAt: string;
  };
  updates: RequestUpdateRecord[];
  notifications: NotificationRecordItem[];
}

const SESSION_STORAGE_KEY = 'arogyarelay_active_session_v1';
const HISTORY_STORAGE_KEY = 'arogyarelay_request_history_v1';

const GREETINGS: Record<SupportedLanguage, string> = {
  en: 'Namaskara. I am ArogyaRelay AI. Do you or anyone in your family need medical assistance right now? You can speak or type in your preferred language.',
  kn: 'ನಮಸ್ಕಾರ. ನಾನು ಆರೋಗ್ಯರಿಲೇ ಎಐ. ನಿಮಗೆ ಅಥವಾ ನಿಮ್ಮ ಕುಟುಂಬದ ಯಾರಿಗಾದರೂ ಈಗ ವೈದ್ಯಕೀಯ ಸಹಾಯ ಬೇಕಾಗಿದೆಯೇ? ನೀವು ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡಬಹುದು ಅಥವಾ ಟೈಪ್ ಮಾಡಬಹುದು.',
  hi: 'नमस्कार। मैं आरोग्यरिले एआई हूँ। क्या आपको या आपके परिवार में किसी को अभी चिकित्सा सहायता की आवश्यकता है? आप बोल सकते हैं या टाइप कर सकते हैं।',
};

const DISTRICTS = [
  'Kodagu',
  'Dakshina Kannada',
  'Udupi',
  'Uttara Kannada',
  'Belagavi',
  'Shivamogga',
  'Chikkamagaluru',
  'Mysuru',
  'Bengaluru',
  'Wayanad',
  'Ernakulam',
  'Chennai',
  'Unspecified',
];

const AGE_GROUPS = [
  'Not specified',
  'Infant / Under 5',
  'Child (5–17)',
  'Adult (18–64)',
  'Elderly (65+)',
  'Mixed family ages',
];

const WARNING_SIGN_OPTIONS = [
  'Severe difficulty breathing',
  'Unconsciousness / unresponsiveness',
  'Severe bleeding',
  'Acute chest pain',
  'High fever or persistent vomiting',
  'Obstetric emergency',
  'Snakebite or poisoning',
];

const VULNERABILITY_OPTIONS = [
  'Elderly person (65+)',
  'Infant or young child (<5)',
  'Pregnant or lactating woman',
  'Chronic condition / ongoing medication',
  'Person with disability or limited mobility',
];

const QUICK_DEMO_EXAMPLES: Array<{ label: string; text: string }> = [
  {
    label: 'Breathing Emergency',
    text: 'My elderly mother in Belagavi school relief camp is having severe difficulty breathing right now.',
  },
  {
    label: 'Flood-Displaced Family',
    text: 'Floodwater entered our street in Kodagu. 5 family members moved to the community hall and two children have high fever and diarrhea.',
  },
  {
    label: 'Insulin Depletion',
    text: 'My 74-year-old grandfather in Dakshina Kannada ran out of insulin during flooding and cannot walk.',
  },
  {
    label: 'Find Hospital (Madikeri)',
    text: 'Where is the nearest hospital? I am in Madikeri, Kodagu.',
  },
  {
    label: 'Find Pharmacy (Belagavi)',
    text: 'Find a nearby pharmacy in Belagavi where we can get insulin.',
  },
  {
    label: 'Nearest Hospitals (My Location)',
    text: 'Find nearby hospitals near my current location.',
  },
  {
    label: 'Check My Status',
    text: 'What is my request status? Has anyone reviewed it or is it still pending?',
  },
  {
    label: 'Check Maternity Availability',
    text: 'Is maternity service available at the nearest hospital?',
  },
  {
    label: 'Check Oxygen Availability',
    text: 'Is oxygen available at the nearby hospital?',
  },
];

const EMPTY_DRAFT = (lang: SupportedLanguage): ExtractedRequestDraft => ({
  personName: '',
  ageGroup: 'Not specified',
  locationText: '',
  district: 'Unspecified',
  shelterInfo: '',
  reportedConcern: '',
  warningSigns: [],
  vulnerabilities: [],
  medicationNeeds: [],
  affectedCount: 1,
  preferredLanguage: lang,
  contactDetails: '',
});

function loadSavedHistory(): SavedHistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSavedSession(lang: SupportedLanguage): {
  messages: ChatMessage[];
  draft: ExtractedRequestDraft;
  prescriptionNotes: string;
} {
  const fallback = {
    messages: [{ id: 'greeting-0', role: 'assistant' as const, text: GREETINGS[lang], timestamp: new Date().toISOString() }],
    draft: EMPTY_DRAFT(lang),
    prescriptionNotes: '',
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as {
      messages?: ChatMessage[];
      draft?: Partial<ExtractedRequestDraft>;
      prescriptionNotes?: string;
    };
    const validMsgs =
      Array.isArray(parsed.messages) && parsed.messages.length > 0
        ? parsed.messages
        : fallback.messages;
    return {
      messages: validMsgs,
      draft: { ...EMPTY_DRAFT(lang), ...(parsed.draft ?? {}), medicationNeeds: parsed.draft?.medicationNeeds ?? [] },
      prescriptionNotes: typeof parsed.prescriptionNotes === 'string' ? parsed.prescriptionNotes : '',
    };
  } catch {
    return fallback;
  }
}

export function CitizenPortal({
  mode,
  language,
  onLanguageChange,
  onNavigateGuidance,
  initialTrackCode = '',
}: CitizenPortalProps) {
  const [activeTab, setActiveTab] = useState<'voice' | 'caretruth' | 'form' | 'track'>(
    initialTrackCode ? 'track' : 'voice',
  );
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Voice provider & live 1-to-1 call state
  const [providerInfo, setProviderInfo] = useState<VoiceProviderInfo | null>(null);
  const [activeVoiceProvider, setActiveVoiceProvider] = useState<string>('text');
  const [providerNotice, setProviderNotice] = useState<string>('');
  const [liveCallActive, setLiveCallActive] = useState(false);
  const [liveCallPhase, setLiveCallPhase] = useState<'idle' | 'speaking' | 'listening' | 'thinking'>('idle');
  const [liveCallMuted, setLiveCallMuted] = useState(false);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(true);
  const [autoDetectLanguage, setAutoDetectLanguage] = useState(true);
  const [liveTranscriptPreview, setLiveTranscriptPreview] = useState('');
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);

  // Conversational & session state (persisted locally so voice history survives refreshes)
  const initialSessionRef = useRef(loadSavedSession(language));
  const [messages, setMessages] = useState<ChatMessage[]>(initialSessionRef.current.messages);
  const [chatInput, setChatInput] = useState('');
  const [sendingTurn, setSendingTurn] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [emergencyBanner, setEmergencyBanner] = useState<string | null>(null);
  const [readyForConfirm, setReadyForConfirm] = useState(false);

  // Structured intake draft (shared between Voice and Text Form so context is never lost!)
  const [draft, setDraft] = useState<ExtractedRequestDraft>(initialSessionRef.current.draft);
  const [prescriptionNotes, setPrescriptionNotes] = useState<string>(
    initialSessionRef.current.prescriptionNotes,
  );
  const [requestHistory, setRequestHistory] = useState<SavedHistoryEntry[]>(() => loadSavedHistory());
  const [contactConsent, setContactConsent] = useState(false);
  const [voiceConsent, setVoiceConsent] = useState(true);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsResolvedLabel, setGpsResolvedLabel] = useState<string>('');
  const [gpsStatus, setGpsStatus] = useState<string>('');
  const [locatingGps, setLocatingGps] = useState(false);
  const gpsCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const gpsDeclinedRef = useRef<boolean>(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    request: HealthcareRequestRecord;
    emergencyWarning: string | null;
  } | null>(null);
  const [chatSubmittedBanner, setChatSubmittedBanner] = useState<{
    request: HealthcareRequestRecord;
    emergencyWarning: string | null;
  } | null>(null);

  // Tracking state
  const [trackCode, setTrackCode] = useState(
    initialTrackCode || loadSavedHistory()[0]?.referenceCode || '',
  );
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [tracked, setTracked] = useState<TrackedPayload | null>(null);
  const lastSubmittedCodeRef = useRef<string>(
    initialTrackCode || loadSavedHistory()[0]?.referenceCode || '',
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const voiceInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const voiceBaseTextRef = useRef<string>('');
  const inputProviderRef = useRef<string>('text');
  const liveTranscriptSeenRef = useRef<boolean>(false);

  // Mutable refs for hands-free live 1-to-1 call loop (prevents stale closures)
  const messagesRef = useRef<ChatMessage[]>(messages);
  const languageRef = useRef<SupportedLanguage>(language);
  const draftRef = useRef<ExtractedRequestDraft>(draft);
  const liveCallActiveRef = useRef<boolean>(liveCallActive);
  const liveCallMutedRef = useRef<boolean>(liveCallMuted);
  const liveCallPhaseRef = useRef<'idle' | 'speaking' | 'listening' | 'thinking'>(liveCallPhase);
  const autoSpeakRef = useRef<boolean>(autoSpeakReplies);
  const autoDetectLangRef = useRef<boolean>(autoDetectLanguage);
  const readyForConfirmRef = useRef<boolean>(readyForConfirm);
  const sendingTurnRef = useRef<boolean>(sendingTurn);
  const serverTtsCooldownUntilRef = useRef<number>(0);
  const turnDispatchedRef = useRef<boolean>(false);
  const latestSpokenRef = useRef<string>('');
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speakSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ttsDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postTtsListenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speechVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const speakTokenRef = useRef<number>(0);
  const recSessionIdRef = useRef<number>(0);
  const consecutiveRecErrorsRef = useRef<number>(0);
  const playerRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef<boolean>(false);
  const cloudVoiceBrokenRef = useRef<boolean>(false);
  const ttsWatchdogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  useEffect(() => {
    liveCallActiveRef.current = liveCallActive;
  }, [liveCallActive]);
  useEffect(() => {
    liveCallMutedRef.current = liveCallMuted;
  }, [liveCallMuted]);
  useEffect(() => {
    liveCallPhaseRef.current = liveCallPhase;
  }, [liveCallPhase]);
  useEffect(() => {
    autoSpeakRef.current = autoSpeakReplies;
  }, [autoSpeakReplies]);
  useEffect(() => {
    autoDetectLangRef.current = autoDetectLanguage;
  }, [autoDetectLanguage]);
  useEffect(() => {
    readyForConfirmRef.current = readyForConfirm;
  }, [readyForConfirm]);
  useEffect(() => {
    sendingTurnRef.current = sendingTurn;
  }, [sendingTurn]);

  // Persist active conversation + draft in localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ messages, draft, prescriptionNotes }),
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [messages, draft, prescriptionNotes]);

  // Auto-scroll conversation transcript to newest turn or live speech preview
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sendingTurn, liveTranscriptPreview, isRecording]);

  // Preload browser speech synthesis voices (Chromium/Edge populates Natural voices asynchronously)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const syncVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) {
        speechVoicesRef.current = list;
      }
    };
    syncVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', syncVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', syncVoices);
    };
  }, []);

  // Clean up mic/TTS timers on unmount
  useEffect(() => {
    return () => {
      recSessionIdRef.current += 1;
      speakTokenRef.current += 1;
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      if (speakSafetyTimerRef.current) clearTimeout(speakSafetyTimerRef.current);
      if (ttsDelayTimerRef.current) clearTimeout(ttsDelayTimerRef.current);
      if (liveRestartTimerRef.current) clearTimeout(liveRestartTimerRef.current);
      if (postTtsListenTimerRef.current) clearTimeout(postTtsListenTimerRef.current);
      if (ttsWatchdogTimerRef.current) clearTimeout(ttsWatchdogTimerRef.current);
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
      }
      activeUtteranceRef.current = null;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Automatically query browser/OS location services on mount (silent if already granted or clean OS prompt)
  useEffect(() => {
    void detectAndPopulateLocation({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load real voice provider capabilities from backend
  useEffect(() => {
    fetch('/api/voice/providers')
      .then((r) => r.json())
      .then((data: VoiceProviderInfo) => {
        setProviderInfo(data);
        setActiveVoiceProvider(data.recommendedActiveProvider);
      })
      .catch(() => {
        setActiveVoiceProvider('text');
      });
  }, []);

  // Update greeting if user changes language before starting conversation
  useEffect(() => {
    setDraft((prev) => ({ ...prev, preferredLanguage: language }));
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id === 'greeting-0') {
        return [{ id: 'greeting-0', role: 'assistant', text: GREETINGS[language] }];
      }
      return prev;
    });
  }, [language]);

  // Live deterministic priority preview (instant, never delayed)
  const livePriorityPreview = evaluateRequestPriority({
    reportedConcern: draft.reportedConcern,
    warningSigns: draft.warningSigns,
    vulnerabilities: draft.vulnerabilities,
    affectedCount: draft.affectedCount,
    ageGroup: draft.ageGroup,
  });

  function unlockAudioPlayback() {
    try {
      if (typeof Audio !== 'undefined') {
        if (!playerRef.current) {
          playerRef.current = new Audio();
        }
        if (!audioUnlockedRef.current) {
          const el = playerRef.current;
          el.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
          el.volume = 1;
          el.muted = false;
          void el
            .play()
            .then(() => {
              audioUnlockedRef.current = true;
            })
            .catch(() => {
              // ignore silent unlock rejections outside direct gestures
            });
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      }
    } catch {
      // ignore
    }
  }

  function pickSpeechVoice(
    targetLang: SupportedLanguage,
    preferLocalOnly = false,
  ): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    const pool = voices.length > 0 ? voices : speechVoicesRef.current;
    if (!pool.length) return null;
    const exactLocale = targetLang === 'kn' ? 'kn-IN' : targetLang === 'hi' ? 'hi-IN' : 'en-IN';
    const prefix = targetLang === 'kn' ? 'kn' : targetLang === 'hi' ? 'hi' : 'en';
    const isNatural = (v: SpeechSynthesisVoice) =>
      /(natural|online|neural|google|wavenet)/i.test(v.name);

    if (preferLocalOnly || cloudVoiceBrokenRef.current) {
      return (
        pool.find((v) => v.lang.toLowerCase().startsWith(prefix) && v.localService) ||
        pool.find((v) => v.localService) ||
        null
      );
    }

    return (
      pool.find((v) => v.lang.toLowerCase() === exactLocale.toLowerCase() && isNatural(v)) ||
      pool.find((v) => v.lang.toLowerCase() === exactLocale.toLowerCase()) ||
      pool.find((v) => v.lang.toLowerCase().startsWith(prefix) && isNatural(v)) ||
      pool.find((v) => v.lang.toLowerCase().startsWith(prefix)) ||
      null
    );
  }

  function scheduleLiveListeningAfterSpeech(delayMs = 380) {
    if (postTtsListenTimerRef.current) {
      clearTimeout(postTtsListenTimerRef.current);
      postTtsListenTimerRef.current = null;
    }
    postTtsListenTimerRef.current = setTimeout(() => {
      postTtsListenTimerRef.current = null;
      if (liveCallActiveRef.current && !liveCallMutedRef.current && !sendingTurnRef.current) {
        startLiveListeningCycle();
      } else if (liveCallActiveRef.current) {
        setLiveCallPhase('idle');
      }
    }, delayMs);
  }

  function stopListeningOnly(preservePreview = false) {
    // Invalidate any pending onresult/onerror/onend callbacks from prior recognizers immediately
    recSessionIdRef.current += 1;
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (liveRestartTimerRef.current) {
      clearTimeout(liveRestartTimerRef.current);
      liveRestartTimerRef.current = null;
    }
    if (postTtsListenTimerRef.current) {
      clearTimeout(postTtsListenTimerRef.current);
      postTtsListenTimerRef.current = null;
    }
    if (speechRecRef.current) {
      const oldRec = speechRecRef.current as {
        onresult?: unknown;
        onerror?: unknown;
        onend?: unknown;
        stop: () => void;
      };
      oldRec.onresult = null;
      oldRec.onerror = null;
      oldRec.onend = null;
      speechRecRef.current = null;
      try {
        oldRec.stop();
      } catch {
        // ignore already stopped
      }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    setIsRecording(false);
    if (!preservePreview) {
      setLiveTranscriptPreview('');
    }
  }

  function stopSpeaking() {
    speakTokenRef.current += 1;
    if (ttsDelayTimerRef.current) {
      clearTimeout(ttsDelayTimerRef.current);
      ttsDelayTimerRef.current = null;
    }
    if (ttsWatchdogTimerRef.current) {
      clearTimeout(ttsWatchdogTimerRef.current);
      ttsWatchdogTimerRef.current = null;
    }
    if (speakSafetyTimerRef.current) {
      clearTimeout(speakSafetyTimerRef.current);
      speakSafetyTimerRef.current = null;
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    activeUtteranceRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }

  async function speakText(
    text: string,
    options?: { onFinished?: () => void; langOverride?: SupportedLanguage },
  ) {
    const hadBrowserSpeech =
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      (window.speechSynthesis.speaking || window.speechSynthesis.pending);

    stopSpeaking();
    const cleanText = cleanTextForSpeech(text);
    if (!cleanText) {
      options?.onFinished?.();
      return;
    }

    const mySpeakToken = ++speakTokenRef.current;
    const effectiveLang =
      options?.langOverride || detectLanguageFromScript(cleanText) || languageRef.current;

    let finishedCalled = false;
    const finishSpeaking = () => {
      if (finishedCalled) return;
      finishedCalled = true;
      activeUtteranceRef.current = null;
      if (ttsWatchdogTimerRef.current) {
        clearTimeout(ttsWatchdogTimerRef.current);
        ttsWatchdogTimerRef.current = null;
      }
      if (speakSafetyTimerRef.current) {
        clearTimeout(speakSafetyTimerRef.current);
        speakSafetyTimerRef.current = null;
      }
      setIsSpeaking(false);
      options?.onFinished?.();
    };

    setIsSpeaking(true);
    if (liveCallActiveRef.current) {
      setLiveCallPhase('speaking');
    }

    if (Date.now() >= serverTtsCooldownUntilRef.current) {
      try {
        const resp = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: cleanText, language: effectiveLang }),
        });
        if (speakTokenRef.current !== mySpeakToken) return;
        if (resp.ok) {
          const data = (await resp.json()) as {
            audioBase64?: string;
            mimeType?: string;
            providerUsed?: string;
            fallbackToBrowser?: boolean;
          };
          if (speakTokenRef.current !== mySpeakToken) return;
          if (!data.fallbackToBrowser && data.audioBase64 && data.mimeType) {
            setActiveVoiceProvider(data.providerUsed || 'local_sapi');
            const audio = playerRef.current || new Audio();
            playerRef.current = audio;
            activeAudioRef.current = audio;
            audio.onended = finishSpeaking;
            audio.onerror = finishSpeaking;
            audio.volume = 1;
            audio.muted = false;
            audio.src = `data:${data.mimeType};base64,${data.audioBase64}`;
            try {
              await audio.play();
              audioUnlockedRef.current = true;
              return;
            } catch (playErr) {
              const name = playErr instanceof Error ? playErr.name : '';
              if (name === 'NotAllowedError') {
                setProviderNotice(
                  'Browser paused automatic audio playback — tap "Listen" or "Replay Last Reply" to enable sound.',
                );
                finishSpeaking();
                return;
              }
            }
          }
        } else if (resp.status >= 500) {
          serverTtsCooldownUntilRef.current = Date.now() + 30_000;
        }
      } catch {
        serverTtsCooldownUntilRef.current = Date.now() + 15_000;
      }
    }

    if (speakTokenRef.current !== mySpeakToken) return;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const launchBrowserUtterance = (preferLocalOnly: boolean) => {
        if (speakTokenRef.current !== mySpeakToken || finishedCalled) return;
        try {
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
        } catch {
          // ignore resume errors
        }

        let started = false;
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = effectiveLang === 'kn' ? 'kn-IN' : effectiveLang === 'hi' ? 'hi-IN' : 'en-IN';
        const voice = pickSpeechVoice(effectiveLang, preferLocalOnly);
        if (voice) utter.voice = voice;
        utter.rate = 0.98;
        utter.volume = 1;
        utter.pitch = 1;
        activeUtteranceRef.current = utter;

        const retryLocalIfCloudSilent = (errCode?: string) => {
          if (ttsWatchdogTimerRef.current) {
            clearTimeout(ttsWatchdogTimerRef.current);
            ttsWatchdogTimerRef.current = null;
          }
          if (speakTokenRef.current !== mySpeakToken || finishedCalled) return;
          if (errCode === 'not-allowed') {
            setProviderNotice(
              'Browser blocked audio playback — tap "Listen" or "Replay Last Reply" to unmute sound.',
            );
            finishSpeaking();
            return;
          }
          if (!preferLocalOnly && !started) {
            cloudVoiceBrokenRef.current = true;
            window.speechSynthesis.cancel();
            setTimeout(() => launchBrowserUtterance(true), 60);
            return;
          }
          finishSpeaking();
        };

        utter.onstart = () => {
          started = true;
          if (ttsWatchdogTimerRef.current) {
            clearTimeout(ttsWatchdogTimerRef.current);
            ttsWatchdogTimerRef.current = null;
          }
        };
        utter.onend = finishSpeaking;
        utter.onerror = (evt) => {
          const errName = (evt as unknown as { error?: string })?.error;
          retryLocalIfCloudSilent(errName);
        };

        if (!preferLocalOnly) {
          ttsWatchdogTimerRef.current = setTimeout(() => {
            if (!started && speakTokenRef.current === mySpeakToken && !finishedCalled) {
              retryLocalIfCloudSilent('timeout');
            }
          }, 1150);
        }

        if (speakSafetyTimerRef.current) clearTimeout(speakSafetyTimerRef.current);
        const estimatedMs = Math.max(4500, Math.min(35000, cleanText.length * 115));
        speakSafetyTimerRef.current = setTimeout(finishSpeaking, estimatedMs);
        window.speechSynthesis.speak(utter);
      };

      if (hadBrowserSpeech) {
        ttsDelayTimerRef.current = setTimeout(() => launchBrowserUtterance(false), 75);
      } else {
        launchBrowserUtterance(false);
      }
    } else {
      finishSpeaking();
    }
  }

  function endLiveVoiceCall(silent = false) {
    liveCallActiveRef.current = false;
    setLiveCallActive(false);
    setLiveCallMuted(false);
    liveCallMutedRef.current = false;
    setLiveCallPhase('idle');
    stopListeningOnly();
    stopSpeaking();
    if (!silent) {
      const bye =
        languageRef.current === 'hi'
          ? 'वॉइस कॉल समाप्त हो गई है। आपकी बातचीत और विवरण यहाँ सुरक्षित हैं।'
          : languageRef.current === 'kn'
            ? 'ಧ್ವನಿ ಕರೆ ಮುಗಿದಿದೆ. ನಿಮ್ಮ ಸಂಭಾಷಣೆ ಮತ್ತು ವಿವರಗಳು ಇಲ್ಲಿ ಸುರಕ್ಷಿತವಾಗಿವೆ.'
            : 'Voice call ended. Your conversation history and form details remain saved here.';
      void speakText(bye);
    }
  }

  function interruptAndListen() {
    if (!liveCallActiveRef.current) return;
    stopSpeaking();
    consecutiveRecErrorsRef.current = 0;
    liveCallMutedRef.current = false;
    setLiveCallMuted(false);
    startLiveListeningCycle();
  }

  function startLiveVoiceCall() {
    unlockAudioPlayback();
    setProviderNotice('');
    consecutiveRecErrorsRef.current = 0;
    setAutoSpeakReplies(true);
    autoSpeakRef.current = true;
    liveCallActiveRef.current = true;
    setLiveCallActive(true);
    setLiveCallMuted(false);
    liveCallMutedRef.current = false;
    stopListeningOnly();

    const currentMsgs = messagesRef.current;
    const lastAssistant =
      [...currentMsgs].reverse().find((m) => m.role === 'assistant')?.text ||
      GREETINGS[languageRef.current];

    void speakText(lastAssistant, {
      onFinished: () => {
        if (liveCallActiveRef.current && !liveCallMutedRef.current) {
          scheduleLiveListeningAfterSpeech(380);
        }
      },
    });
  }

  function handleSpokenCommandOrAutoSend(
    rawSpoken: string,
    isFinalSegment: boolean,
    isLiveCall: boolean,
  ) {
    const combined = combineWithBaseText(voiceBaseTextRef.current, rawSpoken);
    latestSpokenRef.current = combined;
    setLiveTranscriptPreview(combined);
    setChatInput(combined);

    if (autoDetectLangRef.current) {
      const detected = detectLanguageFromText(combined);
      const wordCount = combined.trim().split(/\s+/).length;
      if (detected && detected !== languageRef.current && (isFinalSegment || wordCount >= 2)) {
        languageRef.current = detected;
        onLanguageChange?.(detected);
      }
    }

    const parsedCmd = parseVoiceCommand(combined);

    if (parsedCmd.action === 'end_call') {
      turnDispatchedRef.current = true;
      setChatInput('');
      setLiveTranscriptPreview('');
      latestSpokenRef.current = '';
      endLiveVoiceCall(false);
      return;
    }

    if (parsedCmd.action === 'repeat') {
      turnDispatchedRef.current = true;
      setChatInput('');
      setLiveTranscriptPreview('');
      latestSpokenRef.current = '';
      stopListeningOnly();
      const lastAssistant =
        [...messagesRef.current].reverse().find((m) => m.role === 'assistant')?.text ||
        GREETINGS[languageRef.current];
      void speakText(lastAssistant, {
        onFinished: () => {
          if (liveCallActiveRef.current && !liveCallMutedRef.current) {
            scheduleLiveListeningAfterSpeech(380);
          }
        },
      });
      return;
    }

    const d = draftRef.current;
    const readyToAutoSubmit =
      readyForConfirmRef.current &&
      d.reportedConcern.trim().length >= 4 &&
      d.locationText.trim().length >= 2;

    if (parsedCmd.action === 'submit' || (parsedCmd.action === 'confirm_yes' && readyToAutoSubmit)) {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      const executeVoiceSubmit = () => {
        if (turnDispatchedRef.current) return;
        turnDispatchedRef.current = true;
        stopListeningOnly();
        setChatInput('');
        setLiveTranscriptPreview('');
        latestSpokenRef.current = '';

        const latestDraft = draftRef.current;
        if (
          latestDraft.reportedConcern.trim().length >= 4 &&
          latestDraft.locationText.trim().length >= 2
        ) {
          const userAck: ChatMessage = {
            id: `user-${Date.now()}`,
            role: 'user',
            text: combined.trim(),
            timestamp: new Date().toISOString(),
          };
          setMessages((prev) => {
            const updated = [...prev, userAck];
            messagesRef.current = updated;
            return updated;
          });
          void handleConfirmSubmit(undefined, { stayInChat: true });
        } else {
          const missingMsg =
            languageRef.current === 'hi'
              ? 'सबमिट करने से पहले कृपया अपनी स्वास्थ्य समस्या और स्थान या जिला बताएं।'
              : languageRef.current === 'kn'
                ? 'ಸಲ್ಲಿಸುವ ಮೊದಲು ದಯವಿಟ್ಟು ನಿಮ್ಮ ಆರೋಗ್ಯ ಸಮಸ್ಯೆ ಮತ್ತು ಸ್ಥಳ ಅಥವಾ ಜಿಲ್ಲೆಯನ್ನು ತಿಳಿಸಿ.'
                : 'Before submitting, please tell me your medical concern and your current location or district.';
          setMessages((prev) => {
            const updated: ChatMessage[] = [
              ...prev,
              {
                id: `assistant-${Date.now()}`,
                role: 'assistant',
                text: missingMsg,
                timestamp: new Date().toISOString(),
              },
            ];
            messagesRef.current = updated;
            return updated;
          });
          void speakText(missingMsg, {
            onFinished: () => {
              if (liveCallActiveRef.current && !liveCallMutedRef.current) {
                scheduleLiveListeningAfterSpeech(380);
              }
            },
          });
        }
      };

      if (isFinalSegment) {
        executeVoiceSubmit();
      } else {
        silenceTimerRef.current = setTimeout(executeVoiceSubmit, 650);
      }
      return;
    }

    if (parsedCmd.action === 'send') {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      const dispatchSend = () => {
        if (turnDispatchedRef.current) return;
        const payload = parsedCmd.cleanText || voiceBaseTextRef.current;
        if (!payload.trim()) return;
        turnDispatchedRef.current = true;
        stopListeningOnly();
        setLiveTranscriptPreview('');
        latestSpokenRef.current = '';
        void sendConversationMessage(payload.trim(), 'browser_speech', {
          autoResumeLiveCall: isLiveCall,
        });
      };

      if (isFinalSegment) {
        dispatchSend();
      } else {
        silenceTimerRef.current = setTimeout(dispatchSend, 450);
      }
      return;
    }

    // Auto-send cleanly after a natural pause in BOTH Live Call and single-turn Speak mode
    if (combined.trim() && (isLiveCall || !voiceBaseTextRef.current)) {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      const pauseMs = isLiveCall ? 1300 : isFinalSegment ? 1100 : 1650;
      silenceTimerRef.current = setTimeout(() => {
        const payload = latestSpokenRef.current.trim();
        if (!turnDispatchedRef.current && payload && (!isLiveCall || (liveCallActiveRef.current && !liveCallMutedRef.current))) {
          turnDispatchedRef.current = true;
          stopListeningOnly();
          setLiveTranscriptPreview('');
          latestSpokenRef.current = '';
          void sendConversationMessage(payload, 'browser_speech', {
            autoResumeLiveCall: isLiveCall,
          });
        }
      }, pauseMs);
    }
  }

  function startLiveListeningCycle() {
    if (!liveCallActiveRef.current || liveCallMutedRef.current || sendingTurnRef.current) return;
    stopListeningOnly();
    turnDispatchedRef.current = false;
    latestSpokenRef.current = '';
    voiceBaseTextRef.current = '';
    liveTranscriptSeenRef.current = false;
    setLiveCallPhase('listening');

    const started = startBrowserSpeechRecognition(true, true);
    if (started) {
      setIsRecording(true);
    } else {
      liveCallActiveRef.current = false;
      setLiveCallActive(false);
      setLiveCallPhase('idle');
      setProviderNotice(
        'Live speech recognition is unavailable in this browser. Please use the Speak button or type below.',
      );
    }
  }

  async function sendConversationMessage(
    textToSend: string,
    providerTag?: string,
    options?: { autoResumeLiveCall?: boolean },
  ) {
    const clean = textToSend.trim();
    if (!clean || sendingTurnRef.current) return;

    const detectedLang = autoDetectLangRef.current ? detectLanguageFromText(clean) : null;
    const activeLang = detectedLang || languageRef.current;
    if (detectedLang && detectedLang !== languageRef.current) {
      languageRef.current = detectedLang;
      onLanguageChange?.(detectedLang);
    }

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...messagesRef.current, userMsg];
    messagesRef.current = nextHistory;
    setMessages(nextHistory);
    setChatInput('');
    voiceBaseTextRef.current = '';
    latestSpokenRef.current = '';

    // Check if the citizen is directly confirming or commanding submission via typed/spoken chat
    const directCmd = parseVoiceCommand(clean);
    const prevAssistantMsg =
      [...messagesRef.current]
        .slice(0, -1)
        .reverse()
        .find((m) => m.role === 'assistant')?.text ?? '';
    const assistantAskedToConfirm =
      /(?:submit|confirm|report\s+it|ready\s+to\s+(?:submit|log|send)|सबमिट|दर्ज|ಸಲ್ಲಿಸ)/i.test(
        prevAssistantMsg,
      );
    const curDraft = draftRef.current;
    const canSubmitDraftNow =
      curDraft.reportedConcern.trim().length >= 4 &&
      curDraft.locationText.trim().length >= 2;

    if (
      directCmd.action === 'submit' ||
      (directCmd.action === 'confirm_yes' && (readyForConfirmRef.current || assistantAskedToConfirm))
    ) {
      if (canSubmitDraftNow) {
        await handleConfirmSubmit(undefined, { stayInChat: true });
        return;
      }
    }

    sendingTurnRef.current = true;
    setSendingTurn(true);
    setSubmitError(null);
    if (liveCallActiveRef.current) {
      setLiveCallPhase('thinking');
    }

    if (providerTag) setActiveVoiceProvider(providerTag);

    let activeCoords = gpsCoordsRef.current;
    if (
      !activeCoords &&
      !gpsDeclinedRef.current &&
      /(hospital|clinic|pharmacy|medical store|chemist|nearby|nearest|near me|around me|maternity|delivery|oxygen|ambulance|blood|laboratory|lab|available|availability|अस्पताल|ऑक्सीजन|प्रसूति|ಆಸ್ಪತ್ರೆ|ಆಕ್ಸಿಜನ್|ಹೆರಿಗೆ)/i.test(
        clean,
      )
    ) {
      activeCoords = await detectAndPopulateLocation({ silent: true });
    }

    try {
      const resp = await fetch('/api/voice/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: activeLang,
          mode,
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
          userCoords: activeCoords,
          currentDraft: {
            locationText: draftRef.current.locationText,
            district: draftRef.current.district,
          },
          recentReferenceCode:
            lastSubmittedCodeRef.current || requestHistory[0]?.referenceCode || trackCode || '',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not process message.');
      }

      if (
        data.shouldAutoSubmit &&
        ((data.extractedDraft?.reportedConcern || draftRef.current.reportedConcern).trim().length >= 4) &&
        ((data.extractedDraft?.locationText || draftRef.current.locationText).trim().length >= 2)
      ) {
        if (data.extractedDraft) {
          draftRef.current = { ...draftRef.current, ...data.extractedDraft };
          setDraft(draftRef.current);
        }
        sendingTurnRef.current = false;
        setSendingTurn(false);
        await handleConfirmSubmit(undefined, { stayInChat: true });
        return;
      }

      const assistantMsg: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        text: data.reply,
        timestamp: new Date().toISOString(),
        agentSteps: Array.isArray(data.agentSteps) ? data.agentSteps : undefined,
        facilities: Array.isArray(data.facilities) ? data.facilities : undefined,
        careTruthFacilities: Array.isArray(data.careTruthFacilities)
          ? data.careTruthFacilities
          : undefined,
        careTruthServiceCode: data.careTruthServiceCode || null,
        careTruthFallback: data.careTruthFallback || null,
        statusSnapshot: data.statusSnapshot || null,
        facilityMeta: data.facilitySearchMeta || null,
      };
      setMessages((prev) => {
        const updated = [...prev, assistantMsg];
        messagesRef.current = updated;
        return updated;
      });

      if (data.immediateEmergencyWarning && data.emergencyMessage) {
        setEmergencyBanner(data.emergencyMessage);
      }

      if (data.extractedDraft) {
        setDraft((prev) => {
          const incomingDistrict = canonicalizeDistrict(data.extractedDraft.district || '');
          return {
            ...prev,
            personName: data.extractedDraft.personName || prev.personName,
            ageGroup:
              data.extractedDraft.ageGroup && data.extractedDraft.ageGroup !== 'Not specified'
                ? data.extractedDraft.ageGroup
                : prev.ageGroup,
            locationText: data.extractedDraft.locationText || prev.locationText,
            district: incomingDistrict !== 'Unspecified' ? incomingDistrict : prev.district,
            shelterInfo: data.extractedDraft.shelterInfo || prev.shelterInfo,
            reportedConcern: data.extractedDraft.reportedConcern || prev.reportedConcern,
            warningSigns: Array.from(
              new Set([...prev.warningSigns, ...(data.extractedDraft.warningSigns || [])]),
            ),
            vulnerabilities: Array.from(
              new Set([...prev.vulnerabilities, ...(data.extractedDraft.vulnerabilities || [])]),
            ),
            medicationNeeds: Array.from(
              new Set([
                ...(prev.medicationNeeds || []),
                ...(data.extractedDraft.medicationNeeds || []),
              ]),
            ),
            affectedCount: data.extractedDraft.affectedCount || prev.affectedCount,
            contactDetails: data.extractedDraft.contactDetails || prev.contactDetails,
            preferredLanguage: activeLang,
          };
        });
      }

      if (data.readyForConfirmation) {
        setReadyForConfirm(true);
      }

      if (data.providerUsed === 'ollama' || data.providerUsed === 'deterministic_fallback') {
        setActiveVoiceProvider(data.providerUsed);
        if (data.fallbackNotice) {
          setProviderNotice(data.fallbackNotice);
        }
      } else if (data.providerUsed === 'gemini') {
        setProviderNotice((prev) =>
          prev.includes('local model') || prev.includes('Ollama') || prev.includes('deterministic')
            ? ''
            : prev,
        );
      }

      const shouldSpeak =
        liveCallActiveRef.current ||
        options?.autoResumeLiveCall ||
        autoSpeakRef.current;

      if (shouldSpeak && data.reply) {
        void speakText(data.reply, {
          langOverride: activeLang,
          onFinished: () => {
            if (liveCallActiveRef.current && !liveCallMutedRef.current) {
              scheduleLiveListeningAfterSpeech(380);
            } else if (liveCallActiveRef.current) {
              setLiveCallPhase('idle');
            }
          },
        });
      } else if (liveCallActiveRef.current && !liveCallMutedRef.current) {
        scheduleLiveListeningAfterSpeech(150);
      }
    } catch (error) {
      setProviderNotice(
        error instanceof Error
          ? error.message
          : 'Voice intake assistant encountered a network issue. You can continue via the text form.',
      );
      if (liveCallActiveRef.current && !liveCallMutedRef.current) {
        scheduleLiveListeningAfterSpeech(300);
      }
    } finally {
      sendingTurnRef.current = false;
      setSendingTurn(false);
    }
  }

  function combineWithBaseText(base: string, spoken: string): string {
    const cleanBase = base.trim();
    const cleanSpoken = spoken.trim();
    if (!cleanBase) return cleanSpoken;
    if (!cleanSpoken) return cleanBase;
    return `${cleanBase} ${cleanSpoken}`;
  }

  function startBrowserSpeechRecognition(isPrimaryFallback: boolean, isLiveCall = false): boolean {
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRecCtor) return false;

    const sessionId = ++recSessionIdRef.current;

    try {
      const rec = new SpeechRecCtor() as {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: (event: {
          results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
        }) => void;
        onerror: (event?: { error?: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };

      const curLang = languageRef.current;
      rec.lang = curLang === 'kn' ? 'kn-IN' : curLang === 'hi' ? 'hi-IN' : 'en-IN';
      rec.interimResults = true;
      rec.continuous = true;

      rec.onresult = (event) => {
        if (recSessionIdRef.current !== sessionId || turnDispatchedRef.current) return;
        consecutiveRecErrorsRef.current = 0;
        const segments: string[] = [];
        let lastFinal = false;
        for (let i = 0; i < event.results.length; i += 1) {
          const resItem = event.results[i];
          const piece = resItem?.[0]?.transcript;
          if (piece) segments.push(piece);
          if (i === event.results.length - 1) {
            lastFinal = Boolean(resItem?.isFinal);
          }
        }
        const liveText = segments.join(' ').trim();
        if (liveText) {
          liveTranscriptSeenRef.current = true;
          if (isPrimaryFallback) {
            inputProviderRef.current = 'browser_speech';
            setActiveVoiceProvider('browser_speech');
          }
          handleSpokenCommandOrAutoSend(liveText, lastFinal, isLiveCall);
        }
      };

      rec.onerror = (errEvent) => {
        if (recSessionIdRef.current !== sessionId) return;
        const errCode = errEvent?.error || '';
        if (errCode === 'aborted') {
          return;
        }
        if (errCode === 'no-speech') {
          if (isPrimaryFallback && !isLiveCall && !liveTranscriptSeenRef.current) {
            setProviderNotice('No speech detected yet — tap Speak and speak clearly near your mic, or type below.');
          }
          return;
        }
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          consecutiveRecErrorsRef.current = 99;
          stopListeningOnly();
          liveCallActiveRef.current = false;
          setLiveCallActive(false);
          setLiveCallPhase('idle');
          setProviderNotice(
            'Microphone permission denied. Allow microphone access in your browser bar or type below.',
          );
          return;
        }

        // Prevent infinite ON/OFF flickering on network or audio-capture errors
        consecutiveRecErrorsRef.current += 1;
        if (consecutiveRecErrorsRef.current >= 2) {
          stopListeningOnly();
          if (isLiveCall) {
            liveCallActiveRef.current = false;
            setLiveCallActive(false);
            setLiveCallPhase('idle');
          }
          setProviderNotice(
            errCode === 'audio-capture'
              ? 'No active microphone input detected on your device. Check mic permissions or type below.'
              : 'Browser speech recognition service was interrupted. Please tap Speak again or type in the chat box.',
          );
        }
      };

      rec.onend = () => {
        if (recSessionIdRef.current !== sessionId) return;
        speechRecRef.current = null;

        if (isLiveCall && liveCallActiveRef.current && !liveCallMutedRef.current && !turnDispatchedRef.current && !sendingTurnRef.current) {
          const pending = latestSpokenRef.current.trim();
          if (pending) {
            turnDispatchedRef.current = true;
            setLiveTranscriptPreview('');
            latestSpokenRef.current = '';
            setIsRecording(false);
            void sendConversationMessage(pending, 'browser_speech', { autoResumeLiveCall: true });
            return;
          }
          if (consecutiveRecErrorsRef.current < 2 && liveCallPhaseRef.current === 'listening') {
            // Keep UI indicator steady without flickering ON/OFF during quiet restarts
            liveRestartTimerRef.current = setTimeout(() => {
              liveRestartTimerRef.current = null;
              if (
                recSessionIdRef.current === sessionId &&
                liveCallActiveRef.current &&
                !liveCallMutedRef.current &&
                liveCallPhaseRef.current === 'listening' &&
                !sendingTurnRef.current
              ) {
                startLiveListeningCycle();
              }
            }, 450);
          } else {
            setIsRecording(false);
          }
          return;
        }

        setIsRecording(false);
        if (isPrimaryFallback && !isLiveCall) {
          const spokenPending = latestSpokenRef.current.trim();
          if (!turnDispatchedRef.current && liveTranscriptSeenRef.current && spokenPending) {
            turnDispatchedRef.current = true;
            setLiveTranscriptPreview('');
            latestSpokenRef.current = '';
            void sendConversationMessage(spokenPending, 'browser_speech');
          } else {
            setLiveTranscriptPreview('');
            voiceInputRef.current?.focus();
          }
        }
      };

      speechRecRef.current = rec;
      rec.start();
      return true;
    } catch {
      return false;
    }
  }

  async function toggleMicrophone() {
    unlockAudioPlayback();
    if (isRecording) {
      const pending = (liveTranscriptSeenRef.current ? latestSpokenRef.current : '').trim();
      stopListeningOnly();
      if (pending && !turnDispatchedRef.current) {
        turnDispatchedRef.current = true;
        latestSpokenRef.current = '';
        void sendConversationMessage(pending, inputProviderRef.current || 'browser_speech');
      }
      return;
    }

    stopSpeaking();
    setProviderNotice('');
    consecutiveRecErrorsRef.current = 0;
    turnDispatchedRef.current = false;
    latestSpokenRef.current = '';
    voiceBaseTextRef.current = chatInput.trim();
    liveTranscriptSeenRef.current = false;

    const speechSupported =
      typeof window !== 'undefined' &&
      Boolean(
        (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
          .SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition,
      );

    // Use real-time streaming Browser SpeechRecognition directly when available (unless Gnani.ai server audio is configured),
    // enabling instant live text + spoken "send"/"submit" commands without WebM upload latency.
    if (speechSupported && !providerInfo?.primary.configured) {
      if (startBrowserSpeechRecognition(true, false)) {
        setIsRecording(true);
        return;
      }
    }

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        audioChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size < 200 || turnDispatchedRef.current) {
            voiceInputRef.current?.focus();
            return;
          }

          setIsTranscribing(true);
          const reader = new FileReader();
          reader.onloadend = async () => {
            const dataUrl = String(reader.result || '');
            const base64 = dataUrl.split(',')[1] || '';
            if (!base64) {
              setIsTranscribing(false);
              return;
            }
            try {
              const resp = await fetch('/api/voice/transcribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  audioBase64: base64,
                  mimeType: blob.type || 'audio/webm',
                  language: languageRef.current,
                }),
              });
              const result = await resp.json();
              if (!resp.ok) {
                if (!liveTranscriptSeenRef.current) {
                  setProviderNotice(
                    result.error || 'Server speech transcription unavailable. Switched to text input.',
                  );
                  setActiveVoiceProvider('text');
                }
                return;
              }
              setActiveVoiceProvider(result.providerUsed);
              inputProviderRef.current = result.providerUsed;
              if (result.fallbackReason) {
                setProviderNotice(result.fallbackReason);
              }
              if (result.transcript && result.transcript.trim()) {
                const parsedCmd = parseVoiceCommand(result.transcript);
                const textToSend =
                  parsedCmd.action === 'send' && parsedCmd.cleanText
                    ? parsedCmd.cleanText
                    : result.transcript.trim();
                const fullPayload = combineWithBaseText(voiceBaseTextRef.current, textToSend);
                if (fullPayload) {
                  turnDispatchedRef.current = true;
                  void sendConversationMessage(fullPayload, result.providerUsed);
                }
              } else if (!liveTranscriptSeenRef.current) {
                setProviderNotice(
                  'No clear speech was detected. Please tap Speak again or type directly in the text bar.',
                );
              }
            } catch {
              if (!liveTranscriptSeenRef.current) {
                setProviderNotice('Audio upload failed. Conversation context preserved—please continue typing.');
                setActiveVoiceProvider('text');
              }
            } finally {
              setIsTranscribing(false);
              voiceInputRef.current?.focus();
            }
          };
          reader.readAsDataURL(blob);
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        startBrowserSpeechRecognition(false, false);
        return;
      } catch {
        // Fallback to Browser Web Speech API if MediaRecorder permission or codec fails
      }
    }

    if (startBrowserSpeechRecognition(true, false)) {
      setIsRecording(true);
    } else {
      setProviderNotice(
        'Microphone capture is unavailable in this browser. Text input remains active with full context preserved.',
      );
      setActiveVoiceProvider('text');
    }
  }

  function detectAndPopulateLocation(options?: {
    silent?: boolean;
    force?: boolean;
  }): Promise<{ lat: number; lng: number } | null> {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!options?.silent) {
        setGpsStatus('Device Location Services unavailable; enter village/ward and district manually.');
      }
      return Promise.resolve(null);
    }

    if (gpsCoordsRef.current && !options?.force) {
      return Promise.resolve(gpsCoordsRef.current);
    }

    setLocatingGps(true);
    if (!options?.silent) {
      setGpsStatus('Detecting your location automatically...');
    }

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const coords = {
            lat: Number(pos.coords.latitude.toFixed(5)),
            lng: Number(pos.coords.longitude.toFixed(5)),
          };
          gpsCoordsRef.current = coords;
          gpsDeclinedRef.current = false;
          setGpsCoords(coords);

          try {
            const resp = await fetch(
              `/api/location/reverse?lat=${encodeURIComponent(String(coords.lat))}&lng=${encodeURIComponent(String(coords.lng))}`,
            );
            if (resp.ok) {
              const rev = (await resp.json()) as {
                locationText?: string;
                district?: string;
                fullLabel?: string;
              };
              const locLabel = rev.locationText?.trim() || `${coords.lat}, ${coords.lng}`;
              const distLabel = rev.district && rev.district !== 'Unspecified' ? rev.district : '';
              setGpsResolvedLabel(distLabel ? `${locLabel} (${distLabel})` : locLabel);
              setGpsStatus(
                `Auto-detected location: ${locLabel}${distLabel ? ` · ${distLabel}` : ''}`,
              );
              setDraft((prev) => ({
                ...prev,
                locationText:
                  options?.force || !prev.locationText.trim() ? locLabel : prev.locationText,
                district:
                  options?.force || prev.district === 'Unspecified'
                    ? distLabel || prev.district
                    : prev.district,
              }));
            } else {
              setGpsStatus('GPS coordinates attached.');
            }
          } catch {
            setGpsStatus('GPS coordinates attached.');
          } finally {
            setLocatingGps(false);
            resolve(coords);
          }
        },
        () => {
          gpsDeclinedRef.current = true;
          setLocatingGps(false);
          if (!options?.silent) {
            setGpsStatus('Location access declined; you can type or speak your location.');
          }
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 6500, maximumAge: 120000 },
      );
    });
  }

  function requestBrowserLocation() {
    gpsDeclinedRef.current = false;
    void detectAndPopulateLocation({ silent: false, force: true });
  }

  function toggleSelection(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((i) => i !== value) : [...list, value];
  }

  async function handleConfirmSubmit(
    e?: React.FormEvent,
    options?: { stayInChat?: boolean },
  ) {
    if (e) e.preventDefault();
    setSubmitError(null);

    const stayInChat = Boolean(options?.stayInChat);
    const currentDraft = draftRef.current;
    if (!currentDraft.reportedConcern.trim() || currentDraft.reportedConcern.trim().length < 4) {
      const errMsg = 'Please describe the healthcare concern or symptom before submitting.';
      setSubmitError(errMsg);
      if (stayInChat) {
        setMessages((prev) => {
          const updated: ChatMessage[] = [
            ...prev,
            { id: `assistant-${Date.now()}`, role: 'assistant', text: errMsg, timestamp: new Date().toISOString() },
          ];
          messagesRef.current = updated;
          return updated;
        });
      }
      return;
    }
    if (!currentDraft.locationText.trim() || currentDraft.locationText.trim().length < 2) {
      const errMsg = 'Please provide your current location, village/ward, or shelter name before submitting.';
      setSubmitError(errMsg);
      if (stayInChat) {
        setMessages((prev) => {
          const updated: ChatMessage[] = [
            ...prev,
            { id: `assistant-${Date.now()}`, role: 'assistant', text: errMsg, timestamp: new Date().toISOString() },
          ];
          messagesRef.current = updated;
          return updated;
        });
      }
      return;
    }
    if (currentDraft.contactDetails.trim() && !contactConsent) {
      setSubmitError('Please check the consent box to store your contact details for relief follow-up, or clear the contact field.');
      return;
    }

    if (!stayInChat) {
      endLiveVoiceCall(true);
    }
    setSubmitting(true);
    try {
      const transcriptString = messagesRef.current
        .map((m) => `${m.role === 'user' ? 'Citizen' : 'Assistant'}: ${m.text}`)
        .join('\n');

      const concernParts = [currentDraft.reportedConcern.trim()];
      if (currentDraft.medicationNeeds && currentDraft.medicationNeeds.length > 0) {
        concernParts.push(
          `[Essential Medicines Needed (For Doctor/Pharmacist Review): ${currentDraft.medicationNeeds.join(', ')}]`,
        );
      }
      if (prescriptionNotes.trim()) {
        concernParts.push(`[Existing Medicine / Prescription Notes: ${prescriptionNotes.trim()}]`);
      }

      const resp = await optionalAuthFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          isDemo: mode === 'demo',
          personName: currentDraft.personName.trim() || 'Not provided',
          ageGroup: currentDraft.ageGroup || 'Not specified',
          locationText: currentDraft.locationText.trim(),
          district: currentDraft.district || 'Unspecified',
          latitude: gpsCoords?.lat ?? null,
          longitude: gpsCoords?.lng ?? null,
          shelterInfo: currentDraft.shelterInfo.trim(),
          reportedConcern: concernParts.join('\n').slice(0, 1950),
          warningSigns: currentDraft.warningSigns,
          vulnerabilities: currentDraft.vulnerabilities,
          affectedCount: currentDraft.affectedCount || 1,
          preferredLanguage: languageRef.current,
          contactDetails: contactConsent ? currentDraft.contactDetails.trim() : '',
          contactConsent,
          voiceConsent,
          voiceTranscript: voiceConsent && messagesRef.current.length > 1 ? transcriptString : '',
          voiceProvider: activeTab === 'form' ? 'text' : activeVoiceProvider,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Could not submit healthcare request.');
      }

      const historyEntry: SavedHistoryEntry = {
        referenceCode: data.request.referenceCode,
        reportedConcern: data.request.reportedConcern,
        district: data.request.district,
        priority: data.request.suggestedPriority,
        isDemo: Boolean(data.request.isDemo),
        createdAt: data.request.createdAt || new Date().toISOString(),
        transcript: voiceConsent && messagesRef.current.length > 1 ? transcriptString : '',
      };

      setRequestHistory((prev) => {
        const next = [historyEntry, ...prev.filter((h) => h.referenceCode !== historyEntry.referenceCode)].slice(0, 15);
        try {
          window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });

      lastSubmittedCodeRef.current = data.request.referenceCode;
      setTrackCode(data.request.referenceCode);

      const submittedStatusSnapshot: StatusCheckSnapshot = {
        referenceCode: data.request.referenceCode,
        status: data.request.status || 'New',
        isReviewed: false,
        suggestedPriority: data.request.suggestedPriority,
        reviewedPriority: data.request.reviewedPriority || null,
        district: data.request.district,
        assignedWorkerName: data.request.assignedWorkerName || 'Pending assignment',
        latestUpdateNote: '',
        latestUpdateBy: '',
        latestUpdateAt: null,
        updatedAt: data.request.updatedAt || new Date().toISOString(),
      };

      const confirmChatText =
        languageRef.current === 'hi'
          ? `आपका अनुरोध आधिकारिक रूप से सबमिट हो गया है। रेफरेंस नंबर: ${data.request.referenceCode}। वर्तमान स्थिति: "${data.request.status}" (समीक्षा के लिए पेंडिंग)। आप मुझसे कभी भी "मेरा स्टेटस क्या है?" पूछ सकते हैं।`
          : languageRef.current === 'kn'
            ? `ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಅಧಿಕೃತವಾಗಿ ಸಲ್ಲಿಸಲಾಗಿದೆ. ಉಲ್ಲೇಖ ಸಂಖ್ಯೆ: ${data.request.referenceCode}. ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ: "${data.request.status}" (ಪರಿಶೀಲನೆಗೆ ಬಾಕಿ ಇದೆ).`
            : `Your request is officially submitted! Reference Number: ${data.request.referenceCode}. Live Status: "${data.request.status}" (pending coordinator review). You can ask me "what is my status?" anytime.`;

      setMessages((prev) => {
        const updated: ChatMessage[] = [
          ...prev,
          {
            id: `assistant-${Date.now()}`,
            role: 'assistant',
            text: confirmChatText,
            timestamp: new Date().toISOString(),
            statusSnapshot: submittedStatusSnapshot,
          },
        ];
        messagesRef.current = updated;
        return updated;
      });

      setChatSubmittedBanner({
        request: data.request,
        emergencyWarning: data.emergencyWarning,
      });

      if (!stayInChat) {
        setSubmittedResult({
          request: data.request,
          emergencyWarning: data.emergencyWarning,
        });
      }

      if (autoSpeakRef.current || liveCallActiveRef.current) {
        const confirmVoice =
          languageRef.current === 'hi'
            ? `आपका अनुरोध दर्ज हो गया है। संदर्भ संख्या ${data.request.referenceCode} है।`
            : languageRef.current === 'kn'
              ? `ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ಉಲ್ಲೇಖ ಸಂಖ್ಯೆ ${data.request.referenceCode} ಆಗಿದೆ.`
              : `Your healthcare request has been officially submitted. Reference number ${data.request.referenceCode}. Status is currently New, pending coordinator review.`;
        void speakText(confirmVoice, {
          onFinished: () => {
            if (stayInChat && liveCallActiveRef.current && !liveCallMutedRef.current) {
              scheduleLiveListeningAfterSpeech(380);
            }
          },
        });
      } else if (stayInChat && liveCallActiveRef.current && !liveCallMutedRef.current) {
        scheduleLiveListeningAfterSpeech(200);
      }
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Submission failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTrackLookup(codeOverride?: string) {
    const code = (codeOverride ?? trackCode).trim().toUpperCase();
    if (!code) {
      setTrackError('Enter a Request Reference Number (for example, AR-DEMO-20261212-CR01).');
      return;
    }
    setTrackCode(code);
    setTrackLoading(true);
    setTrackError(null);
    setTracked(null);

    try {
      const resp = await fetch(`/api/requests/track/${encodeURIComponent(code)}`);
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Request not found.');
      }
      setTracked(data);
    } catch (error) {
      setTrackError(error instanceof Error ? error.message : 'Unable to fetch request status.');
    } finally {
      setTrackLoading(false);
    }
  }

  function resetForNewRequest() {
    endLiveVoiceCall(true);
    setSubmittedResult(null);
    setChatSubmittedBanner(null);
    const freshDraft = EMPTY_DRAFT(language);
    setDraft(freshDraft);
    setPrescriptionNotes('');
    const freshMsgs: ChatMessage[] = [
      { id: 'greeting-0', role: 'assistant', text: GREETINGS[language], timestamp: new Date().toISOString() },
    ];
    setMessages(freshMsgs);
    messagesRef.current = freshMsgs;
    setEmergencyBanner(null);
    setReadyForConfirm(false);
    setContactConsent(false);
    setGpsCoords(null);
    setGpsStatus('');
    setSubmitError(null);
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  const interimCareTips = getSafeInterimCareTips({
    reportedConcern: draft.reportedConcern,
    warningSigns: draft.warningSigns,
    medicationNeeds: draft.medicationNeeds || [],
    language,
  });

  const latestFacilityMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.facilities && m.facilities.length > 0);

  const providerLabelMap: Record<string, string> = {
    gnani: 'Gnani.ai Primary Voice API',
    gemini: 'Gemini Speech & Intake Fallback (Gnani.ai unconfigured)',
    ollama: 'Local Model Fallback (Ollama)',
    local_sapi: 'Local Windows Voice (WAV Audio)',
    deterministic_fallback: 'Deterministic Rule Fallback',
    browser_speech: 'Browser Web Speech Fallback',
    text: 'Direct Text Intake',
  };

  return (
    <div className="space-y-8">
      {/* Hero Banner: Calm, dignified, 2-column balanced split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="text-xs font-medium text-teal-700 tracking-wide">
              Citizen &amp; Family Healthcare Intake
              <span aria-hidden="true"> · </span>
              {mode === 'demo' ? 'DEMO DATA Sandbox' : 'Live Operational Coordination'}
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold text-[#0B1F3A] tracking-tight leading-tight [text-wrap:balance]">
              Healthcare should never stop when disaster strikes.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
              Speak or type your family&apos;s medical needs in English, Kannada, or Hindi. Your
              request is organised clearly for authorised relief coordinators, with immediate
              safety escalation guidance and verified public-health resources.
            </p>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-full sm:w-fit">
              <button
                type="button"
                onClick={() => setActiveTab('voice')}
                className={`px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                  activeTab === 'voice'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <Mic className="w-4 h-4" aria-hidden="true" />
                Voice Assistant
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('caretruth')}
                className={`px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                  activeTab === 'caretruth'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                Find Verified Services
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('form')}
                className={`px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                  activeTab === 'form'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <FileText className="w-4 h-4" aria-hidden="true" />
                Text Request Form
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('track')}
                className={`px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                  activeTab === 'track'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                Track Request
              </button>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Safety notice: ArogyaRelay AI coordinates disaster healthcare communication and does
              not diagnose medical conditions or replace official emergency services. For
              life-threatening emergencies, seek local emergency medical care immediately.
            </p>
          </div>
        </div>

        <div className="lg:col-span-5 relative min-h-[220px] bg-[#0B1F3A]">
          {!heroImgFailed ? (
            <img
              src="/src/assets/images/hero_relief_coordination_1797070658745.jpg"
              alt="Community health relief coordinators organising medical supply kits and safe drinking water assistance"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-white/90 bg-gradient-to-br from-[#0B1F3A] to-[#0F766E]">
              <ShieldAlert className="w-10 h-10 mb-3 text-teal-200" aria-hidden="true" />
              <div className="text-lg font-semibold">ArogyaRelay AI Coordination</div>
              <p className="text-xs text-slate-200 mt-1 text-center">
                Multilingual Disaster Healthcare Bridge
              </p>
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#061325]/90 via-[#061325]/50 to-transparent p-5 text-white">
            <div className="text-xs text-teal-200 font-medium">
              Verified Guidance · Human-Reviewed Triage
            </div>
            <div className="text-sm font-medium mt-0.5">
              Every medical request recorded, prioritised transparently, and followed up.
            </div>
          </div>
        </div>
      </section>

      {/* Immediate Emergency Warning Banner (never delayed!) */}
      {(emergencyBanner || livePriorityPreview.immediateEmergencyWarning) && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-xl p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-red-900">
                CRITICAL Emergency Warning Sign Detected
              </h2>
              <p className="text-sm text-red-900 leading-relaxed">
                {emergencyBanner || EMERGENCY_WARNING_TEXT[language] || EMERGENCY_WARNING_TEXT.en}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              speakText(emergencyBanner || EMERGENCY_WARNING_TEXT[language] || EMERGENCY_WARNING_TEXT.en)
            }
            className="px-4 py-2 text-xs font-semibold bg-red-700 text-white rounded-lg hover:bg-red-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 self-start"
          >
            <Volume2 className="w-4 h-4" aria-hidden="true" />
            Read Warning Aloud
          </button>
        </div>
      )}

      {/* Confirmation Receipt Screen after submission */}
      {submittedResult && (
        <section
          aria-live="polite"
          className="bg-white border border-teal-300 rounded-xl p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-7 h-7 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="text-xs font-medium text-teal-700">
                  Request Recorded · {submittedResult.request.isDemo ? 'DEMO DATA' : 'Live Operational Record'}
                </div>
                <h2 className="text-2xl font-bold text-[#0B1F3A] mt-0.5">
                  Your Reference Number:{' '}
                  <span className="font-mono tabular-nums text-teal-700">
                    {submittedResult.request.referenceCode}
                  </span>
                </h2>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSubmittedResult(null);
                  setActiveTab('voice');
                }}
                className="px-4 py-2.5 text-sm font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
              >
                Continue Voice Chat (Ask Status)
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('track');
                  void handleTrackLookup(submittedResult.request.referenceCode);
                }}
                className="px-4 py-2.5 text-sm font-semibold bg-[#0B1F3A] text-white rounded-lg hover:bg-[#132d52] transition-colors whitespace-nowrap shrink-0"
              >
                Track This Request
              </button>
              <button
                type="button"
                onClick={resetForNewRequest}
                className="px-4 py-2.5 text-sm font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Submit Another
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
            <div>
              <div className="text-xs text-slate-500">Suggested Priority (For Human Review)</div>
              <div
                className={`mt-1 font-bold text-base ${
                  submittedResult.request.suggestedPriority === 'CRITICAL'
                    ? 'text-red-700'
                    : submittedResult.request.suggestedPriority === 'HIGH'
                      ? 'text-amber-700'
                      : 'text-[#0B1F3A]'
                }`}
              >
                {submittedResult.request.suggestedPriority}
              </div>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {submittedResult.request.priorityExplanation}
              </p>
            </div>

            <div>
              <div className="text-xs text-slate-500">Reported Need &amp; Location</div>
              <div className="mt-1 font-medium text-slate-900">
                {submittedResult.request.district} · {submittedResult.request.locationText}
              </div>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {submittedResult.request.reportedConcern}
              </p>
            </div>

            <div>
              <div className="text-xs text-slate-500">Next Steps</div>
              <p className="mt-1 text-xs text-slate-700 leading-relaxed">
                Keep your reference number safe. Authorised relief coordinators review requests in
                priority order. Read verified disaster health precautions while awaiting review.
              </p>
              <button
                type="button"
                onClick={onNavigateGuidance}
                className="mt-3 text-xs font-semibold text-teal-700 hover:text-teal-800 inline-flex items-center gap-1"
              >
                Open Verified Health Guidance Centre
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {submittedResult.request.voiceTranscript && (
            <div className="border-t border-slate-200 pt-4 space-y-2">
              <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                Saved Voice &amp; Chat Transcript
              </div>
              <pre className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5 whitespace-pre-wrap font-sans leading-relaxed max-h-48 overflow-y-auto">
                {submittedResult.request.voiceTranscript}
              </pre>
            </div>
          )}
        </section>
      )}

      {/* TAB 1: VOICE ASSISTANT (1-TO-1 LIVE CALL + GNANI.AI + LOCAL FALLBACKS) */}
      {!submittedResult && activeTab === 'voice' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Voice Conversation */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-[#0B1F3A]">
                  1-to-1 Live Voice &amp; Guided Intake
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Active Voice Engine:{' '}
                  <span className="font-semibold text-slate-800">
                    {providerLabelMap[activeVoiceProvider] ?? activeVoiceProvider}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {liveCallActive ? (
                  <button
                    type="button"
                    onClick={() => endLiveVoiceCall(false)}
                    className="px-3.5 py-2 text-xs font-semibold bg-red-700 text-white rounded-lg hover:bg-red-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <PhoneOff className="w-3.5 h-3.5" aria-hidden="true" />
                    End Live Call
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startLiveVoiceCall}
                    className="px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                    Start 1-to-1 Voice Call
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setAutoSpeakReplies((v) => !v)}
                  className={`px-2.5 py-2 text-xs font-medium border rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    autoSpeakReplies
                      ? 'border-teal-300 bg-teal-50 text-teal-900'
                      : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                  }`}
                  title="Automatically speak assistant replies aloud"
                >
                  {autoSpeakReplies ? (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Voice Reply {autoSpeakReplies ? 'On' : 'Off'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowHistoryPanel((v) => !v)}
                  className={`px-2.5 py-2 text-xs font-medium border rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    showHistoryPanel
                      ? 'border-[#0B1F3A] bg-[#F3F7FC] text-[#0B1F3A]'
                      : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <History className="w-3.5 h-3.5" aria-hidden="true" />
                  History ({requestHistory.length})
                </button>

                <button
                  type="button"
                  onClick={resetForNewRequest}
                  title="Start a fresh conversation"
                  className="px-2.5 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  New
                </button>
              </div>
            </div>

            {/* Language Quick Selector inside Voice Intake */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-medium">Voice &amp; Reply Language:</span>
                {(
                  [
                    ['en', 'English'],
                    ['hi', 'हिन्दी (Hindi)'],
                    ['kn', 'ಕನ್ನಡ (Kannada)'],
                  ] as const
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      languageRef.current = code;
                      onLanguageChange?.(code);
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      language === code
                        ? 'bg-[#0B1F3A] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setAutoDetectLanguage((v) => !v)}
                  className={`px-2 py-1 rounded-md font-medium border transition-colors ${
                    autoDetectLanguage
                      ? 'bg-teal-50 border-teal-300 text-teal-800'
                      : 'bg-white border-slate-300 text-slate-500'
                  }`}
                >
                  Auto-Detect {autoDetectLanguage ? 'On' : 'Off'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  unlockAudioPlayback();
                  if (isSpeaking) {
                    stopSpeaking();
                  } else {
                    void speakText(messages[messages.length - 1]?.text || GREETINGS[language]);
                  }
                }}
                className="text-xs font-medium text-teal-700 hover:text-teal-800 inline-flex items-center gap-1"
              >
                {isSpeaking ? (
                  <>
                    <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                    Stop Audio
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Replay Last Reply
                  </>
                )}
              </button>
            </div>

            {/* Automatic OS Location Services status & quick-detect bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700 min-w-0">
                <LocateFixed
                  className={`w-3.5 h-3.5 shrink-0 ${
                    gpsCoords ? 'text-teal-700' : locatingGps ? 'text-amber-600 animate-pulse' : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {locatingGps
                    ? 'Detecting your current location...'
                    : gpsResolvedLabel
                      ? `Location Services: ${gpsResolvedLabel}`
                      : gpsCoords
                        ? `Location attached (${gpsCoords.lat}, ${gpsCoords.lng})`
                        : 'Location Services off or pending — tap Auto-Detect for nearby hospitals'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={requestBrowserLocation}
                  disabled={locatingGps}
                  className="px-2.5 py-1 rounded bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 font-medium disabled:opacity-50"
                >
                  {gpsCoords ? 'Refresh GPS' : 'Auto-Detect Location'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    unlockAudioPlayback();
                    void (async () => {
                      if (!gpsCoordsRef.current) {
                        await detectAndPopulateLocation({ silent: false, force: true });
                      }
                      void sendConversationMessage(
                        'Find nearest hospitals near my current location.',
                        activeVoiceProvider,
                      );
                    })();
                  }}
                  className="px-2.5 py-1 rounded bg-teal-700 text-white hover:bg-teal-800 font-medium"
                >
                  Find Nearest Hospitals
                </button>
              </div>
            </div>

            {/* Active 1-to-1 Live Call Interactive Bar */}
            {liveCallActive && (
              <div className="bg-gradient-to-r from-[#0B1F3A] to-[#132d52] text-white rounded-xl p-4 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5">
                    <div className="relative flex items-center justify-center w-10 h-10 shrink-0">
                      <span
                        className={`absolute inset-0 rounded-full opacity-40 ${
                          liveCallPhase === 'listening'
                            ? 'bg-emerald-400 animate-ping'
                            : liveCallPhase === 'speaking'
                              ? 'bg-teal-300 animate-pulse'
                              : 'bg-amber-300 animate-pulse'
                        }`}
                        aria-hidden="true"
                      />
                      <span
                        className={`relative w-7 h-7 rounded-full flex items-center justify-center ${
                          liveCallPhase === 'listening'
                            ? 'bg-emerald-500'
                            : liveCallPhase === 'speaking'
                              ? 'bg-teal-500'
                              : 'bg-amber-500'
                        }`}
                      >
                        <Mic className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                      </span>
                    </div>
                    <div>
                      <div className="text-sm font-semibold">
                        {liveCallPhase === 'speaking'
                          ? 'Assistant is speaking...'
                          : liveCallPhase === 'listening'
                            ? liveCallMuted
                              ? 'Call Muted'
                              : `Listening (${language === 'hi' ? 'Hindi hi-IN' : language === 'kn' ? 'Kannada kn-IN' : 'English en-IN'})... speak naturally`
                            : liveCallPhase === 'thinking'
                              ? 'Thinking & searching live resources...'
                              : 'Live 1-to-1 Voice Agent Ready'}
                      </div>
                      <div className="text-[11px] text-slate-300">
                        Pause ~1.3s to auto-send · say &ldquo;find hospital&rdquo;, &ldquo;send&rdquo;, &ldquo;submit request&rdquo;, or &ldquo;yes&rdquo; to auto-report.
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {liveCallPhase === 'speaking' && (
                      <button
                        type="button"
                        onClick={interruptAndListen}
                        className="px-3 py-1.5 text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white rounded-lg whitespace-nowrap"
                      >
                        Interrupt &amp; Speak
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const nextMuted = !liveCallMuted;
                        setLiveCallMuted(nextMuted);
                        liveCallMutedRef.current = nextMuted;
                        if (nextMuted) {
                          stopListeningOnly();
                        } else if (liveCallPhaseRef.current !== 'speaking') {
                          startLiveListeningCycle();
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-medium bg-[#1e406d] hover:bg-[#275188] text-white rounded-lg whitespace-nowrap"
                    >
                      {liveCallMuted ? 'Unmute Mic' : 'Mute Mic'}
                    </button>
                  </div>
                </div>
                {liveTranscriptPreview && liveCallPhase === 'listening' && (
                  <div className="bg-white/10 rounded-lg px-3 py-2 text-xs text-teal-100 italic">
                    Hearing: &ldquo;{liveTranscriptPreview}&rdquo;
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Voice & Request History Drawer */}
            {showHistoryPanel && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-[#0B1F3A]">
                    Your Conversation &amp; Submitted Request History
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Current chat: {messages.filter((m) => m.role === 'user').length} citizen turn(s)
                  </span>
                </div>
                {requestHistory.length === 0 ? (
                  <p className="text-xs text-slate-600">
                    No submitted requests saved in this browser yet. Your live conversation above is automatically preserved.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {requestHistory.map((item) => (
                      <div
                        key={item.referenceCode}
                        className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-mono font-semibold text-[#0B1F3A]">
                            {item.referenceCode} · {item.priority} · {item.district}
                          </div>
                          <div className="text-slate-600 truncate">{item.reportedConcern}</div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(item.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowHistoryPanel(false);
                            setActiveTab('track');
                            void handleTrackLookup(item.referenceCode);
                          }}
                          className="px-2.5 py-1.5 bg-[#0B1F3A] text-white rounded font-medium whitespace-nowrap shrink-0"
                        >
                          View &amp; Track
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Honest Gnani.ai integration transparency notice */}
            {providerInfo && !providerInfo.primary.configured && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 leading-relaxed">
                <span className="font-semibold text-slate-800">Voice Pipeline:</span>{' '}
                {providerInfo.localModel?.available
                  ? `Streaming browser voice + ${providerInfo.fallbackServer.configured ? 'Gemini AI with automatic local Ollama (' + providerInfo.localModel.selectedModel + ') fallback' : 'local Ollama (' + providerInfo.localModel.selectedModel + ')'}.`
                  : providerInfo.primary.message}{' '}
                Every spoken and typed message stays in your conversation history.
              </div>
            )}

            {providerNotice && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
                {providerNotice}
              </div>
            )}

            {chatSubmittedBanner && (
              <div className="bg-teal-50 border border-teal-300 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-teal-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
                    Request Submitted: <span className="font-mono">{chatSubmittedBanner.request.referenceCode}</span>
                  </div>
                  <div className="text-[11px] text-teal-800">
                    Ask in voice or chat: &ldquo;What is my status? Is it reviewed or pending?&rdquo;
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('track');
                      void handleTrackLookup(chatSubmittedBanner.request.referenceCode);
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded-md hover:bg-[#132d52]"
                  >
                    Open Tracker
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubmittedResult(chatSubmittedBanner)}
                    className="px-2.5 py-1.5 text-xs font-medium border border-teal-400 text-teal-900 bg-white rounded-md hover:bg-teal-100"
                  >
                    Full Receipt
                  </button>
                </div>
              </div>
            )}

            {/* Quick scenario examples for rapid evaluation / low-typing accessibility */}
            <div className="space-y-1.5">
              <div className="text-xs text-slate-500">Quick sample statements (tap to test):</div>
              <div className="flex flex-wrap gap-2">
                {QUICK_DEMO_EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      unlockAudioPlayback();
                      void sendConversationMessage(ex.text, activeVoiceProvider);
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md transition-colors whitespace-nowrap"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Conversation Transcript */}
            <div
              ref={chatScrollRef}
              className="space-y-3 max-h-[360px] overflow-y-auto pr-1"
              aria-label="Voice assistant conversation"
            >
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed break-words ${
                      msg.role === 'user'
                        ? 'bg-[#0B1F3A] text-white'
                        : 'bg-slate-100 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[11px] opacity-75 mb-1">
                      <span>{msg.role === 'user' ? 'Citizen (You)' : 'ArogyaRelay Assistant'}</span>
                      <div className="flex items-center gap-2">
                        {msg.role === 'assistant' && (
                          <button
                            type="button"
                            onClick={() => {
                              unlockAudioPlayback();
                              void speakText(msg.text);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-900"
                            title="Listen to this message"
                          >
                            <Volume2 className="w-3 h-3" aria-hidden="true" />
                            Listen
                          </button>
                        )}
                        {msg.timestamp && (
                          <span className="tabular-nums">
                            {new Date(msg.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                    <div>{msg.text}</div>

                    {msg.role === 'assistant' &&
                      msg.agentSteps &&
                      msg.agentSteps.some(
                        (s) =>
                          s.tool === 'search_nearby_facilities' ||
                          s.tool === 'check_caretruth_availability',
                      ) && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {msg.agentSteps
                            .filter(
                              (s) =>
                                s.tool === 'search_nearby_facilities' ||
                                s.tool === 'check_caretruth_availability',
                            )
                            .map((step, idx) => (
                              <span
                                key={`${msg.id}-step-${idx}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-teal-200 text-[11px] font-medium text-teal-900"
                              >
                                <Sparkles className="w-3 h-3 text-teal-700" aria-hidden="true" />
                                {step.summary}
                              </span>
                            ))}
                        </div>
                      )}

                    {msg.role === 'assistant' &&
                      msg.facilities &&
                      msg.facilities.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {msg.facilities.map((fac) => (
                            <div
                              key={fac.id}
                              className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 space-y-1.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                                  <Building2 className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                                  <span>{fac.name}</span>
                                </div>
                                <span className="font-mono font-semibold text-teal-700 whitespace-nowrap shrink-0 tabular-nums">
                                  {fac.distanceKm} km
                                </span>
                              </div>
                              <div className="text-slate-600">{fac.address}</div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className="uppercase font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                    {fac.category}
                                  </span>
                                  {fac.openNow !== null && (
                                    <span
                                      className={`font-semibold ${
                                        fac.openNow ? 'text-teal-700' : 'text-amber-700'
                                      }`}
                                    >
                                      {fac.openNow ? 'Listed Open' : 'Listed Closed'}
                                    </span>
                                  )}
                                  <span className="text-slate-400">
                                    {fac.source === 'google_places' ? 'Google Places' : 'OpenStreetMap'}
                                  </span>
                                </div>
                                <a
                                  href={fac.directionsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#0B1F3A] text-white rounded font-medium hover:bg-[#132d52]"
                                >
                                  <Navigation className="w-3 h-3" aria-hidden="true" />
                                  Directions
                                </a>
                              </div>
                            </div>
                          ))}
                          {msg.facilityMeta?.operationalCaveat && (
                            <p className="text-[11px] text-slate-500 leading-snug">
                              {msg.facilityMeta.operationalCaveat}
                            </p>
                          )}
                        </div>
                      )}

                    {msg.role === 'assistant' &&
                      msg.careTruthFacilities &&
                      msg.careTruthFacilities.length > 0 && (
                        <div className="mt-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#0B1F3A]">
                            <span className="inline-flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                              CareTruth Verified Service Check
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveTab('caretruth')}
                              className="text-teal-700 underline hover:text-teal-900"
                            >
                              Open Explorer
                            </button>
                          </div>
                          {msg.careTruthFacilities.map((fac) => {
                            const matchedServices = msg.careTruthServiceCode
                              ? fac.services.filter((s) => s.serviceCode === msg.careTruthServiceCode)
                              : fac.services.slice(0, 2);
                            const displayedServices =
                              matchedServices.length > 0 ? matchedServices : fac.services.slice(0, 2);
                            return (
                              <div
                                key={`ct-chat-${fac.id}`}
                                className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <div className="font-bold text-[#0B1F3A] flex flex-wrap items-center gap-1.5">
                                      <span>{fac.name}</span>
                                      {fac.isDemo && (
                                        <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-900">
                                          DEMO DATA
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {fac.district}
                                      {fac.taluk ? `, ${fac.taluk}` : ''}
                                      {fac.distanceKm !== null ? ` · ${fac.distanceKm} km` : ''}
                                    </div>
                                  </div>
                                  {fac.contactPhone && (
                                    <a
                                      href={`tel:${fac.contactPhone}`}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] font-medium whitespace-nowrap shrink-0"
                                    >
                                      <Phone className="w-3 h-3" aria-hidden="true" />
                                      Call
                                    </a>
                                  )}
                                </div>
                                <div className="space-y-1.5">
                                  {displayedServices.map((svc) => (
                                    <div
                                      key={`${fac.id}-${svc.serviceCode}`}
                                      className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 rounded p-2 border border-slate-100"
                                    >
                                      <div>
                                        <div className="font-semibold text-slate-900">
                                          {svc.serviceName}
                                        </div>
                                        <div className="text-[10px] text-slate-500">
                                          {formatCareTruthAge(
                                            svc.minutesSinceVerification,
                                            svc.lastVerifiedAt,
                                            svc.isExpired,
                                          )}
                                          {svc.restrictionNote ? ` · ${svc.restrictionNote}` : ''}
                                        </div>
                                      </div>
                                      <CareTruthStatusBadge status={svc.effectiveStatus} compact />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                          {msg.careTruthFallback && !msg.careTruthFallback.hasVerifiedAlternative && (
                            <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 text-[11px] text-red-900 space-y-1">
                              <div className="font-bold">
                                No recently confirmed facility alternative found for this service.
                              </div>
                              <div>
                                Emergency support: Call <strong>108</strong> (Medical Ambulance) or{' '}
                                <strong>112</strong> (National Emergency) immediately.
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                    {msg.role === 'assistant' && msg.statusSnapshot && (
                      <div className="mt-3 bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#0B1F3A]">
                            {msg.statusSnapshot.referenceCode}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              msg.statusSnapshot.isReviewed
                                ? 'bg-teal-100 text-teal-900'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {msg.statusSnapshot.isReviewed ? 'Reviewed by Coordinator' : 'Pending Review (New)'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <span className="text-slate-500">Live Status:</span>{' '}
                            <span className="font-semibold text-slate-900">{msg.statusSnapshot.status}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Priority:</span>{' '}
                            <span className="font-semibold text-slate-900">
                              {msg.statusSnapshot.reviewedPriority || msg.statusSnapshot.suggestedPriority}
                            </span>
                          </div>
                          <div className="col-span-2">
                            <span className="text-slate-500">Assigned Responder:</span>{' '}
                            <span className="font-semibold text-slate-900">
                              {msg.statusSnapshot.assignedWorkerName}
                            </span>
                          </div>
                        </div>
                        {msg.statusSnapshot.latestUpdateNote && (
                          <div className="bg-slate-50 border border-slate-200 rounded p-2 text-[11px] text-slate-700">
                            <span className="font-semibold">Latest Note:</span> {msg.statusSnapshot.latestUpdateNote}
                          </div>
                        )}
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('track');
                              void handleTrackLookup(msg.statusSnapshot!.referenceCode);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#0B1F3A] text-white rounded text-[11px] font-medium hover:bg-[#132d52]"
                          >
                            <Search className="w-3 h-3" aria-hidden="true" />
                            View Full Tracker
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {/* Real-time live speech transcript bubble inside chat */}
              {(liveTranscriptPreview.trim() ||
                isRecording ||
                (liveCallActive && liveCallPhase === 'listening' && !liveCallMuted)) && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed border border-teal-300 bg-teal-50 text-[#0B1F3A]">
                    <div className="text-[11px] font-semibold text-teal-800 mb-0.5 flex items-center gap-1.5">
                      <Mic className="w-3 h-3" aria-hidden="true" />
                      {liveTranscriptPreview.trim()
                        ? 'Citizen (Speaking live — auto-sends on pause)'
                        : 'Listening — speak now (appears in chat automatically)'}
                    </div>
                    <div className={liveTranscriptPreview.trim() ? 'text-slate-900' : 'text-slate-500 italic text-xs'}>
                      {liveTranscriptPreview.trim() ||
                        'Say your health concern, hospital request, or "send" / "yes"...'}
                    </div>
                  </div>
                </div>
              )}
              {sendingTurn && (
                <div className="text-xs text-slate-500 italic">Thinking &amp; preparing reply in chat and voice...</div>
              )}
            </div>

            {/* Mic + Text Input Controls */}
            <div className="pt-3 border-t border-slate-200 space-y-2">
              {(isRecording || isTranscribing) && !liveCallActive && (
                <div className="text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md px-3 py-1.5">
                  {isRecording
                    ? 'Listening — speak naturally; pauses auto-send into chat, or tap Stop & Send.'
                    : 'Transcribing your voice into the text bar...'}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  unlockAudioPlayback();
                  const providerForTurn = inputProviderRef.current || 'text';
                  inputProviderRef.current = 'text';
                  stopListeningOnly();
                  void sendConversationMessage(chatInput, providerForTurn, {
                    autoResumeLiveCall: liveCallActive,
                  });
                }}
                className="flex items-center gap-2 min-w-0"
              >
                {liveCallActive ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (liveCallPhase === 'speaking') {
                        interruptAndListen();
                      } else if (chatInput.trim() || liveTranscriptPreview.trim()) {
                        const payload = (liveTranscriptPreview || chatInput).trim();
                        turnDispatchedRef.current = true;
                        stopListeningOnly();
                        setLiveTranscriptPreview('');
                        latestSpokenRef.current = '';
                        void sendConversationMessage(payload, 'browser_speech', {
                          autoResumeLiveCall: true,
                        });
                      } else {
                        const nextMuted = !liveCallMuted;
                        setLiveCallMuted(nextMuted);
                        liveCallMutedRef.current = nextMuted;
                        if (nextMuted) {
                          stopListeningOnly();
                        } else {
                          startLiveListeningCycle();
                        }
                      }
                    }}
                    className={`h-11 px-3 sm:px-4 rounded-lg font-medium text-sm inline-flex items-center gap-1.5 sm:gap-2 transition-colors shrink-0 ${
                      liveCallPhase === 'speaking'
                        ? 'bg-teal-700 text-white hover:bg-teal-800'
                        : chatInput.trim() || liveTranscriptPreview.trim()
                          ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                          : liveCallMuted
                            ? 'bg-amber-700 text-white hover:bg-amber-800'
                            : 'bg-slate-700 text-white hover:bg-slate-800'
                    }`}
                  >
                    {liveCallPhase === 'speaking' ? (
                      <>
                        <Mic className="w-4 h-4" aria-hidden="true" />
                        Interrupt
                      </>
                    ) : chatInput.trim() || liveTranscriptPreview.trim() ? (
                      <>
                        <Send className="w-4 h-4" aria-hidden="true" />
                        Send Now
                      </>
                    ) : liveCallMuted ? (
                      <>
                        <Mic className="w-4 h-4" aria-hidden="true" />
                        Unmute
                      </>
                    ) : (
                      <>
                        <MicOff className="w-4 h-4" aria-hidden="true" />
                        Mute Mic
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void toggleMicrophone()}
                    disabled={isTranscribing}
                    aria-label={isRecording ? 'Stop and send voice message' : 'Start voice recording'}
                    className={`h-11 px-3 sm:px-4 rounded-lg font-medium text-sm inline-flex items-center gap-1.5 sm:gap-2 transition-colors shrink-0 disabled:opacity-50 ${
                      isRecording
                        ? 'bg-red-700 text-white hover:bg-red-800'
                        : 'bg-teal-700 text-white hover:bg-teal-800'
                    }`}
                  >
                    {isRecording ? (
                      <>
                        <MicOff className="w-4 h-4" aria-hidden="true" />
                        {liveTranscriptPreview.trim() ? 'Stop & Send' : 'Stop'}
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4" aria-hidden="true" />
                        Speak
                      </>
                    )}
                  </button>
                )}
                <label htmlFor="citizen-voice-input" className="sr-only">
                  Type your medical need or reply
                </label>
                <input
                  ref={voiceInputRef}
                  id="citizen-voice-input"
                  type="text"
                  value={chatInput}
                  onChange={(e) => {
                    setChatInput(e.target.value);
                    if (!e.target.value.trim()) {
                      inputProviderRef.current = 'text';
                    }
                  }}
                  placeholder={
                    isRecording
                      ? 'Listening... speak now (say "send" to auto-send)'
                      : isTranscribing
                        ? 'Transcribing speech...'
                        : 'Speak or type your reply...'
                  }
                  className="flex-1 min-w-0 h-11 px-3 sm:px-3.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-teal-700"
                />
                <button
                  type="submit"
                  disabled={sendingTurn || isTranscribing || !chatInput.trim()}
                  aria-label="Send message"
                  className="h-11 px-3 sm:px-4 bg-[#0B1F3A] text-white rounded-lg hover:bg-[#132d52] disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 text-sm font-medium shrink-0"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  Send
                </button>
              </form>
              <div className="text-[11px] text-slate-500">
                Voice commands: say <span className="font-mono font-semibold">send</span> /{' '}
                <span className="font-mono font-semibold">bhejo</span> to send,{' '}
                <span className="font-mono font-semibold">submit request</span> to submit, or{' '}
                <span className="font-mono font-semibold">end call</span>.
              </div>
            </div>
          </section>

          {/* Right: Structured Confirmation Panel (extracted ONLY from citizen statements) */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5 min-w-0">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-[#0B1F3A] flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-teal-700" aria-hidden="true" />
                  Confirm Extracted Details
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Only facts you provide are captured. Edit anything before submitting.
                </p>
              </div>
              {readyForConfirm && (
                <span className="text-xs font-semibold text-teal-700">Ready to review</span>
              )}
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <label htmlFor="extract-concern" className="block text-xs font-semibold text-slate-700 mb-1">
                  Reported Healthcare Need *
                </label>
                <textarea
                  id="extract-concern"
                  rows={3}
                  value={draft.reportedConcern}
                  onChange={(e) => setDraft((d) => ({ ...d, reportedConcern: e.target.value }))}
                  placeholder="Will fill automatically as you speak or type, or type directly here..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="extract-district" className="block text-xs font-semibold text-slate-700 mb-1">
                    District / Area
                  </label>
                  <select
                    id="extract-district"
                    value={draft.district}
                    onChange={(e) => setDraft((d) => ({ ...d, district: e.target.value }))}
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {DISTRICTS.map((dist) => (
                      <option key={dist} value={dist}>
                        {dist}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="extract-count" className="block text-xs font-semibold text-slate-700 mb-1">
                    Affected Family Members
                  </label>
                  <input
                    id="extract-count"
                    type="number"
                    min={1}
                    max={100}
                    value={draft.affectedCount}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        affectedCount: Math.max(1, Number.parseInt(e.target.value || '1', 10)),
                      }))
                    }
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="extract-location" className="text-xs font-semibold text-slate-700">
                    Location / Village / Relief Shelter *
                  </label>
                  <button
                    type="button"
                    onClick={requestBrowserLocation}
                    className="text-xs font-medium text-teal-700 hover:text-teal-800 inline-flex items-center gap-1"
                  >
                    <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                    Attach GPS
                  </button>
                </div>
                <input
                  id="extract-location"
                  type="text"
                  value={draft.locationText}
                  onChange={(e) => setDraft((d) => ({ ...d, locationText: e.target.value }))}
                  placeholder="Ward, village, landmark, or relief camp name"
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                />
                {gpsStatus && <p className="text-xs text-slate-500 mt-1">{gpsStatus}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="extract-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Name (Optional)
                  </label>
                  <input
                    id="extract-name"
                    type="text"
                    value={draft.personName}
                    onChange={(e) => setDraft((d) => ({ ...d, personName: e.target.value }))}
                    placeholder="Optional"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="extract-contact" className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone / Contact (Optional)
                  </label>
                  <input
                    id="extract-contact"
                    type="text"
                    value={draft.contactDetails}
                    onChange={(e) => setDraft((d) => ({ ...d, contactDetails: e.target.value }))}
                    placeholder="For status follow-up"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Essential Medicine Replenishment & Doctor Review Notes (Non-Prescribing) */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Pill className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    Essential Medicines Running Low (Optional)
                  </span>
                  <span className="text-[11px] text-slate-500">Doctor-reviewed</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_ESSENTIAL_MEDICINE_NEEDS.map((med) => {
                    const active = (draft.medicationNeeds || []).includes(med);
                    return (
                      <button
                        key={med}
                        type="button"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            medicationNeeds: toggleSelection(d.medicationNeeds || [], med),
                          }))
                        }
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {med}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={prescriptionNotes}
                  onChange={(e) => setPrescriptionNotes(e.target.value)}
                  placeholder="Existing prescription name / dosage / allergies (for relief doctor review)"
                  className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500">
                  Safety note: AI never prescribes drugs. Notes are forwarded only to authorised relief clinicians.
                </p>
              </div>

              {/* Consent checkboxes */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={contactConsent}
                    onChange={(e) => setContactConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-700"
                  />
                  <span>
                    I consent to share my contact details with authorised relief workers for
                    healthcare follow-up.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceConsent}
                    onChange={(e) => setVoiceConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-700"
                  />
                  <span>
                    I consent to store the conversation transcript with this request for human
                    review.
                  </span>
                </label>
              </div>

              {/* Deterministic Priority Preview */}
              {draft.reportedConcern.trim().length >= 4 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1">
                  <div className="text-xs text-slate-500">
                    Deterministic Suggested Priority:{' '}
                    <span
                      className={`font-bold ${
                        livePriorityPreview.suggestedPriority === 'CRITICAL'
                          ? 'text-red-700'
                          : livePriorityPreview.suggestedPriority === 'HIGH'
                            ? 'text-amber-700'
                            : 'text-[#0B1F3A]'
                      }`}
                    >
                      {livePriorityPreview.suggestedPriority}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {livePriorityPreview.explanation}
                  </p>
                </div>
              )}

              {submitError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                  {submitError}
                </div>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmSubmit()}
                className="w-full h-11 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50 transition-colors"
              >
                {submitting
                  ? 'Submitting Request...'
                  : mode === 'demo'
                    ? 'Confirm & Submit (Demo Mode)'
                    : 'Confirm & Submit Healthcare Request'}
              </button>

              {/* Safe Interim First-Aid & Emergency Helplines */}
              <div className="bg-[#F3F7FC] border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#0B1F3A] flex items-center gap-1.5">
                    <HeartPulse className="w-4 h-4 text-teal-700" aria-hidden="true" />
                    Emergency Helplines &amp; Safe Interim Care
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {EMERGENCY_HELPLINES.map((hl) => (
                    <a
                      key={hl.number}
                      href={`tel:${hl.number}`}
                      className="bg-white border border-slate-200 rounded-md p-2 text-center hover:border-teal-400 transition-colors"
                    >
                      <div className="text-sm font-bold text-red-700 tabular-nums">{hl.number}</div>
                      <div className="text-[10px] text-slate-600 leading-tight">{hl.label}</div>
                    </a>
                  ))}
                </div>
                {interimCareTips.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {interimCareTips.map((tip) => (
                      <div key={tip.id} className="bg-white border border-slate-200 rounded-md p-2.5 space-y-1">
                        <div className="text-xs font-semibold text-[#0B1F3A]">{tip.title}</div>
                        <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-700">
                          {tip.steps.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                        <div className="text-[10px] text-slate-500">Source: {tip.sourceLabel}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Prominent Full-Width Hospital / Pharmacy Finder Results Showcase (Citizen Portal) */}
      {!submittedResult && activeTab === 'voice' && latestFacilityMessage?.facilities && (
        <section className="bg-white border border-blue-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-lg font-bold text-[#0B1F3A] flex items-center gap-2">
                <Building2 className="w-5 h-5 text-blue-700" aria-hidden="true" />
                Nearest Hospitals &amp; Medical Facilities Found
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {latestFacilityMessage.facilityMeta?.resolvedLabel
                  ? `Search area: ${latestFacilityMessage.facilityMeta.resolvedLabel} · `
                  : ''}
                {latestFacilityMessage.facilityMeta?.operationalCaveat}
              </p>
            </div>
            <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md whitespace-nowrap self-start sm:self-auto">
              {latestFacilityMessage.facilities.length} live results
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {latestFacilityMessage.facilities.map((fac) => (
              <article
                key={`showcase-${fac.id}`}
                className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 font-semibold uppercase">
                        {fac.category}
                      </span>
                      {fac.openNow !== null && (
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            fac.openNow ? 'bg-teal-100 text-teal-900' : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {fac.openNow ? 'Listed Open' : 'Listed Closed'}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs font-bold text-blue-700 bg-white border border-blue-200 px-2 py-0.5 rounded tabular-nums shrink-0">
                      {fac.distanceKm} km
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-[#0B1F3A]">{fac.name}</h4>
                  <p className="text-xs text-slate-600 leading-relaxed">{fac.address}</p>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                  <a
                    href={fac.directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 h-9 px-3 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52] inline-flex items-center justify-center gap-1.5"
                  >
                    <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                    Get Directions
                  </a>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        shelterInfo: `Heading toward ${fac.name}`,
                        locationText: d.locationText || fac.address,
                      }))
                    }
                    className="h-9 px-3 border border-slate-300 bg-white text-slate-800 text-xs font-medium rounded-lg hover:bg-slate-100 whitespace-nowrap"
                  >
                    Note in Request
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* TAB 2: CARETRUTH VERIFIED SERVICE AVAILABILITY */}
      {!submittedResult && activeTab === 'caretruth' && (
        <CitizenCareTruthPanel
          mode={mode}
          gpsCoords={gpsCoords}
          onRequestLocation={() => {
            gpsDeclinedRef.current = false;
            void detectAndPopulateLocation({ silent: false, force: true });
          }}
        />
      )}

      {/* TAB 3: COMPLETE STRUCTURED TEXT REQUEST FORM */}
      {!submittedResult && activeTab === 'form' && (
        <form
          onSubmit={handleConfirmSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 max-w-4xl"
        >
          <div className="border-b border-slate-200 pb-4">
            <h2 className="text-xl font-bold text-[#0B1F3A]">Submit a Healthcare Assistance Request</h2>
            <p className="text-sm text-slate-600 mt-1">
              Provide only accurate details known to you. Missing personal details are optional;
              location and medical concern are required for coordination.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label htmlFor="form-name" className="block text-sm font-medium text-slate-800 mb-1.5">
                Person&apos;s Name (Optional)
              </label>
              <input
                id="form-name"
                type="text"
                value={draft.personName}
                onChange={(e) => setDraft((d) => ({ ...d, personName: e.target.value }))}
                placeholder="Name of affected person or family contact"
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="form-age" className="block text-sm font-medium text-slate-800 mb-1.5">
                Age Group
              </label>
              <select
                id="form-age"
                value={draft.ageGroup}
                onChange={(e) => setDraft((d) => ({ ...d, ageGroup: e.target.value }))}
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {AGE_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="form-district" className="block text-sm font-medium text-slate-800 mb-1.5">
                District
              </label>
              <select
                id="form-district"
                value={draft.district}
                onChange={(e) => setDraft((d) => ({ ...d, district: e.target.value }))}
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {DISTRICTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="form-affected" className="block text-sm font-medium text-slate-800 mb-1.5">
                Number of Affected Family Members
              </label>
              <input
                id="form-affected"
                type="number"
                min={1}
                max={100}
                value={draft.affectedCount}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    affectedCount: Math.max(1, Number.parseInt(e.target.value || '1', 10)),
                  }))
                }
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg tabular-nums"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="form-location" className="text-sm font-medium text-slate-800">
                  Location / Village / Ward *
                </label>
                <button
                  type="button"
                  onClick={requestBrowserLocation}
                  className="text-xs font-medium text-teal-700 hover:text-teal-800 inline-flex items-center gap-1"
                >
                  <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                  Use Device GPS
                </button>
              </div>
              <input
                id="form-location"
                type="text"
                required
                value={draft.locationText}
                onChange={(e) => setDraft((d) => ({ ...d, locationText: e.target.value }))}
                placeholder="Street, village, ward, or nearest recognizable landmark"
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
              />
              {gpsStatus && <p className="text-xs text-slate-500 mt-1">{gpsStatus}</p>}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="form-shelter" className="block text-sm font-medium text-slate-800 mb-1.5">
                Shelter or Relief Camp Information (Optional)
              </label>
              <input
                id="form-shelter"
                type="text"
                value={draft.shelterInfo}
                onChange={(e) => setDraft((d) => ({ ...d, shelterInfo: e.target.value }))}
                placeholder="e.g., Government School Shelter, Community Hall, or staying at home"
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="form-concern" className="block text-sm font-medium text-slate-800 mb-1.5">
                Reported Symptoms or Healthcare Need *
              </label>
              <textarea
                id="form-concern"
                required
                rows={4}
                value={draft.reportedConcern}
                onChange={(e) => setDraft((d) => ({ ...d, reportedConcern: e.target.value }))}
                placeholder="Describe symptoms, missing essential medications, wound care, or maternal/elderly healthcare needs..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Warning Signs Checkboxes */}
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-slate-800">
              Are any of these urgent warning signs present right now?
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {WARNING_SIGN_OPTIONS.map((sign) => (
                <label
                  key={sign}
                  className="flex items-center gap-2.5 p-2.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer text-sm text-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={draft.warningSigns.includes(sign)}
                    onChange={() =>
                      setDraft((d) => ({
                        ...d,
                        warningSigns: toggleSelection(d.warningSigns, sign),
                      }))
                    }
                    className="rounded border-slate-300 text-red-700"
                  />
                  <span>{sign}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Vulnerability Checkboxes */}
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-slate-800">
              Vulnerable Individuals Present (Select any that apply)
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {VULNERABILITY_OPTIONS.map((vuln) => (
                <label
                  key={vuln}
                  className="flex items-center gap-2.5 p-2.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer text-sm text-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={draft.vulnerabilities.includes(vuln)}
                    onChange={() =>
                      setDraft((d) => ({
                        ...d,
                        vulnerabilities: toggleSelection(d.vulnerabilities, vuln),
                      }))
                    }
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>{vuln}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Essential Medicine Needs (For Doctor / Pharmacist Review) */}
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-slate-800">
              Essential Medicines Needed / Replenishment (For Doctor &amp; Relief Pharmacist Review)
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {COMMON_ESSENTIAL_MEDICINE_NEEDS.map((med) => (
                <label
                  key={med}
                  className="flex items-center gap-2.5 p-2.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer text-sm text-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={(draft.medicationNeeds || []).includes(med)}
                    onChange={() =>
                      setDraft((d) => ({
                        ...d,
                        medicationNeeds: toggleSelection(d.medicationNeeds || [], med),
                      }))
                    }
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>{med}</span>
                </label>
              ))}
            </div>
            <input
              type="text"
              value={prescriptionNotes}
              onChange={(e) => setPrescriptionNotes(e.target.value)}
              placeholder="Existing prescription name, dosage, or drug allergies (optional, verified by clinician)"
              className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
            />
          </fieldset>

          {/* Contact & Consent */}
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <div>
              <label htmlFor="form-contact" className="block text-sm font-medium text-slate-800 mb-1.5">
                Contact Phone or Email (Optional, requires consent below)
              </label>
              <input
                id="form-contact"
                type="text"
                value={draft.contactDetails}
                onChange={(e) => setDraft((d) => ({ ...d, contactDetails: e.target.value }))}
                placeholder="Phone number or email for relief coordinator follow-up"
                className="w-full sm:max-w-md h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={contactConsent}
                onChange={(e) => setContactConsent(e.target.checked)}
                className="mt-1 rounded border-slate-300 text-teal-700"
              />
              <span>
                I consent to share my contact details solely with authorised relief coordinators
                for follow-up on this request.
              </span>
            </label>
          </div>

          {submitError && (
            <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3.5">
              {submitError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="text-xs text-slate-600">
              Suggested priority:{' '}
              <strong
                className={
                  livePriorityPreview.suggestedPriority === 'CRITICAL'
                    ? 'text-red-700'
                    : livePriorityPreview.suggestedPriority === 'HIGH'
                      ? 'text-amber-700'
                      : 'text-[#0B1F3A]'
                }
              >
                {livePriorityPreview.suggestedPriority}
              </strong>{' '}
              (human-reviewed by relief coordinators)
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-3 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Submitting...' : 'Submit Healthcare Request'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: PRIVACY-PRESERVING CITIZEN REQUEST TRACKER */}
      {activeTab === 'track' && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div>
            <h2 className="text-xl font-bold text-[#0B1F3A]">Track Your Healthcare Request</h2>
            <p className="text-sm text-slate-600 mt-1">
              Enter your unique Request Reference Number to view status updates, coordinator
              follow-up notes, and notification delivery status. Personal contact and precise
              location details remain protected.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleTrackLookup();
            }}
            className="flex flex-col sm:flex-row gap-3 max-w-2xl"
          >
            <label htmlFor="track-ref-input" className="sr-only">
              Request Reference Number
            </label>
            <input
              id="track-ref-input"
              type="text"
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
              placeholder="Enter reference code (e.g., AR-DEMO-20261212-CR01)"
              className="flex-1 h-11 px-4 text-sm font-mono border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={trackLoading}
              className="h-11 px-6 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {trackLoading ? 'Looking up...' : 'Check Status'}
            </button>
          </form>

          {requestHistory.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                Your Submitted Requests (This Browser):
              </div>
              <div className="flex flex-wrap gap-2">
                {requestHistory.map((item) => (
                  <button
                    key={item.referenceCode}
                    type="button"
                    onClick={() => void handleTrackLookup(item.referenceCode)}
                    className="px-3 py-1.5 text-xs font-mono bg-[#F3F7FC] border border-slate-300 text-[#0B1F3A] rounded-md hover:bg-slate-100 transition-colors"
                  >
                    {item.referenceCode} ({item.district})
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'demo' && (
            <div className="space-y-2">
              <div className="text-xs text-slate-500">
                Sample synthetic DEMO DATA reference numbers:
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  'AR-DEMO-20261212-CR01',
                  'AR-DEMO-20261212-HI02',
                  'AR-DEMO-20261212-HI03',
                  'AR-DEMO-20261212-NM04',
                ].map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => void handleTrackLookup(code)}
                    className="px-3 py-1.5 text-xs font-mono bg-amber-50 border border-amber-200 text-amber-900 rounded-md hover:bg-amber-100 transition-colors"
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          )}

          {trackError && (
            <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-4">
              {trackError}
            </div>
          )}

          {tracked && (
            <div className="border-t border-slate-200 pt-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500 flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-800">
                      {tracked.request.referenceCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{tracked.request.district}</span>
                    {tracked.request.isDemo && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-bold text-amber-800">DEMO DATA</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-2xl font-bold text-[#0B1F3A] mt-1">
                    Current Status: <span className="text-teal-700">{tracked.request.status}</span>
                  </h3>
                </div>
                <div className="text-sm text-slate-600 tabular-nums">
                  Assigned Coordinator:{' '}
                  <span className="font-semibold text-slate-900">
                    {tracked.request.assignedWorkerName}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm border-y border-slate-200 py-5">
                <div>
                  <div className="text-xs text-slate-500">Priority Classification</div>
                  <div className="font-bold text-slate-900 mt-1">
                    {tracked.request.reviewedPriority || tracked.request.suggestedPriority}
                    {tracked.request.reviewedPriority ? ' (Human-Reviewed)' : ' (Suggested)'}
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {tracked.request.priorityExplanation}
                  </p>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Reported Healthcare Concern</div>
                  <p className="text-slate-800 mt-1 leading-relaxed">
                    {tracked.request.reportedConcern}
                  </p>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Protected Summary</div>
                  <div className="mt-1 space-y-1 text-xs text-slate-700 tabular-nums">
                    <div>Affected members: {tracked.request.affectedCount}</div>
                    <div>Contact: {tracked.request.contactMasked}</div>
                    <div>
                      Submitted: {new Date(tracked.request.createdAt).toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>

              {/* Follow-up & Notification Timeline */}
              {tracked.request.voiceTranscript && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
                  <h4 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-1.5">
                    <History className="w-4 h-4 text-teal-700" aria-hidden="true" />
                    Recorded Voice &amp; Conversation Transcript
                  </h4>
                  <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed max-h-56 overflow-y-auto">
                    {tracked.request.voiceTranscript}
                  </pre>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">Coordination Timeline</h4>
                  {tracked.updates.length === 0 ? (
                    <p className="text-xs text-slate-500">No coordinator updates recorded yet.</p>
                  ) : (
                    <ul className="space-y-3">
                      {tracked.updates.map((u) => (
                        <li key={u.id} className="border-b border-slate-100 pb-3 text-sm">
                          <div className="text-xs text-slate-500 tabular-nums">
                            {new Date(u.createdAt).toLocaleString()} · {u.authorName}
                            {u.newStatus ? ` · Status: ${u.newStatus}` : ''}
                          </div>
                          <p className="text-slate-800 mt-1">{u.note}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-3">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">Notification Delivery Log</h4>
                  {tracked.notifications.length === 0 ? (
                    <p className="text-xs text-slate-500">No notifications dispatched yet.</p>
                  ) : (
                    <ul className="space-y-3">
                      {tracked.notifications.map((n) => (
                        <li key={n.id} className="border-b border-slate-100 pb-3 text-sm">
                          <div className="text-xs text-slate-500 tabular-nums">
                            {n.channel.toUpperCase()} ({n.provider}) ·{' '}
                            <span
                              className={`font-semibold ${
                                n.deliveryStatus === 'delivered'
                                  ? 'text-teal-700'
                                  : n.deliveryStatus === 'sent'
                                    ? 'text-[#0B1F3A]'
                                    : 'text-red-700'
                              }`}
                            >
                              {n.deliveryStatus.toUpperCase()}
                            </span>{' '}
                            · {new Date(n.createdAt).toLocaleString()}
                          </div>
                          <p className="text-slate-800 mt-1">{n.message}</p>
                          {n.providerError && (
                            <p className="text-xs text-red-700 mt-1">{n.providerError}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Quick link to Verified Health Guidance */}
      <section className="bg-[#F3F7FC] border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-[#0B1F3A]">
            Need verified flood-health, safe drinking water, or wound-care precautions?
          </h3>
          <p className="text-sm text-slate-600 mt-0.5">
            Browse guidance sourced strictly from WHO, NDMA, MoHFW, NCDC, NHM, UNICEF, and IFRC
            with full citations and read-aloud audio.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateGuidance}
          className="px-4 py-2.5 bg-white border border-slate-300 text-sm font-semibold text-[#0B1F3A] rounded-lg hover:bg-slate-50 inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          Open Guidance Centre
          <ExternalLink className="w-4 h-4" aria-hidden="true" />
        </button>
      </section>
    </div>
  );
}
