export interface ExtractedRequestDraft {
  personName: string;
  ageGroup: string;
  locationText: string;
  district: string;
  shelterInfo: string;
  reportedConcern: string;
  warningSigns: string[];
  vulnerabilities: string[];
  medicationNeeds: string[];
  affectedCount: number;
  preferredLanguage: 'en' | 'kn' | 'hi';
  contactDetails: string;
}

const DISTRICT_MATCHERS: Array<{ canonical: string; regex: RegExp }> = [
  {
    canonical: 'Uttara Kannada',
    regex: /\b(?:uttara?\s*kannad[a]?|north\s*kanara|bhatkal|karwar|sirsi|kumta|honnavar|dandeli|ankola)\b/i,
  },
  {
    canonical: 'Dakshina Kannada',
    regex: /\b(?:dakshina\s*kannad[a]?|south\s*kanara|mangaluru|mangalore|puttur|bantwal)\b/i,
  },
  {
    canonical: 'Kodagu',
    regex: /\b(?:kodagu|madikeri|coorg|virajpet|kushalnagar)\b/i,
  },
  {
    canonical: 'Udupi',
    regex: /\b(?:udupi|manipal|kundapura|karkala)\b/i,
  },
  {
    canonical: 'Belagavi',
    regex: /\b(?:belagavi|belgaum|gokak|athani)\b/i,
  },
  {
    canonical: 'Shivamogga',
    regex: /\b(?:shivamogga|shimoga|bhadravati|sagara)\b/i,
  },
  {
    canonical: 'Chikkamagaluru',
    regex: /\b(?:chikkamagaluru|chikmagalur|kadur)\b/i,
  },
  {
    canonical: 'Mysuru',
    regex: /\b(?:mysuru|mysore|nanjangud)\b/i,
  },
  {
    canonical: 'Bengaluru',
    regex: /\b(?:bengaluru|bangalore)\b/i,
  },
  { canonical: 'Wayanad', regex: /\b(?:wayanad|kalpetta)\b/i },
  { canonical: 'Ernakulam', regex: /\b(?:ernakulam|kochi)\b/i },
  { canonical: 'Chennai', regex: /\bchennai\b/i },
  { canonical: 'Cuttack', regex: /\bcuttack\b/i },
  { canonical: 'Puri', regex: /\bpuri\b/i },
  { canonical: 'Guwahati', regex: /\bguwahati\b/i },
  { canonical: 'Silchar', regex: /\bsilchar\b/i },
  { canonical: 'Patna', regex: /\bpatna\b/i },
];

export function canonicalizeDistrict(raw: string): string {
  const clean = raw.trim();
  if (!clean) return 'Unspecified';
  for (const entry of DISTRICT_MATCHERS) {
    if (entry.regex.test(clean)) {
      return entry.canonical;
    }
  }
  return 'Unspecified';
}

const KNOWN_DISTRICTS = DISTRICT_MATCHERS.map((d) => d.canonical);

const WARNING_SIGN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'Severe difficulty breathing',
    regex: /(difficulty breathing|cannot breathe|breathless|gasping|shortness of breath|saans|dum ghut|usirata|ಉಸಿರಾಟ|सांस)/i,
  },
  {
    label: 'Unconsciousness / unresponsiveness',
    regex: /(unconscious|unresponsive|passed out|seizure|behosh|बेहोश|ಪ್ರಜ್ಞೆ)/i,
  },
  {
    label: 'Severe bleeding',
    regex: /(severe bleeding|heavy bleeding|uncontrolled bleeding|khoon beh|रक्तस्राव|ರಕ್ತಸ್ರಾವ)/i,
  },
  {
    label: 'Acute chest pain',
    regex: /(chest pain|heart attack|dil\s+(?:ka|mein|me)\s+daura|dil\s+(?:mein|me)\s+dar[a]?d|chati\s+(?:mein|me)\s+dar[a]?d|seene\s+(?:mein|me)\s+dar[a]?d|ede novu|सीने में दर्द|ಎದೆ ನೋವು)/i,
  },
  {
    label: 'High fever or persistent vomiting',
    regex: /(high fever|vomiting|diarrhea|diarrhoea|dehydration|bukhar|ulti|dast|jvara|बुखार|ಜ್ವರ)/i,
  },
  {
    label: 'Snakebite or poisoning',
    regex: /(snake\s*bite|poisoning|saamp|ಸರ್ಪ|सांप)/i,
  },
];

const VULNERABILITY_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'Elderly person (65+)',
    regex: /(elderly|old mother|old father|grandmother|grandfather|dada|dadi|nana|nani|senior|aged|70|75|80|ವೃದ್ಧ|बुजुर्ग)/i,
  },
  {
    label: 'Infant or young child (<5)',
    regex: /(infant|newborn|baby|toddler|child|children|kids|baccha|bacha|ಮಗು|बच्चा)/i,
  },
  {
    label: 'Pregnant or lactating woman',
    regex: /(pregnant|expecting|maternity|lactating|garbhavati|ಗರ್ಭಿಣಿ|गर्भवती)/i,
  },
  {
    label: 'Chronic condition / ongoing medication',
    regex: /(insulin|diabet|dialysis|asthma|blood pressure|hypertension|heart medicine|bp tablet|sugar medicine|chronic)/i,
  },
  {
    label: 'Person with disability or limited mobility',
    regex: /(disabled|wheelchair|bedridden|cannot walk|mobility)/i,
  },
];

const MEDICATION_NEED_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Insulin (diabetes supply)', regex: /(insulin|इंसुलिन|ಇನ್ಸುಲಿನ್)/i },
  { label: 'Asthma inhaler / nebuliser', regex: /(inhaler|nebulis|asthma pump)/i },
  { label: 'Blood pressure / cardiac medication', regex: /(blood pressure|bp medicine|bp tablet|hypertension|heart medicine)/i },
  { label: 'ORS / clean hydration packets', regex: /(ors|rehydration|electral|diarrh|dehydrat|dast)/i },
  { label: 'Fever / pain relief (for doctor review)', regex: /(fever medicine|paracetamol|crocin|dolo|painkiller|bukhar ki dawa|dard ki dawa)/i },
  { label: 'Antiseptic / wound dressing kit', regex: /(bandage|dressing|antiseptic|wound|cut|bleeding)/i },
  { label: 'Daily prescription replenishment', regex: /(ran out of medicine|out of medicine|dawai khatam|dawa khatam|prescription|tablets)/i },
];

const NON_LOCATION_PHRASES =
  /\b(pain|ache|dard|darad|daura|pad raha|raha hai|rahi hai|breathing|breath|chest|heart|dil|sir|sar|stomach|pet|head|fever|bukhar|cough|vomiting|diarrhea|blood|bleeding|water|sleep|painful|trouble|problem|issue|emergency)\b/i;

const HINDI_ROMAN_MARKERS = [
  /\bmujhe\b/i,
  /\bmera\b/i,
  /\bmeri\b/i,
  /\bmere\b/i,
  /\bhumko\b/i,
  /\bhamein\b/i,
  /\bsir\s+mein\b/i,
  /\bsar\s+mein\b/i,
  /\bpet\s+mein\b/i,
  /\bdil\s+mein\b/i,
  /\bseene\s+mein\b/i,
  /\bdard\b/i,
  /\bdarad\b/i,
  /\bbukhar\b/i,
  /\bdaura\b/i,
  /\bsaans\b/i,
  /\bdawai\b/i,
  /\bdawa\b/i,
  /\bchahiye\b/i,
  /\braha\s+hai\b/i,
  /\brahi\s+hai\b/i,
  /\bho\s+raha\b/i,
  /\bpad\s+raha\b/i,
  /\bthoda\b/i,
  /\bbahut\b/i,
  /\bkahan\b/i,
  /\baspatal\b/i,
  /\bbhejo\b/i,
  /\bpaas\b/i,
  /\bnazdeek\b/i,
  /\bmadad\b/i,
  /\bkaise\b/i,
  /\btheek\b/i,
];

const KANNADA_ROMAN_MARKERS = [
  /\bnanage\b/i,
  /\bnanna\b/i,
  /\bnammige\b/i,
  /\busirata\b/i,
  /\bjvara\b/i,
  /\bnovu\b/i,
  /\bellide\b/i,
  /\baspatre\b/i,
  /\bsahaya\b/i,
  /\bbeku\b/i,
  /\bhegiddira\b/i,
  /\btale\s+novu\b/i,
  /\bhotte\s+novu\b/i,
  /\bede\s+novu\b/i,
];

export function detectLanguageFromScript(text: string): 'en' | 'kn' | 'hi' | null {
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  return null;
}

/**
 * Detects English, Hindi (Devanagari + Romanized Hinglish), or Kannada (script + Romanized).
 */
export function detectLanguageFromText(text: string): 'en' | 'kn' | 'hi' | null {
  const scriptLang = detectLanguageFromScript(text);
  if (scriptLang) return scriptLang;

  const knScore = KANNADA_ROMAN_MARKERS.filter((rx) => rx.test(text)).length;
  if (knScore >= 2 || /\b(nanage|aspatre|usirata|ellide)\b/i.test(text)) {
    return 'kn';
  }

  const hiScore = HINDI_ROMAN_MARKERS.filter((rx) => rx.test(text)).length;
  if (hiScore >= 2 || /\b(mujhe|bukhar|aspatal|bhejo|chahiye|dard|darad)\b/i.test(text)) {
    return 'hi';
  }

  return null;
}

export function isHeadacheWithoutChestSymptoms(text: string): boolean {
  const mentionsHeadache =
    /(headache|head\s+pain|sir\s+(?:mein|me|m|par)\s+dar[a]?d|sar\s+(?:mein|me)\s+dar[a]?d|sir\s+dar[a]?d|sar\s+dar[a]?d|सिर\s*दर्द|सिर\s+में\s+दर्द|ತಲೆ\s*ನೋವು|tale\s+novu)/i.test(
      text,
    );
  const mentionsChestOrHeart =
    /(chest|heart\s*attack|cardiac|dil\s+ka|dil\s+me|dil\s+mein|seene|chati|सीने|ಎದೆ|ede\s+novu)/i.test(
      text,
    );
  return mentionsHeadache && !mentionsChestOrHeart;
}

function extractLocationCandidate(userText: string, district: string): string {
  const regex =
    /\b(?:located in|living in|staying at|staying in|sheltered at|camp at|at|near|from|in)\s+([A-Za-z0-9\u0900-\u097F\u0C80-\u0CFF\s,'-]{3,60})/gi;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(userText)) !== null) {
    const rawCandidate = match[1]
      .split(/[.;!?]/)[0]
      .replace(/\b(is|are|was|were|having|has|have|need|needs|with|and)\b.*$/i, '')
      .trim();

    if (rawCandidate.length < 3) continue;

    const looksLikeDistrictOrPlace =
      KNOWN_DISTRICTS.some((d) => rawCandidate.toLowerCase().includes(d.toLowerCase())) ||
      /\b(camp|shelter|school|hall|hospital|ward|village|nagar|colony|road|street|sector|taluk|district|block)\b/i.test(
        rawCandidate,
      );

    if (looksLikeDistrictOrPlace || !NON_LOCATION_PHRASES.test(rawCandidate)) {
      return rawCandidate;
    }
  }

  return district !== 'Unspecified' ? district : '';
}

/**
 * Deterministic fallback extraction that ONLY records explicitly mentioned facts
 * from citizen messages and never fabricates missing medical details.
 */
export function deterministicExtractFromTranscript(
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
  preferredLanguage: 'en' | 'kn' | 'hi' = 'en',
): ExtractedRequestDraft {
  const userText = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.text.trim())
    .filter(Boolean)
    .join('. ');

  const warningSigns = WARNING_SIGN_PATTERNS.filter((p) => p.regex.test(userText)).map(
    (p) => p.label,
  );

  const vulnerabilities = VULNERABILITY_PATTERNS.filter((p) => p.regex.test(userText)).map(
    (p) => p.label,
  );

  const medicationNeeds = MEDICATION_NEED_PATTERNS.filter((p) => p.regex.test(userText)).map(
    (p) => p.label,
  );

  // Scan newest messages first so district corrections ("My district is Uttar Kannada") override older context
  let district = 'Unspecified';
  const reversedUserTexts = [...messages]
    .filter((m) => m.role === 'user')
    .map((m) => m.text.trim())
    .filter(Boolean)
    .reverse();

  for (const msgText of reversedUserTexts) {
    const explicitDistrictMatch = msgText.match(
      /\b(?:district(?:\s+area)?\s+(?:is|should\s+be|you\s+put|put)?|from\s+district)\s+([A-Za-z\s]{3,40})/i,
    );
    if (explicitDistrictMatch) {
      const resolved = canonicalizeDistrict(explicitDistrictMatch[1]);
      if (resolved !== 'Unspecified') {
        district = resolved;
        break;
      }
    }
    const resolvedAny = canonicalizeDistrict(msgText);
    if (resolvedAny !== 'Unspecified') {
      district = resolvedAny;
      break;
    }
  }

  let affectedCount = 1;
  const countMatch = userText.match(
    /\b(\d{1,2})\s*(people|persons|members|family members|adults|children|log)\b/i,
  );
  if (countMatch) {
    const parsed = Number.parseInt(countMatch[1], 10);
    if (parsed >= 1 && parsed <= 50) affectedCount = parsed;
  }

  let ageGroup = 'Not specified';
  if (/infant|baby|newborn/i.test(userText)) ageGroup = 'Infant / Under 5';
  else if (/child|children|kid/i.test(userText)) ageGroup = 'Child (5–17)';
  else if (/elderly|senior|mother|father|grandmother|grandfather|7\d|8\d|65\+/i.test(userText)) {
    ageGroup = 'Elderly (65+)';
  } else if (/adult/i.test(userText)) {
    ageGroup = 'Adult (18–64)';
  }

  const shelterMatch = userText.match(
    /(relief camp[^.,;]*|school shelter[^.,;]*|community hall[^.,;]*|shelter[^.,;]*)/i,
  );
  const shelterInfo = shelterMatch ? shelterMatch[1].trim() : '';

  const locationText = extractLocationCandidate(userText, district);

  const phoneMatch = userText.match(/(?:\+91[\s-]?)?[6-9]\d{9}/);
  const contactDetails = phoneMatch ? phoneMatch[0] : '';

  const nameMatch = userText.match(/(?:my name is|i am|this is|mera naam)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i);
  const personName = nameMatch ? nameMatch[1].trim() : '';

  // Keep Reported Healthcare Need clean by stripping pure district/name meta-corrections when symptoms exist
  const cleanedHealthSentences = messages
    .filter((m) => m.role === 'user')
    .flatMap((m) => m.text.split(/[.!?\n]+/))
    .map((s) => s.trim())
    .filter((s) => {
      if (!s) return false;
      if (/^(?:my\s+district\s+is|in\s+district\s+area|district\s+is|my\s+name\s+is|i\s+said)\b/i.test(s)) {
        return false;
      }
      if (/^(?:yes|yeah|ok|okay|send|haan|no)$/i.test(s)) {
        return false;
      }
      return true;
    });

  const reportedConcern =
    cleanedHealthSentences.length > 0 ? cleanedHealthSentences.join('. ') : userText;

  return {
    personName,
    ageGroup,
    locationText,
    district,
    shelterInfo,
    reportedConcern,
    warningSigns,
    vulnerabilities,
    medicationNeeds,
    affectedCount,
    preferredLanguage,
    contactDetails,
  };
}
