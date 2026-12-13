import { matchCareTruthServiceCode } from './careTruthConstants.ts';

export type FacilityCategory = 'hospital' | 'clinic' | 'pharmacy' | 'all';

export interface FacilityIntentResult {
  shouldSearchFacilities: boolean;
  facilityType: FacilityCategory;
  locationQuery: string;
}

const FACILITY_TRIGGER_REGEX =
  /(hospital|hospitals|clinic|clinics|pharmacy|pharmacies|chemist|medical store|medical shop|doctor nearby|nearest doctor|health centre|health center|phc|aspatal|dawakhana|dawa khana|aushadhalaya|अस्पताल|क्लीनिक|दवाई की दुकान|ಮೆಡಿಕಲ್|ಆಸ್ಪತ್ರೆ|ಚಿಕಿತ್ಸಾಲಯ)/i;

const FINDER_VERB_OR_QUESTION_REGEX =
  /(where|nearest|nearby|near me|closest|find|search|locate|look up|show|any|kahan|kahaan|paas|nazdeek|कहाँ|पास|नज़दीक|ಎಲ್ಲಿದೆ|ಹತ್ತಿರ)/i;

const PHARMACY_KEYWORDS =
  /(pharmacy|pharmacies|chemist|medical store|medical shop|medicine shop|dawakhana|dawa khana|aushadhalaya|दवाई की दुकान|ಮೆಡಿಕಲ್)/i;

const CLINIC_KEYWORDS = /(clinic|clinics|phc|health centre|health center|चिकಿತ್ಸಾಲಯ|ಕ್ಲಿನಿಕ್)/i;

const KNOWN_DISTRICTS = [
  'Kodagu',
  'Madikeri',
  'Dakshina Kannada',
  'Mangaluru',
  'Udupi',
  'Uttara Kannada',
  'Karwar',
  'Belagavi',
  'Shivamogga',
  'Chikkamagaluru',
  'Mysuru',
  'Bengaluru',
  'Bangalore',
  'Wayanad',
  'Ernakulam',
  'Chennai',
  'Cuttack',
  'Puri',
  'Guwahati',
  'Silchar',
  'Patna',
];

const LOCATION_STOPWORDS =
  /\b(me|my|your|current|location|area|place|gps|position|here|there|right now|now|please|for|to|and|with|hospital|hospitals|clinic|pharmacy|medical|store|urgent|urgently|emergency|insulin|medicine)\b/gi;

export function detectFacilitySearchIntent(
  rawText: string,
  fallbackLocation = '',
  fallbackDistrict = '',
): FacilityIntentResult {
  const text = rawText.trim();
  const hasFacilityKeyword = FACILITY_TRIGGER_REGEX.test(text);
  const hasFinderCue = FINDER_VERB_OR_QUESTION_REGEX.test(text);

  if (!hasFacilityKeyword || (!hasFinderCue && text.split(/\s+/).length > 10)) {
    // Trigger if both a facility word and a search/location question appear, OR short direct query like "hospital Madikeri"
    const isShortDirect = hasFacilityKeyword && text.split(/\s+/).length <= 10;
    if (!isShortDirect) {
      return {
        shouldSearchFacilities: false,
        facilityType: 'hospital',
        locationQuery: '',
      };
    }
  }

  let facilityType: FacilityCategory = 'hospital';
  if (PHARMACY_KEYWORDS.test(text)) {
    facilityType = 'pharmacy';
  } else if (CLINIC_KEYWORDS.test(text)) {
    facilityType = 'clinic';
  }

  // Extract explicit place/city after "in", "near", "at", "around" or before Hindi postpositions ("में", "के पास")
  let locationQuery = '';
  const explicitPlaceMatch =
    text.match(/\b(?:near|around|in|at|from)\s+([A-Za-z0-9\u0900-\u097F\u0C80-\u0CFF\s,'-]{2,60})/i) ||
    text.match(/([A-Za-z0-9\u0900-\u097F\u0C80-\u0CFF\s,'-]{2,40})\s+(?:में|मे|के\s+पास|ಕೆ\s+ಹತ್ತಿರ)/i);
  if (explicitPlaceMatch) {
    const candidate = explicitPlaceMatch[1]
      .split(/[?.!;]/)[0]
      .replace(LOCATION_STOPWORDS, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (
      candidate.length >= 2 &&
      !/^(my|the|a|an|this|that|location|area|here|there|gps|nearby|near)$/i.test(candidate)
    ) {
      locationQuery = candidate;
    }
  }

  if (!locationQuery) {
    for (const place of KNOWN_DISTRICTS) {
      if (new RegExp(`\\b${place}\\b`, 'i').test(text)) {
        locationQuery = place;
        break;
      }
    }
  }

  if (!locationQuery) {
    if (fallbackLocation && fallbackLocation.trim().length >= 2) {
      locationQuery = fallbackLocation.trim();
    } else if (fallbackDistrict && fallbackDistrict !== 'Unspecified') {
      locationQuery = fallbackDistrict.trim();
    }
  }

  return {
    shouldSearchFacilities: true,
    facilityType,
    locationQuery,
  };
}

export interface StatusCheckIntentResult {
  shouldCheckStatus: boolean;
  referenceCode: string;
}

const REFERENCE_CODE_REGEX = /\b(AR-(?:DEMO-)?\d{8}-[A-Z0-9]{4})\b/i;

const STATUS_QUERY_REGEX =
  /(?:what(?:'s|\s+is)?\s+(?:my|the)\s+(?:request\s+)?status|my\s+status|request\s+status|check\s+(?:my\s+)?(?:request\s+)?status|check\s+my\s+request|track\s+(?:my\s+)?request|is\s+it\s+(?:been\s+)?reviewed|has\s+(?:anyone|anybody|it\s+been)\s+reviewed|anyone\s+reviewed|still\s+pending|is\s+it\s+(?:still\s+)?pending|did\s+anyone\s+accept|is\s+anyone\s+assigned|kya\s+status\s+hai|review\s+hua|pending\s+hai|मेरा\s+स्टेटस|स्थिति\s+क्या|ಪರಿಶೀಲಿಸ|ಸ್ಥಿತಿ\s+ಏನು)/i;

/**
 * Detects natural citizen questions asking whether their submitted request is reviewed, assigned, or pending.
 */
export function detectStatusCheckIntent(
  rawText: string,
  recentReferenceCode = '',
): StatusCheckIntentResult {
  const text = rawText.trim();
  if (!text) {
    return { shouldCheckStatus: false, referenceCode: '' };
  }

  const refMatch = text.match(REFERENCE_CODE_REGEX);
  const explicitCode = refMatch ? refMatch[1].toUpperCase() : '';
  const hasStatusPhrase = STATUS_QUERY_REGEX.test(text);

  if (!hasStatusPhrase && !explicitCode) {
    return { shouldCheckStatus: false, referenceCode: '' };
  }

  return {
    shouldCheckStatus: true,
    referenceCode: explicitCode || recentReferenceCode.trim().toUpperCase(),
  };
}

export interface CareTruthServiceIntentResult {
  shouldCheckCareTruth: boolean;
  serviceCode: string;
  serviceName: string;
}

const AVAILABILITY_QUESTION_REGEX =
  /(?:\bavailable\b|\bavailability\b|\bverified\b|\bconfirm(?:ed)?\b|\bunverified\b|\bstill\s+open\b|\bis\s+(?:there|maternity|oxygen|blood|doctor|ambulance|night\s+shift|lab|pharmacy|emergency)\b|\bcheck\s+(?:if|whether)\b|\bdo\s+they\s+have\b|\bhas\s+(?:the\s+)?hospital\b|उपलब्ध|ऑक्सीजन\s+है|डॉक्टर\s+है|प्रसूति|ಲಭ್ಯ|ಆಕ್ಸಿಜನ್\s+ಇದೆಯೇ|ಹೆರಿಗೆ\s+ಸೇವೆ)/i;

/**
 * Detects spoken/typed CareTruth queries checking verified availability of a specific healthcare service
 * (e.g., "Is maternity service available?", "Is oxygen available?", "Check verified blood availability").
 */
export function detectCareTruthServiceIntent(rawText: string): CareTruthServiceIntentResult {
  const text = rawText.trim();
  if (!text) {
    return { shouldCheckCareTruth: false, serviceCode: '', serviceName: '' };
  }
  const matchedService = matchCareTruthServiceCode(text);
  if (!matchedService) {
    return { shouldCheckCareTruth: false, serviceCode: '', serviceName: '' };
  }

  const hasQuestionCue =
    AVAILABILITY_QUESTION_REGEX.test(text) ||
    /^(?:oxygen|maternity|blood|doctor|ambulance|emergency|night\s+shift|lab|pharmacy)[?\s!.]*$/i.test(
      text,
    );

  if (!hasQuestionCue) {
    return { shouldCheckCareTruth: false, serviceCode: '', serviceName: '' };
  }

  return {
    shouldCheckCareTruth: true,
    serviceCode: matchedService.serviceCode,
    serviceName: matchedService.serviceName,
  };
}
