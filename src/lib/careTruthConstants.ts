export type CareTruthStatus =
  | 'AVAILABLE'
  | 'LIMITED'
  | 'UNAVAILABLE'
  | 'UNVERIFIED'
  | 'DISPUTED';

export type CareTruthShift = 'Morning' | 'Afternoon' | 'Night' | '24x7';

export type ServicePolicyCategory =
  | 'emergency_staffing'
  | 'maternity_delivery'
  | 'equipment_oxygen'
  | 'pharmacy_stock'
  | 'diagnostics_blood'
  | 'general_service';

export interface CareTruthServiceDefinition {
  serviceCode: string;
  serviceName: string;
  serviceCategory: ServicePolicyCategory;
  isCriticalService: boolean;
  keywords: RegExp;
}

export const CARETRUTH_SHIFTS: CareTruthShift[] = ['Morning', 'Afternoon', 'Night', '24x7'];

export const CARETRUTH_SERVICE_CATALOG: CareTruthServiceDefinition[] = [
  {
    serviceCode: 'general_emergency',
    serviceName: 'General emergency',
    serviceCategory: 'emergency_staffing',
    isCriticalService: true,
    keywords: /(?:\b(?:emergency|casualty|trauma|critical care|triage)\b|आपातकाल|ತುರ್ತು)/i,
  },
  {
    serviceCode: 'maternity_delivery',
    serviceName: 'Maternity and delivery',
    serviceCategory: 'maternity_delivery',
    isCriticalService: true,
    keywords: /(?:\b(?:maternity|delivery|pregnant|obstetric|labour|labor|birth|gynec|prashooti)\b|प्रसूति|डिलीवरी|ಹೆರಿಗೆ|ಗರ್ಭಿಣಿ)/i,
  },
  {
    serviceCode: 'ambulance_coordination',
    serviceName: 'Ambulance coordination',
    serviceCategory: 'emergency_staffing',
    isCriticalService: true,
    keywords: /(?:\b(?:ambulance|108|patient transport)\b|एम्बुलेंस|ಆಂಬ್ಯುಲೆನ್ಸ್)/i,
  },
  {
    serviceCode: 'doctor_availability',
    serviceName: 'Doctor availability',
    serviceCategory: 'emergency_staffing',
    isCriticalService: true,
    keywords: /(?:\b(?:doctor|physician|medical officer|surgeon|duty doctor)\b|डॉक्टर|ವೈದ್ಯ)/i,
  },
  {
    serviceCode: 'nursing_availability',
    serviceName: 'Nursing availability',
    serviceCategory: 'emergency_staffing',
    isCriticalService: false,
    keywords: /(?:\b(?:nurse|nursing|staff nurse)\b|नर्स|ನರ್ಸ್)/i,
  },
  {
    serviceCode: 'laboratory_services',
    serviceName: 'Laboratory services',
    serviceCategory: 'diagnostics_blood',
    isCriticalService: false,
    keywords: /(?:\b(?:lab|laboratory|diagnostics|blood test|testing|pathology)\b|लैब|जांच|ಪ್ರಯೋಗಾಲಯ)/i,
  },
  {
    serviceCode: 'blood_availability',
    serviceName: 'Blood availability',
    serviceCategory: 'diagnostics_blood',
    isCriticalService: true,
    keywords: /(?:\b(?:blood bank|blood unit|blood availability|plasma|platelet|transfusion|blood)\b|रक्त|ರಕ್ತ)/i,
  },
  {
    serviceCode: 'pharmacy',
    serviceName: 'Pharmacy',
    serviceCategory: 'pharmacy_stock',
    isCriticalService: false,
    keywords: /(?:\b(?:pharmacy|dispensary|chemist|medical store)\b|फार्मेसी|ದವಾಖಾನೆ|ಔಷಧಾಲಯ)/i,
  },
  {
    serviceCode: 'essential_medicines',
    serviceName: 'Essential medicines',
    serviceCategory: 'pharmacy_stock',
    isCriticalService: true,
    keywords: /(?:\b(?:insulin|medicine|medicines|essential medicine|ors|inhaler|antibiotic)\b|दवाई|ಔಷಧಿ)/i,
  },
  {
    serviceCode: 'oxygen_availability',
    serviceName: 'Oxygen availability',
    serviceCategory: 'equipment_oxygen',
    isCriticalService: true,
    keywords: /(?:\b(?:oxygen|o2|ventilator|cylinder|concentrator)\b|ऑक्सीजन|ಆಮ್ಲಜನಕ|ಆಕ್ಸಿಜನ್)/i,
  },
  {
    serviceCode: 'emergency_equipment',
    serviceName: 'Emergency equipment',
    serviceCategory: 'equipment_oxygen',
    isCriticalService: true,
    keywords: /\b(equipment|defibrillator|nebuliser|nebulizer|ecg|suction|monitor|icu)\b/i,
  },
  {
    serviceCode: 'night_shift_coverage',
    serviceName: 'Night-shift medical coverage',
    serviceCategory: 'emergency_staffing',
    isCriticalService: true,
    keywords: /(?:\b(?:night shift|night coverage|24x7|night doctor|after hours)\b|रात में|ರಾತ್ರಿ)/i,
  },
];

export interface VerificationPolicyRule {
  serviceCategory: ServicePolicyCategory;
  displayName: string;
  maxValidMinutes: number;
  expireOnShiftChange: boolean;
  graceWarningMinutes: number;
  requiresEvidenceForUnavailable: boolean;
}

export const DEFAULT_VERIFICATION_POLICIES: VerificationPolicyRule[] = [
  {
    serviceCategory: 'emergency_staffing',
    displayName: 'Emergency Staffing & Shift Coverage',
    maxValidMinutes: 480, // 8 hours or shift change
    expireOnShiftChange: true,
    graceWarningMinutes: 60,
    requiresEvidenceForUnavailable: false,
  },
  {
    serviceCategory: 'maternity_delivery',
    displayName: 'Maternity & Delivery Readiness',
    maxValidMinutes: 480, // 8 hours
    expireOnShiftChange: true,
    graceWarningMinutes: 60,
    requiresEvidenceForUnavailable: false,
  },
  {
    serviceCategory: 'equipment_oxygen',
    displayName: 'Oxygen & Critical Equipment',
    maxValidMinutes: 360, // 6 hours
    expireOnShiftChange: false,
    graceWarningMinutes: 60,
    requiresEvidenceForUnavailable: true,
  },
  {
    serviceCategory: 'pharmacy_stock',
    displayName: 'Pharmacy & Essential Medicine Stock',
    maxValidMinutes: 720, // 12 hours
    expireOnShiftChange: false,
    graceWarningMinutes: 90,
    requiresEvidenceForUnavailable: false,
  },
  {
    serviceCategory: 'diagnostics_blood',
    displayName: 'Laboratory & Blood Bank Stock',
    maxValidMinutes: 480, // 8 hours
    expireOnShiftChange: false,
    graceWarningMinutes: 60,
    requiresEvidenceForUnavailable: false,
  },
  {
    serviceCategory: 'general_service',
    displayName: 'General Facility Services',
    maxValidMinutes: 720, // 12 hours
    expireOnShiftChange: false,
    graceWarningMinutes: 120,
    requiresEvidenceForUnavailable: false,
  },
];

export const CITIZEN_REPORT_CATEGORIES = [
  {
    value: 'listed_available_inaccessible',
    label: 'Facility listed as available, but service was inaccessible',
  },
  {
    value: 'closed_during_hours',
    label: 'Facility closed during listed operational hours',
  },
  {
    value: 'temporarily_unavailable',
    label: 'Service temporarily unavailable on arrival',
  },
  {
    value: 'wrong_contact',
    label: 'Incorrect facility phone number or contact details',
  },
  {
    value: 'other',
    label: 'Other service accessibility problem',
  },
] as const;

export function matchCareTruthServiceCode(rawText: string): CareTruthServiceDefinition | null {
  const clean = rawText.trim();
  if (!clean) return null;
  for (const svc of CARETRUTH_SERVICE_CATALOG) {
    if (svc.keywords.test(clean) || clean.toLowerCase().includes(svc.serviceCode.toLowerCase())) {
      return svc;
    }
  }
  return null;
}

export function getServiceDefinition(serviceCode: string): CareTruthServiceDefinition {
  return (
    CARETRUTH_SERVICE_CATALOG.find((s) => s.serviceCode === serviceCode) ?? {
      serviceCode,
      serviceName: serviceCode.replace(/_/g, ' '),
      serviceCategory: 'general_service',
      isCriticalService: false,
      keywords: /$^/,
    }
  );
}

/**
 * Computes active standard Indian health facility shift window for shift-change expiry checks.
 */
export function getActiveShiftWindow(date: Date = new Date()): CareTruthShift {
  const hour = date.getHours();
  if (hour >= 8 && hour < 14) return 'Morning';
  if (hour >= 14 && hour < 20) return 'Afternoon';
  return 'Night';
}
