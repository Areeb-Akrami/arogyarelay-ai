export type PriorityLevel = 'CRITICAL' | 'HIGH' | 'NORMAL';

export interface PriorityRule {
  id: string;
  level: PriorityLevel;
  label: string;
  keywords: string[];
  description: string;
}

export interface PriorityEvaluationInput {
  reportedConcern: string;
  warningSigns?: string[];
  vulnerabilities?: string[];
  affectedCount?: number;
  ageGroup?: string;
}

export interface PriorityEvaluationResult {
  suggestedPriority: PriorityLevel;
  immediateEmergencyWarning: boolean;
  matchedRules: string[];
  explanation: string;
  disclaimer: string;
}

export const DEFAULT_PRIORITY_RULES: PriorityRule[] = [
  {
    id: 'crit_breathing',
    level: 'CRITICAL',
    label: 'Severe difficulty breathing',
    keywords: [
      'difficulty breathing',
      'cannot breathe',
      'can not breathe',
      'unable to breathe',
      'severe shortness of breath',
      'gasping',
      'choking',
      'breathless',
      'breathing problem',
      'saans lene mein',
      'saans nahi',
      'sans phool',
      'dum ghut',
      'usiratada tondare',
      'उसास',
      'सांस लेने में तकलीफ',
      'सांस नहीं',
      'ಉಸಿರಾಟದ ತೊಂದರೆ',
      'ಉಸಿರಾಡಲು ಕಷ್ಟ',
    ],
    description: 'Reported breathing distress or airway obstruction warning sign.',
  },
  {
    id: 'crit_unconscious',
    level: 'CRITICAL',
    label: 'Unconsciousness or unresponsiveness',
    keywords: [
      'unconscious',
      'unresponsive',
      'passed out',
      'fainted and not waking',
      'not waking up',
      'seizure',
      'convulsion',
      'behosh',
      'daura',
      'chakkar aakar gir',
      'बेहोश',
      'ಪ್ರಜ್ಞೆ ತಪ್ಪಿದೆ',
    ],
    description: 'Reported loss of consciousness, unresponsiveness, or active seizure.',
  },
  {
    id: 'crit_bleeding',
    level: 'CRITICAL',
    label: 'Severe uncontrolled bleeding',
    keywords: [
      'severe bleeding',
      'heavy bleeding',
      'uncontrolled bleeding',
      'profuse bleeding',
      'bleeding heavily',
      'खून बह रहा',
      'ತೀವ್ರ ರಕ್ತಸ್ರಾವ',
    ],
    description: 'Reported heavy or uncontrolled hemorrhage.',
  },
  {
    id: 'crit_chest_stroke',
    level: 'CRITICAL',
    label: 'Acute chest pain or sudden neurological weakness',
    keywords: [
      'chest pain',
      'severe chest pressure',
      'stroke',
      'face drooping',
      'slurred speech',
      'paralysis',
      'heart attack',
      'dil ka daura',
      'dil mein daura',
      'dil me daura',
      'dil mein dard',
      'dil me dard',
      'chati mein dard',
      'seene mein dard',
      'ede novu',
      'सीने में दर्द',
      'ಎದೆ ನೋವು',
    ],
    description: 'Reported acute chest pain or sudden neurological deficit.',
  },
  {
    id: 'crit_obstetric_trauma',
    level: 'CRITICAL',
    label: 'Obstetric emergency, drowning, or acute envenomation',
    keywords: [
      'active labor',
      'labour pain',
      'pregnancy bleeding',
      'drowning',
      'snakebite',
      'snake bite',
      'poisoning',
      'electric shock',
      'head injury',
      'fracture with bleeding',
      'ಸರ್ಪ ಕಡಿತ',
      'सांप काटा',
    ],
    description: 'Reported obstetric emergency, submersion, snakebite, poisoning, or major trauma.',
  },
  {
    id: 'high_dehydration_fever',
    level: 'HIGH',
    label: 'High fever, persistent vomiting, or acute dehydration',
    keywords: [
      'high fever',
      'severe diarrhea',
      'diarrhoea',
      'watery stool',
      'persistent vomiting',
      'dehydration',
      'cholera',
      'typhoid',
      'jaundice',
      'tez bukhar',
      'tezz bukhar',
      'ulti',
      'dast',
      'तेज बुखार',
      'ತೀವ್ರ ಜ್ವರ',
    ],
    description: 'Reported acute febrile or waterborne gastrointestinal symptoms needing prompt clinical review.',
  },
  {
    id: 'high_chronic_meds',
    level: 'HIGH',
    label: 'Depletion of essential ongoing medication or life-sustaining care',
    keywords: [
      'insulin',
      'dialysis',
      'oxygen cylinder',
      'asthma inhaler',
      'epilepsy medicine',
      'blood pressure medicine',
      'heart medicine',
      'out of medicine',
      'ran out of medication',
      'diabetic',
      'pregnant',
      'pregnant woman',
      'dawai khatam',
      'dawa khatam',
      'insulin khatam',
      'ಇನ್ಸುಲಿನ್',
      'दवाई खत्म',
    ],
    description: 'Reported disruption to essential chronic healthcare or maternal care.',
  },
  {
    id: 'high_wound_infection',
    level: 'HIGH',
    label: 'Floodwater-exposed wound or suspected infection',
    keywords: [
      'infected wound',
      'deep cut',
      'open wound',
      'floodwater in wound',
      'swelling and pus',
      'injury',
      'burn',
    ],
    description: 'Reported wound exposed to floodwater or showing signs of infection.',
  },
];

export const EMERGENCY_WARNING_TEXT: Record<string, string> = {
  en: 'This could be an emergency. Please seek immediate medical assistance through local emergency services right away. ArogyaRelay AI can record your request for relief coordination, but please do not wait for this application before getting emergency help.',
  kn: 'ಇದು ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಾಗಿರಬಹುದು. ದಯವಿಟ್ಟು ತಕ್ಷಣ ಸ್ಥಳೀಯ ತುರ್ತು ವೈದ್ಯಕೀಯ ಸೇವೆಗಳನ್ನು ಸಂಪರ್ಕಿಸಿ. ಪರಿಹಾರ ಸಮನ್ವಯಕ್ಕಾಗಿ ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ದಾಖಲಿಸಬಹುದು, ಆದರೆ ತುರ್ತು ಸಹಾಯಕ್ಕಾಗಿ ಈ ಅಪ್ಲಿಕೇಶನ್‌ಗೆ ಕಾಯಬೇಡಿ.',
  hi: 'यह एक आपातकालीन स्थिति हो सकती है। कृपया तुरंत स्थानीय आपातकालीन चिकित्सा सेवाओं से सहायता लें। ArogyaRelay AI राहत समन्वय के लिए आपका अनुरोध दर्ज कर सकता है, लेकिन कृपया आपातकालीन मदद के लिए इस ऐप का इंतजार न करें।',
};

const VULNERABLE_HIGH_FACTORS = [
  'elderly',
  'senior',
  'infant',
  'newborn',
  'child under 5',
  'pregnant',
  'lactating',
  'disability',
  'bedridden',
  'chronic illness',
  'dialysis',
  'insulin',
];

export function evaluateRequestPriority(
  input: PriorityEvaluationInput,
  rules: PriorityRule[] = DEFAULT_PRIORITY_RULES,
): PriorityEvaluationResult {
  const combinedText = [
    input.reportedConcern ?? '',
    ...(input.warningSigns ?? []),
    ...(input.vulnerabilities ?? []),
    input.ageGroup ?? '',
  ]
    .join(' ')
    .toLowerCase();

  const matchedCritical: PriorityRule[] = [];
  const matchedHigh: PriorityRule[] = [];

  for (const rule of rules) {
    const matched = rule.keywords.some((kw) => combinedText.includes(kw.toLowerCase()));
    if (matched) {
      if (rule.level === 'CRITICAL') matchedCritical.push(rule);
      else if (rule.level === 'HIGH') matchedHigh.push(rule);
    }
  }

  const normalizedVuln = (input.vulnerabilities ?? []).map((v) => v.toLowerCase());
  const ageText = (input.ageGroup ?? '').toLowerCase();
  const hasHighRiskVulnerability =
    normalizedVuln.some((v) => VULNERABLE_HIGH_FACTORS.some((f) => v.includes(f))) ||
    ageText.includes('elderly') ||
    ageText.includes('65') ||
    ageText.includes('infant') ||
    ageText.includes('under 5');

  const disclaimer =
    'Suggested priority is generated by deterministic safety rules to assist human triage review. It is not a medical diagnosis.';

  if (matchedCritical.length > 0) {
    const labels = matchedCritical.map((r) => r.label);
    return {
      suggestedPriority: 'CRITICAL',
      immediateEmergencyWarning: true,
      matchedRules: labels,
      explanation: `Flagged as CRITICAL by deterministic safety rules due to reported potential emergency warning sign(s): ${labels.join('; ')}. Requires immediate human review and emergency escalation guidance.`,
      disclaimer,
    };
  }

  const highReasons: string[] = matchedHigh.map((r) => r.label);

  if (hasHighRiskVulnerability && (input.reportedConcern ?? '').trim().length > 0) {
    highReasons.push('Vulnerable individual reported (elderly, infant/young child, pregnant, or chronic condition)');
  }

  if ((input.affectedCount ?? 1) >= 5) {
    highReasons.push(`Multiple affected family/group members reported (${input.affectedCount} people)`);
  }

  if (highReasons.length > 0) {
    return {
      suggestedPriority: 'HIGH',
      immediateEmergencyWarning: false,
      matchedRules: highReasons,
      explanation: `Flagged as HIGH priority for prompt human assessment based on: ${highReasons.join('; ')}.`,
      disclaimer,
    };
  }

  return {
    suggestedPriority: 'NORMAL',
    immediateEmergencyWarning: false,
    matchedRules: ['Standard healthcare coordination intake'],
    explanation:
      'No emergency warning signs or high-risk escalation triggers were reported. Queued as NORMAL for standard relief worker review.',
    disclaimer,
  };
}
