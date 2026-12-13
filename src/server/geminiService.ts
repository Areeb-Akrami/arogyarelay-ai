import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  canonicalizeDistrict,
  deterministicExtractFromTranscript,
  isHeadacheWithoutChestSymptoms,
  type ExtractedRequestDraft,
} from '../lib/requestExtraction.ts';
import { EMERGENCY_WARNING_TEXT, evaluateRequestPriority } from '../lib/priorityEngine.ts';
import {
  detectCareTruthServiceIntent,
  detectFacilitySearchIntent,
  detectStatusCheckIntent,
  type FacilityCategory,
} from '../lib/agentIntents.ts';
import { parseVoiceCommand } from '../lib/voiceCommands.ts';
import type {
  AgentStepRecord,
  CareTruthFacilityView,
  CareTruthFallbackResponse,
  StatusCheckSnapshot,
} from '../types.ts';
import {
  searchNearbyFacilities,
  type NearbyFacility,
} from './facilitySearchService.ts';
import { generateWithOllama } from './localModelService.ts';

function getGeminiApiKey(): string {
  return process.env['GEMINI_API_KEY']?.trim() ?? '';
}

export const isGeminiConfigured = (): boolean => {
  const apiKey = getGeminiApiKey();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
};

let geminiCooldownUntil = 0;
let geminiCooldownKey = '';
let geminiCooldownReason = '';

export function isGeminiInCooldown(): boolean {
  const apiKey = getGeminiApiKey();
  if (apiKey !== geminiCooldownKey) {
    geminiCooldownUntil = 0;
    geminiCooldownKey = apiKey;
    geminiCooldownReason = '';
    return false;
  }
  return Date.now() < geminiCooldownUntil;
}

export function getGeminiCooldownReason(): string {
  return geminiCooldownReason;
}

export function noteGeminiFailure(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? 'Gemini request failed');
  const isQuotaOrKeyError =
    /(429|RESOURCE_EXHAUSTED|quota|API_KEY_INVALID|API key not valid|403|401)/i.test(msg);
  if (isQuotaOrKeyError) {
    geminiCooldownKey = getGeminiApiKey();
    geminiCooldownUntil = Date.now() + 120_000;
    geminiCooldownReason = msg.includes('RESOURCE_EXHAUSTED')
      ? 'Gemini quota exhausted'
      : 'Gemini API unavailable';
  }
  return msg;
}
let cachedClientKey = '';
let cachedDefaultAi: GoogleGenAI | null = null;
let cachedV1BetaAi: GoogleGenAI | null = null;

function getGeminiClient(apiVersion?: 'v1beta'): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Gemini API key is not configured on the server.');
  }
  if (apiKey !== cachedClientKey) {
    cachedClientKey = apiKey;
    cachedDefaultAi = null;
    cachedV1BetaAi = null;
  }
  if (apiVersion === 'v1beta') {
    if (!cachedV1BetaAi) {
      cachedV1BetaAi = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return cachedV1BetaAi;
  }
  if (!cachedDefaultAi) {
    cachedDefaultAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedDefaultAi;
}

export interface VoiceTurnResult {
  reply: string;
  immediateEmergencyWarning: boolean;
  emergencyMessage: string | null;
  readyForConfirmation: boolean;
  extractedDraft: ExtractedRequestDraft;
  providerUsed: 'gemini' | 'ollama' | 'deterministic_fallback';
  modelUsed?: string;
  fallbackNotice?: string | null;
  agentSteps?: AgentStepRecord[];
  facilities?: NearbyFacility[];
  careTruthFacilities?: CareTruthFacilityView[];
  careTruthServiceCode?: string;
  careTruthFallback?: CareTruthFallbackResponse | null;
  statusSnapshot?: StatusCheckSnapshot | null;
  shouldAutoSubmit?: boolean;
  facilitySearchMeta?: {
    query: string;
    resolvedLabel: string;
    providerUsed: 'google_places' | 'openstreetmap';
    operationalCaveat: string;
  } | null;
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  kn: 'Kannada (ಕನ್ನಡ)',
  hi: 'Hindi (हिन्दी)',
};

function buildIntakeSystemInstruction(language: string): string {
  return `You are ArogyaRelay AI, a warm, fast 1-to-1 voice healthcare assistant speaking directly with a citizen during a disaster (like a live phone call).
CONVERSATION STYLE:
- Speak naturally like a calm, caring human coordinator in 1 or 2 short spoken sentences (no bullet symbols, markdown, or form labels).
- If the citizen greets you, reply warmly and ask how they and their family are doing.
- Always respond strictly in natural, clear everyday ${LANGUAGE_NAMES[language] ?? 'English'} (if Hindi, use natural words like 'सिर में दर्द', 'बुखार', 'अस्पताल', 'दवाई'; never invent strange phrases like 'साड़ी' or 'कठिन दर्द').
STRICT SAFETY RULES:
1. NEVER diagnose a medical condition or prescribe medicine.
2. NEVER promise that an ambulance or rescue team has been dispatched.
3. Ask ONLY ONE short follow-up question at a time.
4. Only trigger an emergency 108/112 warning if the citizen actually reports severe breathing difficulty, chest/heart pain, unconsciousness, heavy bleeding, seizures, drowning, snakebite, or an obstetric emergency. NOTE: headache ("sir mein dard", "sar dard") is NOT chest pain or a heart attack—for headache set reportedConcern to "Headache (sir mein dard)" or "सिर में दर्द" (never "कठिन दर्द" or chest pain) and reply warmly asking for severity and location.
5. Extract ONLY facts explicitly stated by the citizen. Copy their real symptom into reportedConcern—never invent symptoms or locations. Leave unstated fields as "" or [].
6. Capture medicationNeeds when chronic medicines are running low. Once concern + location are known and at least 2 citizen turns occurred, set readyForConfirmation = true and ask if they want to submit/report the request now.
7. AGENTIC TOOL USE: If the citizen asks for nearby hospitals, clinics, or pharmacies, set agentAction = "search_facilities", facilityType = "hospital" | "clinic" | "pharmacy", and facilityQuery to the mentioned place (or "" if none). Otherwise set agentAction = "none".
8. NEVER claim "your request has been submitted/recorded/logged/filed" or invent a reference number. Submission only completes via the confirmation tool. Before submission, ask "Should I submit your request now?" when readyForConfirmation is true.`;
}

interface RawIntakeExtraction {
  reply?: unknown;
  readyForConfirmation?: unknown;
  agentAction?: unknown;
  facilityType?: unknown;
  facilityQuery?: unknown;
  personName?: unknown;
  ageGroup?: unknown;
  locationText?: unknown;
  district?: unknown;
  shelterInfo?: unknown;
  reportedConcern?: unknown;
  warningSigns?: unknown;
  vulnerabilities?: unknown;
  medicationNeeds?: unknown;
  affectedCount?: unknown;
  contactDetails?: unknown;
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
}

function parseIntakeJson(rawText: string): RawIntakeExtraction {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned || '{}') as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Model returned non-object JSON payload.');
  }
  return parsed as RawIntakeExtraction;
}

function finalizeIntakeTurnResult(params: {
  parsed: RawIntakeExtraction;
  baselineDraft: ExtractedRequestDraft;
  language: 'en' | 'kn' | 'hi';
  providerUsed: 'gemini' | 'ollama';
  modelUsed: string;
  fallbackNotice?: string | null;
}): VoiceTurnResult {
  const { parsed, baselineDraft, language, providerUsed, modelUsed, fallbackNotice = null } = params;

  const parsedAffected =
    typeof parsed.affectedCount === 'number' && Number.isFinite(parsed.affectedCount)
      ? Math.round(parsed.affectedCount)
      : Number.parseInt(String(parsed.affectedCount ?? ''), 10);

  const headacheOnly = isHeadacheWithoutChestSymptoms(baselineDraft.reportedConcern);
  let extractedConcern = asTrimmedString(parsed.reportedConcern) || baselineDraft.reportedConcern;
  let mergedWarnings = Array.from(
    new Set([...(baselineDraft.warningSigns ?? []), ...asStringArray(parsed.warningSigns)]),
  ).filter(Boolean);

  if (headacheOnly) {
    if (/(chest pain|heart attack|cardiac|कठिन दर्द)/i.test(extractedConcern)) {
      extractedConcern =
        language === 'hi'
          ? 'सिर में दर्द (Headache)'
          : language === 'kn'
            ? 'ತಲೆನೋವು (Headache)'
            : baselineDraft.reportedConcern || 'Headache';
    }
    mergedWarnings = mergedWarnings.filter((w) => !/(chest pain|heart|cardiac)/i.test(w));
  }

  const parsedCanonicalDistrict = canonicalizeDistrict(asTrimmedString(parsed.district));
  const resolvedDistrict =
    baselineDraft.district && baselineDraft.district !== 'Unspecified'
      ? baselineDraft.district
      : parsedCanonicalDistrict !== 'Unspecified'
        ? parsedCanonicalDistrict
        : 'Unspecified';

  const mergedDraft: ExtractedRequestDraft = {
    personName: asTrimmedString(parsed.personName) || baselineDraft.personName,
    ageGroup: asTrimmedString(parsed.ageGroup) || baselineDraft.ageGroup || 'Not specified',
    locationText: asTrimmedString(parsed.locationText) || baselineDraft.locationText,
    district: resolvedDistrict,
    shelterInfo: asTrimmedString(parsed.shelterInfo) || baselineDraft.shelterInfo,
    reportedConcern: extractedConcern,
    warningSigns: mergedWarnings,
    vulnerabilities: Array.from(
      new Set([...(baselineDraft.vulnerabilities ?? []), ...asStringArray(parsed.vulnerabilities)]),
    ).filter(Boolean),
    medicationNeeds: Array.from(
      new Set([...(baselineDraft.medicationNeeds ?? []), ...asStringArray(parsed.medicationNeeds)]),
    ).filter(Boolean),
    affectedCount:
      Number.isFinite(parsedAffected) && parsedAffected >= 1
        ? Math.min(50, parsedAffected)
        : baselineDraft.affectedCount,
    preferredLanguage: language,
    contactDetails: asTrimmedString(parsed.contactDetails) || baselineDraft.contactDetails,
  };

  const reEvaluated = evaluateRequestPriority({
    reportedConcern: mergedDraft.reportedConcern,
    warningSigns: mergedDraft.warningSigns,
    vulnerabilities: mergedDraft.vulnerabilities,
    affectedCount: mergedDraft.affectedCount,
    ageGroup: mergedDraft.ageGroup,
  });

  let reply = asTrimmedString(parsed.reply) || 'Thank you. Please review your details below.';
  if (
    headacheOnly &&
    (/(heart attack|chest pain|108|112|emergency|आपातकालीन|ತುರ್ತು|साड़ी|कठिन)/i.test(reply) ||
      (providerUsed === 'ollama' && language === 'hi' && !/(सिर|सर)/i.test(reply)))
  ) {
    reply =
      language === 'hi'
        ? 'समझ गया, आपको सिर में दर्द है। कृपया बताएं यह कब से है और आप किस शहर, गांव या राहत शिविर में हैं?'
        : language === 'kn'
          ? 'ಅರ್ಥವಾಯಿತು, ನಿಮಗೆ ತಲೆನೋವು ಇದೆ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಸ್ಥಳ, ಗ್ರಾಮ ಅಥವಾ ಶಿಬಿರದ ಹೆಸರನ್ನು ತಿಳಿಸಿ.'
          : 'I understand you have a headache. Please share your city, area, or shelter so I can help log your request or find nearby care.';
  } else if (
    reEvaluated.immediateEmergencyWarning &&
    !/(108|112|emergency|आपातकालीन|ತುರ್ತು)/i.test(reply)
  ) {
    const locationFollowUp = mergedDraft.locationText
      ? ''
      : language === 'hi'
        ? ' यदि बात करना सुरक्षित है, तो कृपया अपना स्थान या जिला बताएं।'
        : language === 'kn'
          ? ' ಮಾತನಾಡುವುದು ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ, ದಯವಿಟ್ಟು ನಿಮ್ಮ ಸ್ಥಳ ಅಥವಾ ಜಿಲ್ಲೆಯನ್ನು ತಿಳಿಸಿ.'
          : ' If it is safe to talk, tell me your location or shelter.';
    reply = `${EMERGENCY_WARNING_TEXT[language] ?? EMERGENCY_WARNING_TEXT.en}${locationFollowUp}`;
  } else if (
    /(?:(?:your|the)\s+(?:healthcare\s+)?request\s+(?:has\s+been|is|was)\s+(?:successfully\s+)?(?:submitted|recorded|logged|filed)|(?:i|we)\s+have\s+(?:officially\s+)?(?:submitted|recorded|logged|filed)\s+your\s+(?:healthcare\s+)?request|अनुरोध\s+(?:सफलतापूर्वक\s+)?(?:दर्ज|सबमिट)\s+हो\s+गया)/i.test(
      reply,
    )
  ) {
    reply =
      language === 'hi'
        ? 'आपका विवरण तैयार है, लेकिन अभी सबमिट नहीं हुआ है। सबमिट करने के लिए "submit request" बोलें या नीचे Confirm & Submit बटन दबाएँ।'
        : language === 'kn'
          ? 'ನಿಮ್ಮ ವಿವರಗಳು ಸಿದ್ಧವಾಗಿವೆ, ಆದರೆ ಇನ್ನೂ ಸಲ್ಲಿಸಲಾಗಿಲ್ಲ. ಸಲ್ಲಿಸಲು "submit request" ಎಂದು ಹೇಳಿ ಅಥವಾ Confirm & Submit ಬಟನ್ ಒತ್ತಿರಿ.'
          : 'Your details are ready, but NOT submitted yet. Say "submit request" or tap Confirm & Submit below to record it now.';
  }

  return {
    reply,
    immediateEmergencyWarning: reEvaluated.immediateEmergencyWarning,
    emergencyMessage: reEvaluated.immediateEmergencyWarning
      ? EMERGENCY_WARNING_TEXT[language] ?? EMERGENCY_WARNING_TEXT.en
      : null,
    readyForConfirmation: Boolean(parsed.readyForConfirmation),
    extractedDraft: mergedDraft,
    providerUsed,
    modelUsed,
    fallbackNotice,
  };
}

function buildDeterministicFallbackTurn(params: {
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  language: 'en' | 'kn' | 'hi';
  baselineDraft: ExtractedRequestDraft;
  immediateEmergencyWarning: boolean;
  fallbackNotice?: string | null;
}): VoiceTurnResult {
  const { messages, language, baselineDraft, immediateEmergencyWarning, fallbackNotice = null } =
    params;
  const userMessages = messages.filter((m) => m.role === 'user');
  const userCount = userMessages.length;
  const lastUserText = userMessages[userMessages.length - 1]?.text.trim() ?? '';
  const isPureGreeting =
    /^(?:hi|hello|hey|namaste|namaskara|good morning|good evening|how are you|kya haal|kaise ho)[.!?,\s]*$/i.test(
      lastUserText,
    );
  let reply = '';
  let readyForConfirmation = false;

  if (immediateEmergencyWarning) {
    reply = `${EMERGENCY_WARNING_TEXT[language] ?? EMERGENCY_WARNING_TEXT.en} If you are safe to talk, tell me your location or shelter so relief workers can note your request.`;
    readyForConfirmation = Boolean(baselineDraft.locationText);
  } else if (isPureGreeting && userCount === 1) {
    reply =
      language === 'kn'
        ? 'ನಮಸ್ಕಾರ, ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ ಮತ್ತು ನಿಮ್ಮೊಂದಿಗೆ ಇದ್ದೇನೆ. ನಿಮಗೆ ಅಥವಾ ನಿಮ್ಮ ಕುಟುಂಬದ ಯಾರಿಗಾದರೂ ಈಗ ಯಾವ ವೈದ್ಯಕೀಯ ಸಹಾಯ ಅಥವಾ ಔಷಧಿಯ ಅಗತ್ಯವಿದೆ?'
        : language === 'hi'
          ? 'नमस्कार, मैं बिल्कुल ठीक हूँ और आपकी मदद के लिए यहीं हूँ। अभी आपको या आपके परिवार में किसी को किस स्वास्थ्य सहायता या नियमित दवाई की आवश्यकता है?'
          : 'Namaskara! I am doing well and right here with you. How are you and your family feeling right now—does anyone need medical help or regular medicines?';
  } else if (!baselineDraft.reportedConcern || isPureGreeting) {
    reply =
      language === 'kn'
        ? 'ನಮಸ್ಕಾರ. ನಿಮಗೆ ಅಥವಾ ನಿಮ್ಮ ಕುಟುಂಬದ ಯಾರಿಗಾದರೂ ಯಾವ ರೀತಿಯ ವೈದ್ಯಕೀಯ ಸಹಾಯ ಬೇಕಾಗಿದೆ?'
        : language === 'hi'
          ? 'नमस्कार। आपको या आपके परिवार में किसी को किस प्रकार की चिकित्सा सहायता की आवश्यकता है?'
          : 'Namaskara. Please tell me what medical concern or healthcare assistance you or your family need.';
  } else if (!baselineDraft.locationText) {
    reply =
      language === 'kn'
        ? 'ದಯವಿಟ್ಟು ನಿಮ್ಮ ಪ್ರಸ್ತುತ ಸ್ಥಳ, ಜಿಲ್ಲೆ ಅಥವಾ ಪರಿಹಾರ ಶಿಬಿರದ ಹೆಸರನ್ನು ತಿಳಿಸಿ.'
        : language === 'hi'
          ? 'कृपया अपना वर्तमान स्थान, जिला या राहत शिविर का नाम बताएं।'
          : 'Thank you. Where are you currently located (village/ward, district, or relief shelter)?';
  } else if (userCount < 3) {
    reply =
      language === 'kn'
        ? 'ನಿಮ್ಮೊಂದಿಗೆ ಎಷ್ಟು ಮಂದಿ ಇದ್ದಾರೆ ಮತ್ತು ಅವರಲ್ಲಿ ವೃದ್ಧರು, ಚಿಕ್ಕ ಮಕ್ಕಳು ಅಥವಾ ಗರ್ಭಿಣಿಯರು ಇದ್ದಾರೆಯೇ?'
        : language === 'hi'
          ? 'आपके साथ कितने लोग प्रभावित हैं, और क्या उनमें कोई बुजुर्ग, छोटा बच्चा या गर्भवती महिला है?'
          : 'How many family members need assistance, and are there any elderly people, young children, pregnant women, or people needing regular medicines?';
  } else {
    reply =
      language === 'kn'
        ? 'ಧನ್ಯವಾದಗಳು. ನಿಮ್ಮ ವಿವರಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಕೆಳಗಿನ ಸಾರಾಂಶವನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಸಲ್ಲಿಸಲು ದೃಢೀಕರಿಸಿ.'
        : language === 'hi'
          ? 'धन्यवाद। आपके विवरण तैयार कर लिए गए हैं। कृपया नीचे दिए गए सारांश की जांच करें और जमा करने की पुष्टि करें।'
          : 'Thank you. I have organised the details you shared. Please review and confirm the extracted summary below before submitting your request.';
    readyForConfirmation = true;
  }

  return {
    reply,
    immediateEmergencyWarning,
    emergencyMessage: immediateEmergencyWarning
      ? EMERGENCY_WARNING_TEXT[language] ?? EMERGENCY_WARNING_TEXT.en
      : null,
    readyForConfirmation,
    extractedDraft: baselineDraft,
    providerUsed: 'deterministic_fallback',
    fallbackNotice,
  };
}

function formatFacilitiesSpokenReply(params: {
  facilities: NearbyFacility[];
  resolvedLabel: string;
  facilityType: FacilityCategory;
  language: 'en' | 'kn' | 'hi';
  emergencyPrefix: string | null;
}): string {
  const { facilities, resolvedLabel, facilityType, language, emergencyPrefix } = params;
  const noun =
    facilityType === 'pharmacy'
      ? language === 'hi'
        ? 'फार्मेसी / मेडिकल स्टोर'
        : language === 'kn'
          ? 'ಮೆಡಿಕಲ್ ಸ್ಟೋರ್ / ಫಾರ್ಮಸಿ'
          : 'pharmacies'
      : facilityType === 'clinic'
        ? language === 'hi'
          ? 'क्लिनिक'
          : language === 'kn'
            ? 'ಕ್ಲಿನಿಕ್‌ಗಳು'
            : 'clinics'
        : language === 'hi'
          ? 'अस्पताल'
          : language === 'kn'
            ? 'ಆಸ್ಪತ್ರೆಗಳು'
            : 'hospitals';

  if (facilities.length === 0) {
    const emptyMsg =
      language === 'hi'
        ? `${resolvedLabel} के आसपास मुझे कोई ${noun} नहीं मिला। कृपया नजदीकी प्रमुख शहर का नाम बताएं या 108/112 पर कॉल करें।`
        : language === 'kn'
          ? `${resolvedLabel} ಸುತ್ತಮುತ್ತ ಯಾವುದೇ ${noun} ಪತ್ತೆಯಾಗಿಲ್ಲ. ದಯವಿಟ್ಟು ಹತ್ತಿರದ ಪ್ರಮುಖ ಪಟ್ಟಣದ ಹೆಸರು ತಿಳಿಸಿ ಅಥವಾ 108/112 ಗೆ ಕರೆ ಮಾಡಿ.`
          : `I could not find listed ${noun} near ${resolvedLabel}. Please share a nearby town or landmark, or call 108 or 112 for emergency help.`;
    return emergencyPrefix ? `${emergencyPrefix} ${emptyMsg}` : emptyMsg;
  }

  const topList = facilities
    .slice(0, 3)
    .map((f, idx) => `${idx + 1}. ${f.name} at ${f.address} (${f.distanceKm} km away)`)
    .join('; ');

  const mainMsg =
    language === 'hi'
      ? `${resolvedLabel} के पास सबसे नज़दीकी ${noun} ये हैं: ${topList}. मैंने नीचे कार्ड में दिशा-निर्देश दिखाए हैं—जाने से पहले स्थानीय स्थिति की पुष्टि करें।`
      : language === 'kn'
        ? `${resolvedLabel} ಹತ್ತಿರದ ಪ್ರಮುಖ ${noun} ಇವು: ${topList}. ದಾರಿ ವಿವರಗಳನ್ನು ಕೆಳಗಿನ ಕಾರ್ಡ್‌ನಲ್ಲಿ ತೋರಿಸಲಾಗಿದೆ.`
        : `Here are the nearest ${noun} near ${resolvedLabel}: ${topList}. I have shown directions below—please call ahead or confirm local road access if flooding is active.`;

  return emergencyPrefix ? `${emergencyPrefix} ${mainMsg}` : mainMsg;
}

async function applyAgenticFacilityTool(params: {
  result: VoiceTurnResult;
  parsed?: RawIntakeExtraction;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  language: 'en' | 'kn' | 'hi';
  userCoords?: { lat: number; lng: number } | null;
  currentDraft?: { locationText?: string; district?: string };
}): Promise<VoiceTurnResult> {
  const { result, parsed, messages, language, userCoords, currentDraft } = params;
  const userMessages = messages.filter((m) => m.role === 'user');
  const lastUserText = userMessages[userMessages.length - 1]?.text ?? '';
  const prevAssistantText =
    [...messages].reverse().find((m) => m.role === 'assistant')?.text ?? '';

  const fallbackLocation =
    result.extractedDraft.locationText || currentDraft?.locationText || '';
  const fallbackDistrict =
    result.extractedDraft.district !== 'Unspecified'
      ? result.extractedDraft.district
      : currentDraft?.district || '';

  const detIntent = detectFacilitySearchIntent(
    lastUserText,
    fallbackLocation,
    fallbackDistrict,
  );

  // Also trigger follow-up search if assistant just asked for location for a hospital search
  const assistantAskedLocationForHospital =
    /(hospital|clinic|pharmacy|अस्पताल|ಆಸ್ಪತ್ರೆ)/i.test(prevAssistantText) &&
    /(location|where are you|city|area|gps|स्थान|ಸ್ಥಳ)/i.test(prevAssistantText) &&
    Boolean(fallbackLocation || (fallbackDistrict && fallbackDistrict !== 'Unspecified') || userCoords);

  const llmWantsSearch = asTrimmedString(parsed?.agentAction) === 'search_facilities';
  const shouldSearch =
    detIntent.shouldSearchFacilities || llmWantsSearch || assistantAskedLocationForHospital;

  const agentSteps: AgentStepRecord[] = [
    {
      tool: 'evaluate_priority',
      status: 'completed',
      summary: result.immediateEmergencyWarning
        ? 'Emergency warning rules matched — immediate 108/112 guidance prioritised.'
        : 'Deterministic safety triage rules evaluated.',
    },
  ];

  if (!shouldSearch) {
    return { ...result, agentSteps };
  }

  const rawFacilityType = asTrimmedString(parsed?.facilityType);
  const facilityType: FacilityCategory =
    detIntent.shouldSearchFacilities
      ? detIntent.facilityType
      : rawFacilityType === 'pharmacy' || rawFacilityType === 'clinic' || rawFacilityType === 'hospital'
        ? rawFacilityType
        : 'hospital';

  const explicitSelfGpsCue =
    /\b(?:near\s+me|my\s+location|current\s+location|around\s+here|right\s+here|gps|paas|nazdeek|मेरे\s+पास|ನನ್ನ\s+ಹತ್ತಿರ)\b/i.test(
      lastUserText,
    );

  const hasCoords =
    typeof userCoords?.lat === 'number' && typeof userCoords?.lng === 'number';

  const explicitPlaceInMsg =
    detIntent.locationQuery &&
    detIntent.locationQuery !== fallbackLocation &&
    detIntent.locationQuery !== fallbackDistrict;

  const queryCandidate =
    explicitSelfGpsCue && hasCoords && !explicitPlaceInMsg
      ? ''
      : detIntent.locationQuery ||
        asTrimmedString(parsed?.facilityQuery) ||
        fallbackLocation ||
        (fallbackDistrict && fallbackDistrict !== 'Unspecified' ? fallbackDistrict : '');

  if (!queryCandidate && !hasCoords) {
    agentSteps.push({
      tool: 'search_nearby_facilities',
      status: 'needs_location',
      summary: 'Waiting for citizen city, area, or GPS to search live hospitals.',
    });
    const askLoc =
      language === 'hi'
        ? 'आपके नज़दीकी अस्पताल या मेडिकल स्टोर खोजने के लिए कृपया अपना शहर, क्षेत्र या शिविर का नाम बताएं, या Auto-Detect Location दबाएं।'
        : language === 'kn'
          ? 'ನಿಮ್ಮ ಹತ್ತಿರದ ಆಸ್ಪತ್ರೆ ಅಥವಾ ಮೆಡಿಕಲ್ ಸ್ಟೋರ್ ಹುಡುಕಲು ದಯವಿಟ್ಟು ನಿಮ್ಮ ನಗರ, ಪ್ರದೇಶ ಅಥವಾ ಕ್ಯಾಂಪ್ ಹೆಸರನ್ನು ತಿಳಿಸಿ, ಅಥವಾ Auto-Detect Location ಒತ್ತಿರಿ.'
          : 'To find the nearest hospitals right now, please tell me your city or area—or click Auto-Detect Location.';
    return {
      ...result,
      reply: result.immediateEmergencyWarning && result.emergencyMessage
        ? `${result.emergencyMessage} ${askLoc}`
        : askLoc,
      agentSteps,
    };
  }

  try {
    const searchRes = await searchNearbyFacilities({
      query: queryCandidate || undefined,
      lat: !queryCandidate && hasCoords ? userCoords!.lat : undefined,
      lng: !queryCandidate && hasCoords ? userCoords!.lng : undefined,
      facilityType,
      limit: 5,
    });

    agentSteps.push({
      tool: 'search_nearby_facilities',
      status: 'completed',
      query: searchRes.query,
      provider: searchRes.providerUsed,
      summary: `Found ${searchRes.facilities.length} live ${facilityType} result(s) near ${searchRes.resolvedCenter.label} via ${searchRes.providerUsed === 'google_places' ? 'Google Places' : 'OpenStreetMap'}.`,
    });

    const spokenReply = formatFacilitiesSpokenReply({
      facilities: searchRes.facilities,
      resolvedLabel: searchRes.resolvedCenter.label,
      facilityType,
      language,
      emergencyPrefix: result.immediateEmergencyWarning ? result.emergencyMessage : null,
    });

    const nextDraft = { ...result.extractedDraft };
    if (!nextDraft.locationText) {
      nextDraft.locationText = queryCandidate || searchRes.resolvedCenter.label;
    }
    if (nextDraft.district === 'Unspecified') {
      const revDistrict = canonicalizeDistrict(searchRes.resolvedCenter.label);
      if (revDistrict !== 'Unspecified') {
        nextDraft.district = revDistrict;
      }
    }

    return {
      ...result,
      reply: spokenReply,
      extractedDraft: nextDraft,
      agentSteps,
      facilities: searchRes.facilities,
      facilitySearchMeta: {
        query: searchRes.query,
        resolvedLabel: searchRes.resolvedCenter.label,
        providerUsed: searchRes.providerUsed,
        operationalCaveat: searchRes.operationalCaveat,
      },
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Facility search unavailable';
    agentSteps.push({
      tool: 'search_nearby_facilities',
      status: 'unavailable',
      query: queryCandidate,
      summary: `Live hospital lookup failed (${reason}).`,
    });
    return { ...result, agentSteps };
  }
}

function formatStatusReply(snapshot: StatusCheckSnapshot, language: 'en' | 'kn' | 'hi'): string {
  const effectivePriority = snapshot.reviewedPriority || snapshot.suggestedPriority;
  const hasWorker =
    snapshot.assignedWorkerName &&
    snapshot.assignedWorkerName !== 'Pending assignment' &&
    snapshot.assignedWorkerName.trim().length > 0;
  const noteSnippet = snapshot.latestUpdateNote ? snapshot.latestUpdateNote.trim() : '';

  if (!snapshot.isReviewed && snapshot.status === 'New') {
    if (language === 'hi') {
      return `आपका अनुरोध ${snapshot.referenceCode} (${effectivePriority} प्राथमिकता) अभी तक किसी अधिकारी द्वारा समीक्षा नहीं किया गया है — इसकी वर्तमान स्थिति "New" यानी समीक्षा के लिए पेंडिंग है।`;
    }
    if (language === 'kn') {
      return `ನಿಮ್ಮ ವಿನಂತಿ ${snapshot.referenceCode} (${effectivePriority} ಆದ್ಯತೆ) ಇನ್ನೂ ಪರಿಶೀಲನೆಗೆ ಬಾಕಿ ಇದೆ ("New"). ಇದನ್ನು ಇನ್ನೂ ಯಾರೂ ಪರಿಶೀಲಿಸಿಲ್ಲ.`;
    }
    return `Your request ${snapshot.referenceCode} (${effectivePriority} priority) has NOT been reviewed by a relief coordinator yet — its live status is "New" (still pending review).`;
  }

  if (language === 'hi') {
    const workerTxt = hasWorker ? ` और इसे ${snapshot.assignedWorkerName} को सौंपा गया है` : '';
    const noteTxt = noteSnippet ? ` ताज़ा नोट: "${noteSnippet}"` : '';
    return `आपका अनुरोध ${snapshot.referenceCode} समीक्षा हो चुका है। वर्तमान स्थिति "${snapshot.status}" (${effectivePriority})${workerTxt} है।${noteTxt}`;
  }
  if (language === 'kn') {
    const workerTxt = hasWorker ? ` ಮತ್ತು ಇದನ್ನು ${snapshot.assignedWorkerName} ಅವರಿಗೆ ನಿಯೋಜಿಸಲಾಗಿದೆ` : '';
    const noteTxt = noteSnippet ? ` ಇತ್ತೀಚಿನ ಟಿಪ್ಪಣಿ: "${noteSnippet}"` : '';
    return `ನಿಮ್ಮ ವಿನಂತಿ ${snapshot.referenceCode} ಪರಿಶೀಲಿಸಲಾಗಿದೆ. ಪ್ರಸ್ತುತ ಸ್ಥಿತಿ "${snapshot.status}" (${effectivePriority})${workerTxt}.${noteTxt}`;
  }
  const workerTxt = hasWorker ? `, assigned to ${snapshot.assignedWorkerName}` : '';
  const noteTxt = noteSnippet ? ` Latest coordinator note: "${noteSnippet}".` : '';
  return `Your request ${snapshot.referenceCode} has been reviewed and its live status is "${snapshot.status}" (${effectivePriority} priority)${workerTxt}.${noteTxt}`;
}

export interface CareTruthVoiceLookupResult {
  serviceCode: string;
  serviceName: string;
  facilities: CareTruthFacilityView[];
  fallback: CareTruthFallbackResponse;
}

function formatCareTruthSpokenReply(params: {
  lookup: CareTruthVoiceLookupResult;
  language: 'en' | 'kn' | 'hi';
  emergencyPrefix: string | null;
}): string {
  const { lookup, language, emergencyPrefix } = params;
  const rows = lookup.facilities;
  const svcName = lookup.serviceName;

  if (rows.length === 0) {
    const emptyMsg =
      language === 'hi'
        ? `${svcName} के लिए CareTruth रजिस्टर में अभी कोई सत्यापित सुविधा नहीं मिली। कृपया आपातकालीन स्थिति में 108 या 112 पर संपर्क करें या अस्पताल डेस्क से सीधे पुष्टि करें।`
        : language === 'kn'
          ? `${svcName} ಗಾಗಿ CareTruth ದಾಖಲೆಯಲ್ಲಿ ಇನ್ನೂ ಯಾವುದೇ ಪರಿಶೀಲಿಸಿದ ಆಸ್ಪತ್ರೆ ಕಂಡುಬಂದಿಲ್ಲ. ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಲ್ಲಿ ದಯವಿಟ್ಟು 108 ಅಥವಾ 112 ಕ್ಕೆ ಕರೆ ಮಾಡಿ.`
          : `I found no facilities in CareTruth with verified records for ${svcName}. Please contact 108/112 emergency services or call a hospital desk directly before travelling.`;
    return emergencyPrefix ? `${emergencyPrefix} ${emptyMsg}` : emptyMsg;
  }

  const summaries = rows.slice(0, 2).map((fac) => {
    const svc = fac.services.find((s) => s.serviceCode === lookup.serviceCode);
    if (!svc) return `${fac.name}: UNVERIFIED`;
    if (svc.effectiveStatus === 'AVAILABLE') {
      const ago = svc.minutesSinceVerification !== null ? `${svc.minutesSinceVerification}m ago` : 'recently';
      return `${fac.name} has recently confirmed ${svcName} (AVAILABLE, verified ${ago} during ${svc.currentShift || 'current'} shift${fac.contactPhone ? `, desk: ${fac.contactPhone}` : ''})`;
    }
    if (svc.effectiveStatus === 'LIMITED') {
      return `${fac.name} reports LIMITED ${svcName} (${svc.restrictionNote || svc.capacityNote || 'check restrictions'})`;
    }
    if (svc.effectiveStatus === 'UNAVAILABLE') {
      return `${fac.name} confirmed ${svcName} is currently UNAVAILABLE (${svc.unavailableReason || 'check verified alternative'})`;
    }
    if (svc.effectiveStatus === 'DISPUTED') {
      return `${fac.name} has conflicting staff reports (DISPUTED — verification pending)`;
    }
    return `${fac.name} has an outdated or UNVERIFIED status (${svc.freshnessReason})`;
  });

  const altCount = lookup.fallback.verifiedAlternatives.length;
  let msg = '';
  if (language === 'hi') {
    msg = `${svcName} के लिए CareTruth में ${rows.length} सुविधा(एँ) मिलीं: ${summaries.join('; ')}। ${
      altCount === 0
        ? 'अभी कोई ताज़ा सत्यापित उपलब्ध विकल्प नहीं मिला — कृपया सीधे अस्पताल से पुष्टि करें या 108/112 पर कॉल करें।'
        : 'क्या आप सत्यापित सुविधा का फ़ोन नंबर और दिशा निर्देश देखना चाहेंगे?'
    }`;
  } else if (language === 'kn') {
    msg = `${svcName} ಗಾಗಿ CareTruth ನಲ್ಲಿ ${rows.length} ಆಸ್ಪತ್ರೆಗಳು ಕಂಡುಬಂದಿವೆ: ${summaries.join('; ')}. ${
      altCount === 0
        ? 'ಪ್ರಸ್ತುತ ಯಾವುದೇ ಹೊಸದಾಗಿ ದೃಢೀಕರಿಸಿದ ಪರ್ಯಾಯವಿಲ್ಲ — ದಯವಿಟ್ಟು 108/112 ಅಥವಾ ಆಸ್ಪತ್ರೆಗೆ ನೇರವಾಗಿ ಕರೆ ಮಾಡಿ.'
        : 'ಪರಿಶೀಲಿಸಿದ ಆಸ್ಪತ್ರೆಯ ಸಂಪರ್ಕ ಮಾಹಿತಿ ಬೇಕೇ?'
    }`;
  } else {
    msg = `I checked CareTruth live records for ${svcName} across ${rows.length} facility entry(ies). ${summaries.join('. ')}. ${
      altCount === 0
        ? 'No recently confirmed facility was found right now — please contact the facility desk directly or call 108/112.'
        : 'Would you like the verified facility contact details shown below?'
    }`;
  }

  return emergencyPrefix ? `${emergencyPrefix} ${msg}` : msg;
}

export async function runConversationalIntakeTurn(params: {
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  language: 'en' | 'kn' | 'hi';
  userCoords?: { lat: number; lng: number } | null;
  currentDraft?: { locationText?: string; district?: string };
  recentReferenceCode?: string;
  lookupStatusByCode?: (code: string) => Promise<StatusCheckSnapshot | null>;
  lookupCareTruthAvailability?: (params: {
    serviceCode: string;
    query?: string;
    lat?: number | null;
    lng?: number | null;
  }) => Promise<CareTruthVoiceLookupResult>;
}): Promise<VoiceTurnResult> {
  const {
    messages,
    language,
    userCoords,
    currentDraft,
    recentReferenceCode = '',
    lookupStatusByCode,
    lookupCareTruthAvailability,
  } = params;
  const baselineDraft = deterministicExtractFromTranscript(messages, language);
  if (!baselineDraft.locationText && currentDraft?.locationText) {
    baselineDraft.locationText = currentDraft.locationText;
  }
  if (baselineDraft.district === 'Unspecified' && currentDraft?.district && currentDraft.district !== 'Unspecified') {
    baselineDraft.district = currentDraft.district;
  }
  const priorityEval = evaluateRequestPriority({
    reportedConcern: baselineDraft.reportedConcern,
    warningSigns: baselineDraft.warningSigns,
    vulnerabilities: baselineDraft.vulnerabilities,
    affectedCount: baselineDraft.affectedCount,
    ageGroup: baselineDraft.ageGroup,
  });

  const transcriptText = messages
    .map((m) => `${m.role === 'user' ? 'Citizen' : 'Assistant'}: ${m.text}`)
    .join('\n');
  const systemInstruction = buildIntakeSystemInstruction(language);

  const lastUserText =
    messages.filter((m) => m.role === 'user').slice(-1)[0]?.text.trim() ?? '';

  // Fast-path 1: Live database request status & review check ("what is my status / is it reviewed or pending?")
  const statusIntent = detectStatusCheckIntent(lastUserText, recentReferenceCode);
  if (statusIntent.shouldCheckStatus && lookupStatusByCode) {
    if (!statusIntent.referenceCode) {
      const noRefReply =
        language === 'hi'
          ? 'इस बातचीत में अभी तक कोई सबमिट किया गया अनुरोध नहीं मिला है। यदि आपने पहले सबमिट किया है तो अपना AR-... रेफरेंस नंबर बताएं, या अभी सबमिट करने के लिए "submit request" कहें।'
          : language === 'kn'
            ? 'ಈ ಸಂಭಾಷಣೆಯಲ್ಲಿ ಇನ್ನೂ ಸಲ್ಲಿಸಿದ ವಿನಂತಿ ಕಂಡುಬಂದಿಲ್ಲ. ನಿಮ್ಮ AR-... ಉಲ್ಲೇಖ ಸಂಖ್ಯೆಯನ್ನು ತಿಳಿಸಿ ಅಥವಾ ಈಗಲೇ ಸಲ್ಲಿಸಲು "submit request" ಎಂದು ಹೇಳಿ.'
            : 'I could not find a submitted request from this session yet. Please share your AR-... reference number if you submitted earlier, or say "submit request" once your medical need and location are filled.';
      return {
        reply: noRefReply,
        immediateEmergencyWarning: false,
        emergencyMessage: null,
        readyForConfirmation: false,
        extractedDraft: baselineDraft,
        providerUsed: 'deterministic_fallback',
        statusSnapshot: null,
        agentSteps: [
          {
            tool: 'check_request_status',
            status: 'unavailable',
            summary: 'No submitted request reference number found yet.',
          },
        ],
      };
    }

    try {
      const snapshot = await lookupStatusByCode(statusIntent.referenceCode);
      if (!snapshot) {
        const missingReply =
          language === 'hi'
            ? `रेफरेंस नंबर ${statusIntent.referenceCode} के लिए कोई रिकॉर्ड नहीं मिला। कृपया नंबर जांचें या नया अनुरोध सबमिट करें।`
            : language === 'kn'
              ? `${statusIntent.referenceCode} ಉಲ್ಲೇಖ ಸಂಖ್ಯೆಗೆ ಯಾವುದೇ ದಾಖಲೆ ಸಿಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಸಂಖ್ಯೆಯನ್ನು ಪರಿಶೀಲಿಸಿ.`
              : `I checked the database for ${statusIntent.referenceCode}, but no matching request was found. Please verify the code or submit your request first.`;
        return {
          reply: missingReply,
          immediateEmergencyWarning: false,
          emergencyMessage: null,
          readyForConfirmation: false,
          extractedDraft: baselineDraft,
          providerUsed: 'deterministic_fallback',
          statusSnapshot: null,
          agentSteps: [
            {
              tool: 'check_request_status',
              status: 'unavailable',
              query: statusIntent.referenceCode,
              summary: `No database record found for ${statusIntent.referenceCode}.`,
            },
          ],
        };
      }

      return {
        reply: formatStatusReply(snapshot, language),
        immediateEmergencyWarning: false,
        emergencyMessage: null,
        readyForConfirmation: false,
        extractedDraft: baselineDraft,
        providerUsed: 'deterministic_fallback',
        statusSnapshot: snapshot,
        agentSteps: [
          {
            tool: 'check_request_status',
            status: 'completed',
            query: snapshot.referenceCode,
            summary: `Live status for ${snapshot.referenceCode}: ${snapshot.status} (${snapshot.isReviewed ? 'Reviewed' : 'Pending Review'}).`,
          },
        ],
      };
    } catch {
      // Fall through cleanly if status lookup throws
    }
  }

  // Fast-path 2: Explicit submit confirmation command ("submit request" / "yes submit it")
  const voiceCmd = parseVoiceCommand(lastUserText);
  const lastAssistantText =
    messages.filter((m) => m.role === 'assistant').slice(-1)[0]?.text ?? '';
  const assistantAskedConfirm =
    /(?:submit|confirm|report\s+it|ready\s+to\s+(?:submit|log|send)|सबमिट|दर्ज|ಸಲ್ಲಿಸ)/i.test(
      lastAssistantText,
    );
  if (
    voiceCmd.action === 'submit' ||
    (voiceCmd.action === 'confirm_yes' && assistantAskedConfirm)
  ) {
    const canSubmit =
      baselineDraft.reportedConcern.trim().length >= 4 &&
      baselineDraft.locationText.trim().length >= 2;
    if (canSubmit) {
      return {
        reply:
          language === 'hi'
            ? 'आपका अनुरोध अभी डेटाबेस में सबमिट किया जा रहा है...'
            : language === 'kn'
              ? 'ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಈಗ ಸಲ್ಲಿಸಲಾಗುತ್ತಿದೆ...'
              : 'Submitting your healthcare request to relief coordinators now...',
        immediateEmergencyWarning: priorityEval.immediateEmergencyWarning,
        emergencyMessage: priorityEval.immediateEmergencyWarning
          ? EMERGENCY_WARNING_TEXT[language] ?? EMERGENCY_WARNING_TEXT.en
          : null,
        readyForConfirmation: true,
        shouldAutoSubmit: true,
        extractedDraft: baselineDraft,
        providerUsed: 'deterministic_fallback',
      };
    }
  }

  // Fast-path 2.5: CareTruth Verified Service Availability Check ("Is maternity/oxygen available?")
  // Runs deterministic DB check + never delays priority emergency warnings!
  const careTruthIntent = detectCareTruthServiceIntent(lastUserText);
  if (careTruthIntent.shouldCheckCareTruth && lookupCareTruthAvailability) {
    try {
      const ctLookup = await lookupCareTruthAvailability({
        serviceCode: careTruthIntent.serviceCode,
        query:
          baselineDraft.district !== 'Unspecified'
            ? baselineDraft.district
            : baselineDraft.locationText || undefined,
        lat: userCoords?.lat ?? null,
        lng: userCoords?.lng ?? null,
      });

      const emergencyMsg = priorityEval.immediateEmergencyWarning
        ? EMERGENCY_WARNING_TEXT[language] ?? EMERGENCY_WARNING_TEXT.en
        : null;

      return {
        reply: formatCareTruthSpokenReply({
          lookup: ctLookup,
          language,
          emergencyPrefix: emergencyMsg,
        }),
        immediateEmergencyWarning: priorityEval.immediateEmergencyWarning,
        emergencyMessage: emergencyMsg,
        readyForConfirmation: Boolean(baselineDraft.reportedConcern && baselineDraft.locationText),
        extractedDraft: baselineDraft,
        providerUsed: 'deterministic_fallback',
        careTruthFacilities: ctLookup.facilities.slice(0, 4),
        careTruthServiceCode: ctLookup.serviceCode,
        careTruthFallback: ctLookup.fallback,
        agentSteps: [
          {
            tool: 'evaluate_priority',
            status: 'completed',
            summary: priorityEval.immediateEmergencyWarning
              ? 'Emergency triage evaluated immediately before service check.'
              : 'Safety rules checked.',
          },
          {
            tool: 'check_caretruth_availability',
            status: ctLookup.facilities.length > 0 ? 'completed' : 'unavailable',
            query: ctLookup.serviceName,
            summary: `Checked CareTruth ${ctLookup.serviceName}: ${ctLookup.fallback.verifiedAlternatives.length} confirmed, ${ctLookup.facilities.length} total facility record(s).`,
          },
        ],
      };
    } catch {
      // Fall through cleanly if CareTruth lookup fails
    }
  }

  // Fast-path 3: if the citizen explicitly asked for nearby hospitals/clinics/pharmacies
  // with a location or GPS already available, execute real-time search directly in <0.5s!
  const directFacilityIntent = detectFacilitySearchIntent(
    lastUserText,
    baselineDraft.locationText,
    baselineDraft.district !== 'Unspecified' ? baselineDraft.district : '',
  );
  if (
    directFacilityIntent.shouldSearchFacilities &&
    (directFacilityIntent.locationQuery ||
      (typeof userCoords?.lat === 'number' && typeof userCoords?.lng === 'number'))
  ) {
    const fastBase = buildDeterministicFallbackTurn({
      messages,
      language,
      baselineDraft,
      immediateEmergencyWarning: priorityEval.immediateEmergencyWarning,
      fallbackNotice: null,
    });
    return await applyAgenticFacilityTool({
      result: fastBase,
      messages,
      language,
      userCoords,
      currentDraft,
    });
  }

  let geminiFailureReason: string | null = null;

  if (isGeminiConfigured()) {
    if (isGeminiInCooldown()) {
      geminiFailureReason = getGeminiCooldownReason() || 'Gemini temporarily in cooldown';
    } else {
      try {
        const response = await getGeminiClient().models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Conversation so far:\n${transcriptText}\n\nRespond to the citizen in ${LANGUAGE_NAMES[language] ?? 'English'} and return the structured extraction JSON based ONLY on explicitly stated facts.`,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: { type: Type.STRING },
                readyForConfirmation: { type: Type.BOOLEAN },
                agentAction: { type: Type.STRING },
                facilityType: { type: Type.STRING },
                facilityQuery: { type: Type.STRING },
                personName: { type: Type.STRING },
                ageGroup: { type: Type.STRING },
                locationText: { type: Type.STRING },
                district: { type: Type.STRING },
                shelterInfo: { type: Type.STRING },
                reportedConcern: { type: Type.STRING },
                warningSigns: { type: Type.ARRAY, items: { type: Type.STRING } },
                vulnerabilities: { type: Type.ARRAY, items: { type: Type.STRING } },
                medicationNeeds: { type: Type.ARRAY, items: { type: Type.STRING } },
                affectedCount: { type: Type.INTEGER },
                contactDetails: { type: Type.STRING },
              },
              required: ['reply', 'readyForConfirmation', 'reportedConcern', 'warningSigns', 'vulnerabilities'],
            },
          },
        });

        const parsed = parseIntakeJson(response.text ?? '{}');
        const baseResult = finalizeIntakeTurnResult({
          parsed,
          baselineDraft,
          language,
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
        });
        return await applyAgenticFacilityTool({
          result: baseResult,
          parsed,
          messages,
          language,
          userCoords,
          currentDraft,
        });
      } catch (error) {
        geminiFailureReason = noteGeminiFailure(error);
        console.warn('Gemini intake turn failed, attempting local Ollama fallback:', geminiFailureReason);
      }
    }
  }

  try {
    const ollamaSystem = `${systemInstruction}

JSON KEYS (output ONLY compact valid JSON):
{"reply":"string","reportedConcern":"string","locationText":"string","district":"string","readyForConfirmation":boolean,"agentAction":"none|search_facilities","facilityType":"hospital|clinic|pharmacy","facilityQuery":"string"}`;

    const ollamaRes = await generateWithOllama({
      jsonMode: true,
      maxTokens: 240,
      messages: [
        { role: 'system', content: ollamaSystem },
        {
          role: 'user',
          content: `Conversation so far:\n${transcriptText}\n\nRespond to the citizen in ${LANGUAGE_NAMES[language] ?? 'English'} and return the structured extraction JSON based ONLY on explicitly stated facts.`,
        },
      ],
    });

    const parsed = parseIntakeJson(ollamaRes.text);
    const fallbackNotice = geminiFailureReason
      ? `Gemini API unavailable — switched automatically to local model (${ollamaRes.model}).`
      : `Using local Ollama model (${ollamaRes.model}).`;

    const baseResult = finalizeIntakeTurnResult({
      parsed,
      baselineDraft,
      language,
      providerUsed: 'ollama',
      modelUsed: ollamaRes.model,
      fallbackNotice,
    });
    return await applyAgenticFacilityTool({
      result: baseResult,
      parsed,
      messages,
      language,
      userCoords,
      currentDraft,
    });
  } catch (localError) {
    const localReason = localError instanceof Error ? localError.message : 'Local model unavailable';
    console.warn('Local Ollama intake fallback unavailable, using deterministic extractor:', localReason);

    const fallbackResult = buildDeterministicFallbackTurn({
      messages,
      language,
      baselineDraft,
      immediateEmergencyWarning: priorityEval.immediateEmergencyWarning,
      fallbackNotice: geminiFailureReason
        ? 'Gemini API and local model unavailable — using deterministic intake fallback.'
        : null,
    });
    return await applyAgenticFacilityTool({
      result: fallbackResult,
      messages,
      language,
      userCoords,
      currentDraft,
    });
  }
}

export async function transcribeAudioWithGemini(
  base64Audio: string,
  mimeType: string,
  language: string,
): Promise<string> {
  if (!isGeminiConfigured()) {
    throw new Error('Gemini API key is not configured on the server for fallback audio transcription.');
  }
  const cleanMimeType = (mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const response = await getGeminiClient('v1beta').models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: cleanMimeType,
            data: base64Audio,
          },
        },
        {
          text: `Transcribe this citizen healthcare request accurately in ${LANGUAGE_NAMES[language] ?? 'the spoken language'}. Output only the verbatim transcript without adding or inferring any details.`,
        },
      ],
    },
  });
  return (response.text ?? '').trim();
}

export async function synthesizeSpeechWithGemini(
  text: string,
  language: string,
): Promise<string> {
  if (!isGeminiConfigured()) {
    throw new Error('Gemini API key is not configured on the server for text-to-speech.');
  }
  const clipped = text.slice(0, 1200);
  const response = await getGeminiClient('v1beta').models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: clipped,
            speechMetadata: {
              style: `Calm, clear, reassuring public health assistant speaking ${LANGUAGE_NAMES[language] ?? 'English'}`,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Speech synthesis returned empty audio payload.');
  }
  return base64Audio;
}

function buildGuidanceAdaptationPrompt(params: {
  title: string;
  body: string;
  sourceOrganization: string;
  sourceUrl: string;
  targetLanguage: 'en' | 'kn' | 'hi';
  mode: 'simplify' | 'translate';
}): string {
  const targetLangName = LANGUAGE_NAMES[params.targetLanguage] ?? 'English';
  const taskDirective =
    params.mode === 'translate'
      ? `Translate the verified source text below faithfully into plain, accessible ${targetLangName}.`
      : `Simplify the verified source text below into short, easy-to-read bullet points in ${targetLangName} for stressed families during a disaster.`;

  return `${taskDirective}

STRICT GROUNDING RULES:
- Use ONLY the facts present in the verified source text below.
- Do NOT add new medical advice, phone numbers, drug dosages, hospital names, or unverified claims.
- Preserve every safety precaution accurately.

Verified Source Organisation: ${params.sourceOrganization}
Verified Source URL: ${params.sourceUrl}
Original Title: ${params.title}

Verified Source Text:
${params.body}`;
}

function buildGuidanceDisclaimer(params: {
  sourceOrganization: string;
  sourceUrl: string;
  targetLanguage: 'en' | 'kn' | 'hi';
  mode: 'simplify' | 'translate';
  providerUsed: 'gemini' | 'ollama';
  modelUsed: string;
}): string {
  const targetLangName = LANGUAGE_NAMES[params.targetLanguage] ?? 'English';
  const engineNote =
    params.providerUsed === 'ollama'
      ? ` (generated via local Ollama model ${params.modelUsed})`
      : '';
  return params.mode === 'translate'
    ? `AI-assisted ${targetLangName} rendering${engineNote} of verified ${params.sourceOrganization} guidance. Original official document is published in English at ${params.sourceUrl}.`
    : `AI-simplified plain-language summary${engineNote} of verified ${params.sourceOrganization} guidance. Always refer to the primary source link for authoritative wording.`;
}

export async function simplifyVerifiedGuidance(params: {
  title: string;
  body: string;
  sourceOrganization: string;
  sourceUrl: string;
  targetLanguage: 'en' | 'kn' | 'hi';
  mode: 'simplify' | 'translate';
}): Promise<{
  adaptedText: string;
  disclaimer: string;
  providerUsed: 'gemini' | 'ollama';
  modelUsed: string;
  fallbackNotice: string | null;
}> {
  const prompt = buildGuidanceAdaptationPrompt(params);
  let geminiFailureReason: string | null = null;

  if (isGeminiConfigured() && !isGeminiInCooldown()) {
    try {
      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const adaptedText = (response.text ?? '').trim();
      if (!adaptedText) {
        throw new Error('Gemini returned an empty guidance adaptation.');
      }
      return {
        adaptedText,
        disclaimer: buildGuidanceDisclaimer({
          ...params,
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
        }),
        providerUsed: 'gemini',
        modelUsed: 'gemini-4-hydrogen',
        fallbackNotice: null,
      };
    } catch (error) {
      geminiFailureReason = noteGeminiFailure(error);
      console.warn(
        'Gemini guidance adaptation failed, attempting local Ollama fallback:',
        geminiFailureReason,
      );
    }
  } else if (isGeminiConfigured()) {
    geminiFailureReason = getGeminiCooldownReason() || 'Gemini temporarily in cooldown';
  }

  try {
    const ollamaRes = await generateWithOllama({
      maxTokens: 700,
      messages: [
        {
          role: 'system',
          content:
            'You are a careful public-health communicator. Follow every grounding rule strictly and never add facts outside the provided source text.',
        },
        { role: 'user', content: prompt },
      ],
    });

    return {
      adaptedText: ollamaRes.text,
      disclaimer: buildGuidanceDisclaimer({
        ...params,
        providerUsed: 'ollama',
        modelUsed: ollamaRes.model,
      }),
      providerUsed: 'ollama',
      modelUsed: ollamaRes.model,
      fallbackNotice: geminiFailureReason
        ? `Gemini API unavailable — adapted using local model (${ollamaRes.model}).`
        : `Adapted using local Ollama model (${ollamaRes.model}).`,
    };
  } catch (localError) {
    const localReason = localError instanceof Error ? localError.message : 'Local model unavailable';
    const prefix = geminiFailureReason
      ? `Gemini failed (${geminiFailureReason}) and local model fallback failed (${localReason}).`
      : `Gemini API key is not configured and local model fallback is unavailable (${localReason}).`;
    throw new Error(prefix, { cause: localError });
  }
}

export async function simplifyVerifiedGuidanceWithGemini(params: {
  title: string;
  body: string;
  sourceOrganization: string;
  sourceUrl: string;
  targetLanguage: 'en' | 'kn' | 'hi';
  mode: 'simplify' | 'translate';
}): Promise<{ adaptedText: string; disclaimer: string }> {
  const result = await simplifyVerifiedGuidance(params);
  return {
    adaptedText: result.adaptedText,
    disclaimer: result.disclaimer,
  };
}
