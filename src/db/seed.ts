import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  facilityServices,
  facilityStatusAuditLogs,
  healthcareRequests,
  healthFacilities,
  healthGuidance,
  notificationRecords,
  requestUpdates,
  serviceVerifications,
  trustedSources,
  verificationPolicies,
} from './schema.ts';
import { APPROVED_AUTHORITIES } from '../lib/sourceVerification.ts';
import { evaluateRequestPriority } from '../lib/priorityEngine.ts';
import {
  DEFAULT_VERIFICATION_POLICIES,
  getActiveShiftWindow,
  getServiceDefinition,
} from '../lib/careTruthConstants.ts';

interface SeedGuidanceItem {
  slug: string;
  topic: string;
  title: string;
  summary: string;
  body: string;
  sourceDomain: string;
  sourceUrl: string;
  originalPublishedDate: string;
}

const VERIFIED_GUIDANCE_SEED: SeedGuidanceItem[] = [
  {
    slug: 'safe-drinking-water-after-floods',
    topic: 'Safe drinking water',
    title: 'Making Drinking Water Safe During and After Floods',
    summary:
      'Use bottled, boiled, or properly chlorinated water for drinking, cooking, brushing teeth, and washing food when floodwater may have contaminated local water supplies.',
    body: [
      'Floodwaters can carry sewage, agricultural runoff, and infectious organisms into wells, pipes, and storage tanks.',
      '1. Use water from sealed, undamaged commercial containers when available.',
      '2. If safe packaged water is unavailable, filter cloudy water through a clean cloth and bring it to a rolling boil for at least 1 minute before cooling in a covered, clean container.',
      '3. Where boiling is not possible, follow official public-health dosing instructions for approved chlorine tablets or household water-treatment solutions.',
      '4. Do not use floodwater or unboiled well water to wash utensils, prepare infant formula, or brush teeth.',
      'Reference the official World Health Organization water safety guidance for complete operational details.',
    ].join('\n\n'),
    sourceDomain: 'who.int',
    sourceUrl: 'https://www.who.int/health-topics/floods',
    originalPublishedDate: 'WHO Health Topics — Floods (checked 2026-12)',
  },
  {
    slug: 'floodwater-contamination-precautions',
    topic: 'Floodwater contamination',
    title: 'Avoiding Exposure to Contaminated Floodwater',
    summary:
      'Minimise direct skin contact with standing or moving floodwater, which can contain sewage, chemicals, sharp debris, and waterborne pathogens.',
    body: [
      'Standing floodwater often conceals open drains, sharp metal, broken glass, electrical hazards, and biological contaminants.',
      '1. Avoid wading or walking through floodwater whenever safe dry routes exist, especially if you have cuts, sores, or chronic conditions such as diabetes.',
      '2. Keep children away from playing in floodwater or flooded streets.',
      '3. If contact with floodwater cannot be avoided, wear protective waterproof footwear if available and wash exposed skin thoroughly with soap and clean water as soon as possible.',
      '4. Do not touch downed electrical lines or electrical appliances standing in water.',
      'Consult the National Disaster Management Authority (NDMA) official flood preparedness and safety portal for full national guidelines.',
    ].join('\n\n'),
    sourceDomain: 'ndma.gov.in',
    sourceUrl: 'https://ndma.gov.in/',
    originalPublishedDate: 'NDMA Official Flood Safety Guidance (checked 2026-12)',
  },
  {
    slug: 'hygiene-and-sanitation-in-shelters',
    topic: 'Hygiene and sanitation',
    title: 'Hand Hygiene and Basic Sanitation During Displacement',
    summary:
      'Consistent handwashing with soap and safe disposal of waste are essential to prevent infectious outbreaks in flood-affected homes and relief shelters.',
    body: [
      'Crowded emergency shelters and disrupted water systems increase the risk of diarrhoeal and respiratory infections.',
      '1. Wash hands with soap and clean water before preparing or eating food, before feeding infants, after using the toilet, after changing diapers, and after touching floodwater or wet surfaces.',
      '2. Use alcohol-based hand rub if soap and clean water are temporarily unavailable and hands are not visibly soiled.',
      '3. Use designated latrines or sanitation facilities and dispose of children’s faeces safely away from water sources.',
      '4. Keep drinking-water storage containers covered with tight lids and use a clean ladle rather than dipping hands into stored water.',
      'Refer to UNICEF emergency WASH (Water, Sanitation and Hygiene) resources for detailed household guidance.',
    ].join('\n\n'),
    sourceDomain: 'unicef.org',
    sourceUrl: 'https://www.unicef.org/wash',
    originalPublishedDate: 'UNICEF WASH Guidance (checked 2026-12)',
  },
  {
    slug: 'food-safety-during-power-and-flood-disruption',
    topic: 'Food safety',
    title: 'Protecting Food Safety After Flooding or Power Outages',
    summary:
      'Discard any perishable food or non-waterproof packaged items that have come into direct contact with floodwater, and cook food thoroughly before eating.',
    body: [
      'Contaminated or spoiled food can trigger severe gastrointestinal illness when medical access is already disrupted.',
      '1. Discard all unwrapped food, fresh produce, paper/cardboard-packaged items, and screw-cap containers that touched floodwater.',
      '2. Keep raw and cooked foods separate, cook meals thoroughly, and eat cooked food promptly when refrigeration is unavailable.',
      '3. Wash cooking utensils and food preparation surfaces with soap and boiled or disinfected water before reuse.',
      '4. Avoid giving unsafe water or spoiled milk to infants; support safe breastfeeding practices during emergencies where applicable.',
      'See the World Health Organization food safety principles for emergencies.',
    ].join('\n\n'),
    sourceDomain: 'who.int',
    sourceUrl: 'https://www.who.int/health-topics/food-safety',
    originalPublishedDate: 'WHO Food Safety Health Topic (checked 2026-12)',
  },
  {
    slug: 'waterborne-and-vector-disease-prevention',
    topic: 'Waterborne disease prevention',
    title: 'Preventing Waterborne and Mosquito-Borne Illness After Floods',
    summary:
      'Reduce risks of diarrhoeal diseases, leptospirosis, dengue, and malaria by using safe water, preventing mosquito breeding, and seeking prompt care for persistent fever or dehydration.',
    body: [
      'After heavy rain and flooding, stagnant water and compromised sanitation heighten risks of acute diarrhoeal disease, typhoid, hepatitis A/E, leptospirosis, and mosquito-borne illnesses.',
      '1. Drink only safe (boiled, treated, or sealed) water and maintain strict handwashing.',
      '2. Drain or cover standing water in containers around living areas once floodwaters recede to prevent mosquito breeding, and sleep under mosquito nets when available.',
      '3. Watch for early symptoms including watery diarrhoea, repeated vomiting, persistent high fever, yellowing of eyes (jaundice), or severe body ache.',
      '4. Begin oral rehydration solution (ORS) prepared with safe clean water for diarrhoea and seek assessment from a qualified health worker.',
      'Consult the National Centre for Disease Control (NCDC) and Ministry of Health and Family Welfare (MoHFW) for official Indian surveillance and public-health advisories.',
    ].join('\n\n'),
    sourceDomain: 'ncdc.mohfw.gov.in',
    sourceUrl: 'https://ncdc.mohfw.gov.in/',
    originalPublishedDate: 'NCDC Public Health Surveillance Guidance (checked 2026-12)',
  },
  {
    slug: 'wound-care-after-flood-exposure',
    topic: 'Wound-care information',
    title: 'Basic Wound Hygiene and Infection Warning Signs After Flood Exposure',
    summary:
      'Keep open cuts and scrapes out of floodwater, wash minor wounds gently with clean safe water and soap, cover with a clean dressing, and seek medical evaluation for deep, contaminated, or worsening wounds.',
    body: [
      'Floodwater exposure increases the risk of wound infections, including tetanus and bacterial skin infections.',
      '1. Keep existing cuts and wounds covered with clean, waterproof dressings and out of floodwater whenever possible.',
      '2. If a minor wound is exposed to floodwater, rinse thoroughly with clean, safe water and mild soap, pat dry with a clean cloth, and apply a clean bandage.',
      '3. Seek prompt evaluation by a healthcare professional for deep puncture wounds, animal or snake bites, wounds with embedded debris, or if tetanus vaccination status is uncertain.',
      '4. Seek medical care immediately if a wound develops spreading redness, warmth, swelling, pus, worsening pain, or fever.',
      'Refer to IFRC and WHO public-health emergency guidance for wound hygiene standards.',
    ].join('\n\n'),
    sourceDomain: 'ifrc.org',
    sourceUrl: 'https://www.ifrc.org/our-work/health-and-care',
    originalPublishedDate: 'IFRC Health & Care Guidance (checked 2026-12)',
  },
  {
    slug: 'when-to-seek-immediate-medical-attention',
    topic: 'When to seek medical attention',
    title: 'Recognising Emergency Warning Signs Requiring Immediate Medical Care',
    summary:
      'Do not wait for digital coordination or relief callbacks if someone has severe breathing difficulty, unconsciousness, uncontrolled bleeding, chest pain, seizures, or severe dehydration.',
    body: [
      'Certain symptoms signal life-threatening emergencies that require urgent in-person medical attention through local emergency services or the nearest functioning health facility.',
      'Seek immediate emergency assistance if anyone experiences:',
      '• Severe difficulty breathing, gasping, or bluish lips/face.',
      '• Unconsciousness, unresponsiveness, confusion, or seizures.',
      '• Severe or uncontrolled bleeding, major head injury, or suspected snakebite/poisoning.',
      '• Chest pain, sudden facial drooping, arm weakness, or difficulty speaking.',
      '• Obstetric emergencies such as heavy bleeding during pregnancy or complications in labour.',
      '• Signs of severe dehydration in children or elderly people (inability to drink, sunken eyes, lethargy, or little to no urination).',
      'Always contact local official emergency services immediately when emergency warning signs are present.',
    ].join('\n\n'),
    sourceDomain: 'mohfw.gov.in',
    sourceUrl: 'https://mohfw.gov.in/',
    originalPublishedDate: 'MoHFW General Public Health Reference (checked 2026-12)',
  },
  {
    slug: 'general-disaster-health-precautions-vulnerable-groups',
    topic: 'General disaster-related health precautions',
    title: 'Protecting Elderly People, Children, Pregnant Women, and Chronic-Care Patients',
    summary:
      'Plan continuity of essential medicines, dry shelter warmth, clean hydration, and rapid communication for household members with higher medical vulnerability during disasters.',
    body: [
      'Disasters disproportionately affect elderly residents, infants, pregnant women, persons with disabilities, and people who rely on regular treatments such as insulin, antihypertensives, asthma inhalers, or dialysis.',
      '1. Keep essential prescriptions, basic medical records, and an emergency supply of regular medicines in a waterproof pouch when evacuating.',
      '2. Inform relief coordinators immediately if essential daily medicines are running low or lost in floodwaters—do not wait until supplies are completely exhausted.',
      '3. Protect older adults and infants from prolonged dampness and cold to prevent hypothermia and respiratory illness.',
      '4. Ensure pregnant women know the nearest accessible health facility and communicate any warning signs early to local health workers.',
      'Consult the National Health Mission (NHM) and NDMA official portals for disaster health preparedness resources.',
    ].join('\n\n'),
    sourceDomain: 'nhm.gov.in',
    sourceUrl: 'https://nhm.gov.in/',
    originalPublishedDate: 'NHM Community Health Reference (checked 2026-12)',
  },
];

let seedPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

async function runSeed(): Promise<void> {
  // 1. Seed approved authoritative sources idempotently
  const sourceIdByDomain: Record<string, number> = {};
  for (const auth of APPROVED_AUTHORITIES) {
    const existing = await db
      .select()
      .from(trustedSources)
      .where(eq(trustedSources.domain, auth.domain))
      .limit(1);

    if (existing.length > 0) {
      sourceIdByDomain[auth.domain] = existing[0].id;
    } else {
      const inserted = await db
        .insert(trustedSources)
        .values({
          organization: auth.organization,
          domain: auth.domain,
          baseUrl: auth.baseUrl,
          jurisdiction: auth.jurisdiction,
          verificationStatus: 'verified',
          retrievalMethod: 'Official primary authority web portal (manually verified reference)',
          lastCheckedAt: new Date(),
          notes: `Approved ${auth.jurisdiction} primary authority domain.`,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted[0]) {
        sourceIdByDomain[auth.domain] = inserted[0].id;
      }
    }
  }

  // 2. Seed verified health guidance articles idempotently
  for (const item of VERIFIED_GUIDANCE_SEED) {
    const existing = await db
      .select({ id: healthGuidance.id })
      .from(healthGuidance)
      .where(eq(healthGuidance.slug, item.slug))
      .limit(1);

    if (existing.length === 0) {
      const matchedAuth = APPROVED_AUTHORITIES.find((a) => a.domain === item.sourceDomain);
      await db
        .insert(healthGuidance)
        .values({
          slug: item.slug,
          topic: item.topic,
          title: item.title,
          summary: item.summary,
          body: item.body,
          language: 'en',
          availableLanguages: ['en'],
          sourceId: sourceIdByDomain[item.sourceDomain] ?? null,
          sourceOrganization: matchedAuth?.organization ?? item.sourceDomain,
          sourceUrl: item.sourceUrl,
          originalPublishedDate: item.originalPublishedDate,
          lastCheckedAt: new Date(),
          verificationStatus: 'verified',
          isPublished: true,
        })
        .onConflictDoNothing();
    }
  }

  // 3. Seed strictly isolated DEMO DATA scenarios (isDemo = true ONLY)
  const existingDemo = await db
    .select({ id: healthcareRequests.id })
    .from(healthcareRequests)
    .where(eq(healthcareRequests.isDemo, true))
    .limit(1);

  if (existingDemo.length === 0) {
    const demoScenarios = [
      {
        referenceCode: 'AR-DEMO-20261212-CR01',
        personName: 'Lakshmi Devi (Demo)',
        ageGroup: 'Elderly (65+)',
        locationText: 'Low-lying ward near river embankment, Belagavi (Synthetic Demo Location)',
        district: 'Belagavi',
        latitude: 15.8497,
        longitude: 74.4977,
        locationVerified: false,
        shelterInfo: 'Temporary Government School Relief Point (Demo)',
        reportedConcern:
          'Elderly mother experiencing severe difficulty breathing after flood evacuation and damp exposure.',
        warningSigns: ['Severe difficulty breathing'],
        vulnerabilities: ['Elderly person (65+)', 'Chronic condition / ongoing medication'],
        affectedCount: 2,
        preferredLanguage: 'kn',
        contactDetails: '+91 90000 00101',
        contactConsent: true,
        voiceConsent: true,
        voiceTranscript:
          'Citizen: My mother is having difficulty breathing. Assistant: Is she experiencing severe difficulty breathing right now? Citizen: Yes, we are at the school shelter in Belagavi.',
        voiceProvider: 'browser_speech',
        status: 'Under Review',
        assignedWorkerName: 'Dr. Kavitha Rao (Demo Coordinator)',
        initialNote:
          'DEMO DATA: Emergency self-escalation guidance shown immediately to citizen. Coordinator verifying local ambulance/medical team contact.',
      },
      {
        referenceCode: 'AR-DEMO-20261212-HI02',
        personName: 'Ramesh Gowda Family (Demo)',
        ageGroup: 'Child (5–17)',
        locationText: 'Madikeri hillside flood-displaced cluster, Kodagu (Synthetic Demo Location)',
        district: 'Kodagu',
        latitude: 12.4244,
        longitude: 75.7382,
        locationVerified: false,
        shelterInfo: 'Community Hall Temporary Shelter (Demo)',
        reportedConcern:
          'Family of 5 displaced by flooding; two children developed high fever and watery diarrhea overnight after drinking untreated water.',
        warningSigns: ['High fever or persistent vomiting'],
        vulnerabilities: ['Infant or young child (<5)'],
        affectedCount: 5,
        preferredLanguage: 'kn',
        contactDetails: '+91 90000 00102',
        contactConsent: true,
        voiceConsent: true,
        voiceTranscript:
          'Citizen: Flood water entered our lane in Kodagu. 5 family members moved to the community hall and two children have high fever and diarrhea.',
        voiceProvider: 'gemini',
        status: 'Assistance Coordinated',
        assignedWorkerName: 'Arjun Nair (Demo Relief Worker)',
        initialNote:
          'DEMO DATA: Coordinator recorded contact with district mobile health outreach unit for ORS & clinical checkup. Delivery not yet confirmed.',
      },
      {
        referenceCode: 'AR-DEMO-20261212-HI03',
        personName: 'Subramanya Bhat (Demo)',
        ageGroup: 'Elderly (65+)',
        locationText: 'Bantwal riverside lane, Dakshina Kannada (Synthetic Demo Location)',
        district: 'Dakshina Kannada',
        latitude: 12.8906,
        longitude: 75.0345,
        locationVerified: false,
        shelterInfo: 'Staying at upper floor of residence — road access flooded (Demo)',
        reportedConcern:
          'Elderly diabetic resident (74) lost insulin supply in floodwater and has only one day of blood pressure medication remaining.',
        warningSigns: [],
        vulnerabilities: [
          'Elderly person (65+)',
          'Chronic condition / ongoing medication',
          'Person with disability or limited mobility',
        ],
        affectedCount: 2,
        preferredLanguage: 'en',
        contactDetails: '+91 90000 00103',
        contactConsent: true,
        voiceConsent: false,
        voiceTranscript: '',
        voiceProvider: 'text',
        status: 'Follow-up Required',
        assignedWorkerName: 'Meera Shetty (Demo Relief Worker)',
        initialNote:
          'DEMO DATA: Follow-up call scheduled to confirm safe cold-chain insulin replenishment once access road is verified.',
      },
      {
        referenceCode: 'AR-DEMO-20261212-NM04',
        personName: 'Anita Kulkarni Household (Demo)',
        ageGroup: 'Adult (18–64)',
        locationText: 'Karwar coastal ward, Uttara Kannada (Synthetic Demo Location)',
        district: 'Uttara Kannada',
        latitude: 14.8136,
        longitude: 74.1297,
        locationVerified: false,
        shelterInfo: 'Home intact, borewell submerged by storm water (Demo)',
        reportedConcern:
          'Requesting verified drinking-water purification guidance and hygiene information after local borewell was inundated by floodwater.',
        warningSigns: [],
        vulnerabilities: [],
        affectedCount: 4,
        preferredLanguage: 'hi',
        contactDetails: '+91 90000 00104',
        contactConsent: true,
        voiceConsent: false,
        voiceTranscript: '',
        voiceProvider: 'text',
        status: 'New',
        assignedWorkerName: '',
        initialNote:
          'DEMO DATA: Citizen provided verified WHO safe drinking water guidance link upon intake.',
      },
    ];

    for (const s of demoScenarios) {
      const evaluation = evaluateRequestPriority({
        reportedConcern: s.reportedConcern,
        warningSigns: s.warningSigns,
        vulnerabilities: s.vulnerabilities,
        affectedCount: s.affectedCount,
        ageGroup: s.ageGroup,
      });

      const [inserted] = await db
        .insert(healthcareRequests)
        .values({
          referenceCode: s.referenceCode,
          isDemo: true,
          personName: s.personName,
          ageGroup: s.ageGroup,
          locationText: s.locationText,
          district: s.district,
          latitude: s.latitude,
          longitude: s.longitude,
          locationVerified: s.locationVerified,
          shelterInfo: s.shelterInfo,
          reportedConcern: s.reportedConcern,
          warningSigns: s.warningSigns,
          vulnerabilities: s.vulnerabilities,
          affectedCount: s.affectedCount,
          preferredLanguage: s.preferredLanguage,
          contactDetails: s.contactDetails,
          contactConsent: s.contactConsent,
          voiceConsent: s.voiceConsent,
          voiceTranscript: s.voiceTranscript,
          voiceProvider: s.voiceProvider,
          suggestedPriority: evaluation.suggestedPriority,
          priorityExplanation: evaluation.explanation,
          status: s.status,
          assignedWorkerName: s.assignedWorkerName,
        })
        .onConflictDoNothing()
        .returning();

      if (inserted) {
        await db.insert(requestUpdates).values({
          requestId: inserted.id,
          authorUid: 'demo-system',
          authorName: s.assignedWorkerName || 'ArogyaRelay Demo Seed',
          updateType: s.status === 'Assistance Coordinated' ? 'coordination_action' : 'note',
          previousStatus: 'New',
          newStatus: s.status,
          note: s.initialNote,
        });

        await db.insert(notificationRecords).values({
          requestId: inserted.id,
          channel: 'in_app',
          recipientMasked: 'Citizen Portal Tracker (DEMO DATA)',
          message: `Request ${s.referenceCode} recorded with status "${s.status}".`,
          provider: 'ArogyaRelay In-App',
          deliveryStatus: 'delivered',
        });

        await db.insert(auditLogs).values({
          actorUid: 'demo-system',
          actorEmail: 'demo@arogyarelay.local',
          actorRole: 'system',
          action: 'DEMO_CASE_SEEDED',
          entityType: 'healthcare_request',
          entityId: s.referenceCode,
          details: {
            suggestedPriority: evaluation.suggestedPriority,
            status: s.status,
            note: 'Synthetic demonstration scenario',
          },
          isDemo: true,
        });
      }
    }
  }

  // 4. Seed CareTruth configurable verification policies (idempotent across live & demo)
  for (const policy of DEFAULT_VERIFICATION_POLICIES) {
    await db
      .insert(verificationPolicies)
      .values({
        serviceCategory: policy.serviceCategory,
        displayName: policy.displayName,
        maxValidMinutes: policy.maxValidMinutes,
        expireOnShiftChange: policy.expireOnShiftChange,
        graceWarningMinutes: policy.graceWarningMinutes,
        requiresEvidenceForUnavailable: policy.requiresEvidenceForUnavailable,
        updatedByUid: 'system-policy-seed',
      })
      .onConflictDoNothing();
  }

  // 5. Seed strictly isolated DEMO DATA CareTruth facilities (isDemo = true ONLY — zero invented LIVE facilities!)
  const existingDemoFacilities = await db
    .select({ id: healthFacilities.id })
    .from(healthFacilities)
    .where(eq(healthFacilities.isDemo, true))
    .limit(1);

  if (existingDemoFacilities.length === 0) {
    const now = Date.now();
    const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000);
    const activeShift = getActiveShiftWindow(new Date(now));

    const demoFacilitiesSeed = [
      {
        facilityCode: 'CT-DEMO-FAC01',
        name: '[DEMO DATA] Kodagu District Relief & Maternity Centre',
        facilityType: 'Government District Hospital',
        address: 'College Road, Madikeri, Kodagu (Synthetic Demo Facility)',
        taluk: 'Madikeri',
        district: 'Kodagu',
        latitude: 12.4262,
        longitude: 75.7389,
        contactPhone: '+91 8272 220100',
        emergencyPhone: '108',
        officialDirectorySource: 'DEMO DATA Register (Synthetic Test Scenario)',
        officiallyListedServices: [
          'maternity_delivery',
          'general_emergency',
          'oxygen_availability',
          'doctor_availability',
          'night_shift_coverage',
          'ambulance_coordination',
        ],
        services: [
          {
            serviceCode: 'maternity_delivery',
            status: 'AVAILABLE',
            hoursOld: 1,
            shift: activeShift,
            capacityNote: 'Labour room & duty OB/GYN confirmed operational (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'general_emergency',
            status: 'AVAILABLE',
            hoursOld: 1.5,
            shift: activeShift,
            capacityNote: 'Casualty stabilization active (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'oxygen_availability',
            status: 'LIMITED',
            hoursOld: 2,
            shift: activeShift,
            capacityNote: 'Approximately 6 hours backup cylinder stock',
            restrictionNote: 'Priority reserved for acute hypoxia & emergency triage cases pending refill.',
            unavailableReason: '',
          },
          {
            serviceCode: 'doctor_availability',
            status: 'AVAILABLE',
            hoursOld: 11, // Deliberately expired (>8h) to demonstrate UNVERIFIED freshness transition!
            shift: 'Night',
            capacityNote: 'Earlier shift log (expired)',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'night_shift_coverage',
            status: 'UNAVAILABLE',
            hoursOld: 2.5,
            shift: 'Night',
            capacityNote: 'Nursing triage desk only overnight',
            restrictionNote: 'On-call specialist transfer required after 22:00.',
            unavailableReason: 'Night-shift duty medical officer post temporarily unassigned (Demo).',
          },
          {
            serviceCode: 'ambulance_coordination',
            status: 'AVAILABLE',
            hoursOld: 2,
            shift: activeShift,
            capacityNote: '108 coordinator link active (Demo)',
            restrictionNote: '',
            unavailableReason: '',
          },
        ],
      },
      {
        facilityCode: 'CT-DEMO-FAC02',
        name: '[DEMO DATA] Bhatkal Coastal Demo Referral Clinic',
        facilityType: 'Taluk Hospital',
        address: 'Main Highway Ward, Bhatkal, Uttara Kannada (Synthetic Demo Facility)',
        taluk: 'Bhatkal',
        district: 'Uttara Kannada',
        latitude: 13.9877,
        longitude: 74.5442,
        contactPhone: '+91 8385 226100',
        emergencyPhone: '108',
        officialDirectorySource: 'DEMO DATA Register (Synthetic Test Scenario)',
        officiallyListedServices: [
          'maternity_delivery',
          'general_emergency',
          'oxygen_availability',
          'essential_medicines',
          'doctor_availability',
        ],
        services: [
          {
            serviceCode: 'maternity_delivery',
            status: 'AVAILABLE',
            hoursOld: 16, // Expired -> CareTruth dynamically evaluates as UNVERIFIED!
            shift: 'Morning',
            capacityNote: 'Earlier confirmation expired',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'general_emergency',
            status: 'AVAILABLE',
            hoursOld: 1,
            shift: activeShift,
            capacityNote: 'OPD & urgent wound stabilization active (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'oxygen_availability',
            status: 'UNAVAILABLE',
            hoursOld: 1,
            shift: activeShift,
            capacityNote: '0 emergency manifold beds active',
            restrictionNote: 'Route severe respiratory cases to verified alternative.',
            unavailableReason: 'Central manifold valve servicing in progress (Demo).',
          },
          {
            serviceCode: 'essential_medicines',
            status: 'AVAILABLE',
            hoursOld: 3,
            shift: activeShift,
            capacityNote: 'ORS, insulin cold-box, antibiotics stocked (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'doctor_availability',
            status: 'AVAILABLE',
            hoursOld: 1,
            shift: activeShift,
            capacityNote: 'Duty Medical Officer on site (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
        ],
      },
      {
        facilityCode: 'CT-DEMO-FAC03',
        name: '[DEMO DATA] Belagavi Flood Relief Demo Hospital',
        facilityType: 'Emergency & Maternity Centre',
        address: 'Fort Road Relief Corridor, Belagavi (Synthetic Demo Facility)',
        taluk: 'Belagavi',
        district: 'Belagavi',
        latitude: 15.854,
        longitude: 74.502,
        contactPhone: '+91 831 2400108',
        emergencyPhone: '112',
        officialDirectorySource: 'DEMO DATA Register (Synthetic Test Scenario)',
        officiallyListedServices: [
          'maternity_delivery',
          'oxygen_availability',
          'blood_availability',
          'laboratory_services',
          'ambulance_coordination',
        ],
        services: [
          {
            serviceCode: 'maternity_delivery',
            status: 'AVAILABLE',
            hoursOld: 0.75,
            shift: activeShift,
            capacityNote: '4 maternity beds & C-section theatre confirmed ready (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'oxygen_availability',
            status: 'AVAILABLE',
            hoursOld: 1.2,
            shift: activeShift,
            capacityNote: '18 oxygenated emergency beds verified (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'blood_availability',
            status: 'LIMITED',
            hoursOld: 2,
            shift: activeShift,
            capacityNote: 'O+, A+, B+ units available; O- & B- depleted',
            restrictionNote: 'Cross-match required prior to transfer for rare blood groups.',
            unavailableReason: '',
          },
          {
            serviceCode: 'laboratory_services',
            status: 'UNVERIFIED',
            hoursOld: null as number | null,
            shift: '',
            capacityNote: '',
            restrictionNote: '',
            unavailableReason: '',
          },
          {
            serviceCode: 'ambulance_coordination',
            status: 'AVAILABLE',
            hoursOld: 1,
            shift: activeShift,
            capacityNote: '2 BLS ambulances stationed on standby (Demo).',
            restrictionNote: '',
            unavailableReason: '',
          },
        ],
      },
    ];

    for (const facSeed of demoFacilitiesSeed) {
      const [fac] = await db
        .insert(healthFacilities)
        .values({
          facilityCode: facSeed.facilityCode,
          isDemo: true,
          name: facSeed.name,
          facilityType: facSeed.facilityType,
          address: facSeed.address,
          taluk: facSeed.taluk,
          district: facSeed.district,
          state: 'Karnataka',
          latitude: facSeed.latitude,
          longitude: facSeed.longitude,
          contactPhone: facSeed.contactPhone,
          emergencyPhone: facSeed.emergencyPhone,
          officialDirectorySource: facSeed.officialDirectorySource,
          officiallyListedServices: facSeed.officiallyListedServices,
          operatingHours: '24x7 Demo Facility Directory Schedule',
          active: true,
        })
        .onConflictDoNothing()
        .returning();

      if (!fac) continue;

      for (const svcSeed of facSeed.services) {
        const def = getServiceDefinition(svcSeed.serviceCode);
        const verifiedAt = svcSeed.hoursOld !== null ? hoursAgo(svcSeed.hoursOld) : null;
        const policy =
          DEFAULT_VERIFICATION_POLICIES.find((p) => p.serviceCategory === def.serviceCategory) ??
          DEFAULT_VERIFICATION_POLICIES[DEFAULT_VERIFICATION_POLICIES.length - 1];
        const nextExpected = verifiedAt
          ? new Date(verifiedAt.getTime() + policy.maxValidMinutes * 60_000)
          : null;

        const [svcRow] = await db
          .insert(facilityServices)
          .values({
            facilityId: fac.id,
            serviceCode: def.serviceCode,
            serviceName: def.serviceName,
            serviceCategory: def.serviceCategory,
            officiallyListed: true,
            currentStatus: svcSeed.status,
            currentShift: svcSeed.shift,
            capacityNote: svcSeed.capacityNote,
            restrictionNote: svcSeed.restrictionNote,
            unavailableReason: svcSeed.unavailableReason,
            evidenceRef: verifiedAt ? 'DEMO-SHIFT-REGISTER' : '',
            lastVerifiedAt: verifiedAt,
            verifiedByUid: verifiedAt ? 'demo-facility-officer' : '',
            verifiedByRole: verifiedAt ? 'relief_worker' : '',
            nextExpectedVerificationAt: nextExpected,
            isDemo: true,
          })
          .returning();

        if (svcRow && verifiedAt) {
          await db.insert(serviceVerifications).values({
            facilityId: fac.id,
            facilityServiceId: svcRow.id,
            isDemo: true,
            submittedByUid: 'demo-facility-officer',
            submittedByName: 'Demo Facility Officer',
            submittedByRole: 'relief_worker',
            shift: svcSeed.shift || 'Morning',
            previousStatus: 'UNVERIFIED',
            reportedStatus: svcSeed.status,
            capacityNote: svcSeed.capacityNote,
            restrictionNote: svcSeed.restrictionNote,
            unavailableReason: svcSeed.unavailableReason,
            evidenceRef: 'DEMO-SHIFT-REGISTER',
            nextExpectedVerificationAt: nextExpected,
            triggeredDispute: false,
            createdAt: verifiedAt,
          });
        }
      }

      await db.insert(facilityStatusAuditLogs).values({
        facilityId: fac.id,
        isDemo: true,
        actorUid: 'demo-system',
        actorRole: 'system',
        action: 'FACILITY_REGISTERED',
        previousStatus: '',
        newStatus: 'REGISTERED',
        reason: 'Synthetic DEMO DATA CareTruth demonstration facility seeded.',
        metadata: { facilityCode: fac.facilityCode, district: fac.district },
      });
    }
  }
}
