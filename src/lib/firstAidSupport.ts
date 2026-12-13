import type { SupportedLanguage } from '../types';

export interface FirstAidTip {
  id: string;
  title: string;
  steps: string[];
  sourceLabel: string;
}

export const COMMON_ESSENTIAL_MEDICINE_NEEDS = [
  'Insulin (diabetes supply)',
  'Blood pressure / cardiac medication',
  'Asthma inhaler / nebuliser',
  'ORS / clean hydration packets',
  'Fever / pain relief (for doctor review)',
  'Antiseptic / wound dressing kit',
  'Daily prescription replenishment',
] as const;

export const EMERGENCY_HELPLINES = [
  { number: '112', label: 'National Emergency (All-in-One)' },
  { number: '108', label: 'Medical Ambulance Service' },
  { number: '104', label: 'State Health Advice Helpline' },
] as const;

export function getSafeInterimCareTips(params: {
  reportedConcern: string;
  warningSigns: string[];
  medicationNeeds: string[];
  language: SupportedLanguage;
}): FirstAidTip[] {
  const combined = [
    params.reportedConcern,
    ...params.warningSigns,
    ...params.medicationNeeds,
  ]
    .join(' ')
    .toLowerCase();

  const tips: FirstAidTip[] = [];

  if (/chest|heart|dil|breath|saans|unconscious|behosh|daura|bleed|snake|seizure/i.test(combined)) {
    tips.push({
      id: 'emergency-escalation',
      title:
        params.language === 'hi'
          ? 'तत्काल आपातकालीन सुरक्षा कदम (प्रतीक्षा न करें)'
          : params.language === 'kn'
            ? 'ತಕ್ಷಣದ ತುರ್ತು ಸುರಕ್ಷತಾ ಕ್ರಮಗಳು (ಕಾಯಬೇಡಿ)'
            : 'Immediate Emergency Safety Steps (Do Not Wait)',
      steps:
        params.language === 'hi'
          ? [
              'तुरंत 108 (एम्बुलेंस) या 112 पर कॉल करें और निकटतम स्वास्थ्य केंद्र से संपर्क करें।',
              'व्यक्ति को शांत और आरामदायक स्थिति में बैठाएं या सुरक्षित करवट लिटाएं; भीड़ न लगाएं।',
              'यदि सांस लेने में तकलीफ हो तो तंग कपड़े ढीले करें और किसी भी बेहोश व्यक्ति को पानी या दवा न दें।',
            ]
          : params.language === 'kn'
            ? [
                'ತಕ್ಷಣ 108 (ಆಂಬ್ಯುಲೆನ್ಸ್) ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ ಮತ್ತು ಹತ್ತಿರದ ಆರೋಗ್ಯ ಕೇಂದ್ರಕ್ಕೆ ಮಾಹಿತಿ ನೀಡಿ.',
                'ವ್ಯಕ್ತಿಯನ್ನು ಶಾಂತವಾಗಿ ಕೂರಿಸಿ ಅಥವಾ ಸುರಕ್ಷಿತ ಸ್ಥಿತಿಯಲ್ಲಿ ಇರಿಸಿ; ಸುತ್ತಲೂ ಗಾಳಿ ಆಡುವಂತೆ ನೋಡಿಕೊಳ್ಳಿ.',
                'ಪ್ರಜ್ಞಾಹೀನ ವ್ಯಕ್ತಿಗೆ ಯಾವುದೇ ನೀರು ಅಥವಾ ಮಾತ್ರೆಗಳನ್ನು ಬಾಯಿಯ ಮೂಲಕ ನೀಡಬೇಡಿ.',
              ]
            : [
                'Call 108 (Ambulance) or 112 immediately — do not wait for relief callbacks.',
                'Keep the person calm, seated upright if breathless, or in a safe recovery position if drowsy.',
                'Loosen tight clothing around the neck/chest and never give fluids or tablets to an unconscious person.',
              ],
      sourceLabel: 'MoHFW / NDMA Emergency Warning Guidance',
    });
  }

  if (/fever|bukhar|diarrh|vomit|ulti|dast|ors|water|dehydrat/i.test(combined)) {
    tips.push({
      id: 'hydration-ors',
      title:
        params.language === 'hi'
          ? 'सुरक्षित पानी और ORS देखभाल'
          : params.language === 'kn'
            ? 'ಸುರಕ್ಷಿತ ಕುಡಿಯುವ ನೀರು ಮತ್ತು ORS ಆರೈಕೆ'
            : 'Safe Hydration & Fever Supportive Care',
      steps:
        params.language === 'hi'
          ? [
              'केवल उबला हुआ (कम से कम 1 मिनट) या सीलबंद पानी ही पीने और ORS बनाने के लिए उपयोग करें।',
              'दस्त या उल्टी होने पर थोड़ा-थोड़ा करके लगातार ORS घोल पिलाते रहें।',
              'यदि बच्चा सुस्त हो जाए, आँखें धंस जाएं या पानी न पी पाए तो तुरंत डॉक्टर को दिखाएं।',
            ]
          : params.language === 'kn'
            ? [
                'ಕುಡಿಯಲು ಮತ್ತು ORS ತಯಾರಿಸಲು ಕುದಿಸಿ ಆರಿಸಿದ (ಕನಿಷ್ಠ 1 ನಿಮಿಷ) ಅಥವಾ ಸೀಲ್ ಮಾಡಿದ ನೀರನ್ನೇ ಬಳಸಿ.',
                'ಭೇದಿ ಅಥವಾ ವಾಂತಿ ಇದ್ದರೆ ಸಣ್ಣ ಪ್ರಮಾಣದಲ್ಲಿ ಆಗಾಗ ORS ದ್ರಾವಣವನ್ನು ನೀಡಿ.',
                'ಮಗು ಅಥವಾ ವೃದ್ಧರು ನೀರು ಕುಡಿಯಲು ಸಾಧ್ಯವಾಗದಿದ್ದರೆ ತಕ್ಷಣ ವೈದ್ಯರನ್ನು ಸಂಪರ್ಕಿಸಿ.',
              ]
            : [
                'Use only sealed commercial water or water brought to a rolling boil for at least 1 minute.',
                'Give small, frequent sips of Oral Rehydration Solution (ORS) prepared with safe water.',
                'Seek immediate medical care if lethargy, inability to drink, or sunken eyes appear.',
              ],
      sourceLabel: 'WHO / NCDC Waterborne & Flood Safety',
    });
  }

  if (/wound|cut|injury|bandage|burn|floodwater/i.test(combined)) {
    tips.push({
      id: 'wound-hygiene',
      title: 'Safe Wound Hygiene After Flood Exposure',
      steps: [
        'Keep open cuts out of standing floodwater and wash minor wounds gently with clean safe water and soap.',
        'Pat dry with a clean cloth and cover with a clean dry dressing.',
        'Seek doctor evaluation for deep punctures, embedded debris, tetanus booster check, or spreading redness/fever.',
      ],
      sourceLabel: 'IFRC / WHO Wound Hygiene Standards',
    });
  }

  if (/insulin|bp|pressure|inhaler|diabet|dialysis|medicine|dawai|tablet/i.test(combined)) {
    tips.push({
      id: 'chronic-med-continuity',
      title: 'Essential Medicine & Prescription Continuity',
      steps: [
        'Keep remaining medicines, inhalers, and prescriptions inside a dry waterproof pouch.',
        'Store insulin as cool as possible away from direct heat and notify the coordinator immediately of remaining doses.',
        'Note the exact medicine name and strength in the Medicine Needs box so a reviewing doctor or pharmacist can verify replacement.',
      ],
      sourceLabel: 'NHM / NDMA Vulnerable Care Guidance',
    });
  }

  return tips;
}
