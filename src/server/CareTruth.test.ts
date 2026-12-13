import test from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import {
  DEFAULT_VERIFICATION_POLICIES,
  type ServicePolicyCategory,
  type VerificationPolicyRule,
} from '../lib/careTruthConstants.ts';

function getPolicy(category: ServicePolicyCategory): VerificationPolicyRule {
  const found = DEFAULT_VERIFICATION_POLICIES.find((p) => p.serviceCategory === category);
  if (!found) {
    throw new Error(`Missing default policy for ${category}`);
  }
  return found;
}
import { detectCareTruthServiceIntent } from '../lib/agentIntents.ts';
import {
  detectServiceMismatch,
  detectVerificationConflict,
  evaluateServiceFreshness,
} from './CareTruthEngine.ts';
import { selectVerifiedAlternatives } from './AccessFallbackEngine.ts';
import { runConversationalIntakeTurn } from './geminiService.ts';
import { requireAuth, requireRole, type AuthRequest, type ProfileRecord } from '../middleware/auth.ts';
import type { CareTruthFacilityView, CareTruthServiceView } from '../types.ts';

function makeServiceView(overrides: Partial<CareTruthServiceView> = {}): CareTruthServiceView {
  return {
    id: 1,
    facilityId: 1,
    serviceCode: 'maternity_delivery',
    serviceName: 'Maternity & Delivery',
    serviceCategory: 'clinical_service',
    officiallyListed: true,
    recordedStatus: 'AVAILABLE',
    effectiveStatus: 'AVAILABLE',
    freshnessState: 'current',
    freshnessReason: 'Verified 15m ago during Morning shift.',
    isExpired: false,
    minutesSinceVerification: 15,
    currentShift: 'Morning',
    capacityNote: '2 labour beds available',
    restrictionNote: '',
    unavailableReason: '',
    evidenceRef: 'SHIFT-LOG-01',
    lastVerifiedAt: new Date().toISOString(),
    verifiedByRole: 'facility_staff',
    nextExpectedVerificationAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeFacilityView(
  id: number,
  name: string,
  overrides: Partial<CareTruthFacilityView> = {},
): CareTruthFacilityView {
  return {
    id,
    facilityCode: `CT-TEST-${id}`,
    isDemo: true,
    name,
    facilityType: 'Government Hospital',
    address: `${name} Road`,
    taluk: 'Madikeri',
    district: 'Kodagu',
    state: 'Karnataka',
    latitude: 12.4244,
    longitude: 75.7382,
    distanceKm: null,
    contactPhone: '08272-220100',
    emergencyPhone: '108',
    officialDirectorySource: 'State Health Registry',
    officiallyListedServices: ['maternity_delivery', 'ambulance_coordination'],
    operatingHours: '24x7',
    active: true,
    services: [makeServiceView({ facilityId: id })],
    readinessSummary: {
      availableCount: 1,
      limitedCount: 0,
      unavailableCount: 0,
      unverifiedCount: 0,
      disputedCount: 0,
      latestVerifiedAt: new Date().toISOString(),
    },
    ...overrides,
  };
}

function createMockRes() {
  let statusCode = 200;
  let jsonBody: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, unknown> | null,
  };
}

// Scenario 1: Fresh staff confirmation returns verified AVAILABLE status
test('Scenario 1: recent staff confirmation validates service as AVAILABLE with current freshness', () => {
  const now = new Date('2026-12-13T10:30:00Z');
  const verifiedAt = new Date('2026-12-13T10:00:00Z');
  const policy: VerificationPolicyRule = getPolicy('maternity_delivery');

  const result = evaluateServiceFreshness({
    recordedStatus: 'AVAILABLE',
    serviceCategory: 'maternity_delivery',
    lastVerifiedAt: verifiedAt,
    currentShift: 'Morning',
    activeShiftNow: 'Morning',
    policy,
    now,
  });

  assert.equal(result.effectiveStatus, 'AVAILABLE');
  assert.equal(result.freshnessState, 'current');
  assert.equal(result.isExpired, false);
  assert.equal(result.minutesSinceVerification, 30);
});

// Scenario 2: Expired verification transitions display status to UNVERIFIED without assuming closure
test('Scenario 2: expired verification converts AVAILABLE to UNVERIFIED while noting facility may remain open', () => {
  const now = new Date('2026-12-13T20:00:00Z');
  const verifiedAt = new Date('2026-12-13T08:00:00Z'); // 12h ago (> 8h emergency_staffing policy)
  const policy: VerificationPolicyRule = getPolicy('emergency_staffing');

  const result = evaluateServiceFreshness({
    recordedStatus: 'AVAILABLE',
    serviceCategory: 'emergency_staffing',
    lastVerifiedAt: verifiedAt,
    currentShift: 'Morning',
    activeShiftNow: 'Night',
    policy,
    now,
  });

  assert.equal(result.effectiveStatus, 'UNVERIFIED');
  assert.equal(result.freshnessState, 'expired');
  assert.equal(result.isExpired, true);
  assert.match(result.freshnessReason, /UNVERIFIED/i);
  assert.match(result.freshnessReason, /facility may still be open/i);
});

// Scenario 3: Authorised worker marks service UNAVAILABLE and triggers discrepancy notice cleanly
test('Scenario 3: worker reporting UNAVAILABLE during Night shift triggers non-accusatory night-shift gap', () => {
  const now = new Date('2026-12-13T23:00:00Z');
  const policy: VerificationPolicyRule = getPolicy('maternity_delivery');

  const freshness = evaluateServiceFreshness({
    recordedStatus: 'UNAVAILABLE',
    serviceCategory: 'maternity_delivery',
    lastVerifiedAt: new Date(now.getTime() - 10 * 60_000),
    currentShift: 'Night',
    activeShiftNow: 'Night',
    policy,
    now,
  });
  assert.equal(freshness.effectiveStatus, 'UNAVAILABLE');
  assert.equal(freshness.isExpired, false);

  const mismatch = detectServiceMismatch({
    officiallyListed: true,
    reportedStatus: 'UNAVAILABLE',
    shift: 'Night',
    recentUnavailableCount: 1,
    pendingCitizenReportCount: 0,
  });
  assert.ok(mismatch);
  assert.equal(mismatch.detected, true);
  assert.equal(mismatch.discrepancyType, 'night_shift_gap');
  assert.equal(mismatch.severity, 'high');
});

// Scenario 4: Two distinct authorised users submit conflicting statuses -> DISPUTED
test('Scenario 4: conflicting confirmations from two distinct staff members mark service DISPUTED', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const conflict = detectVerificationConflict({
    incomingStatus: 'UNAVAILABLE',
    incomingActorUid: 'staff-uid-2',
    recentVerifications: [
      {
        id: 101,
        submittedByUid: 'staff-uid-1',
        reportedStatus: 'AVAILABLE',
        createdAt: new Date(now.getTime() - 20 * 60_000),
      },
    ],
    now,
  });

  assert.equal(conflict.hasConflict, true);
  assert.deepEqual(conflict.conflictingIds, [101]);
  assert.ok(conflict.disputedStatuses.includes('AVAILABLE'));
  assert.ok(conflict.disputedStatuses.includes('UNAVAILABLE'));

  const freshness = evaluateServiceFreshness({
    recordedStatus: 'DISPUTED',
    serviceCategory: 'maternity_delivery',
    lastVerifiedAt: now,
    currentShift: 'Morning',
    policy: getPolicy('maternity_delivery'),
    hasPendingDispute: true,
    now,
  });
  assert.equal(freshness.effectiveStatus, 'DISPUTED');
  assert.equal(freshness.freshnessState, 'disputed');
});

// Scenario 5: Citizen mismatch reports trigger coordinator review without directly altering verified status
test('Scenario 5: citizen mismatch report raises coordinator discrepancy signal without altering confirmed freshness', () => {
  const freshness = evaluateServiceFreshness({
    recordedStatus: 'AVAILABLE',
    serviceCategory: 'equipment_oxygen',
    lastVerifiedAt: new Date(Date.now() - 25 * 60_000),
    currentShift: 'Afternoon',
    activeShiftNow: 'Afternoon',
    policy: getPolicy('equipment_oxygen'),
  });
  assert.equal(freshness.effectiveStatus, 'AVAILABLE');

  const discrepancy = detectServiceMismatch({
    officiallyListed: true,
    reportedStatus: 'AVAILABLE',
    shift: 'Afternoon',
    recentUnavailableCount: 0,
    pendingCitizenReportCount: 2,
  });
  assert.ok(discrepancy);
  assert.equal(discrepancy.discrepancyType, 'citizen_vs_verified_conflict');
  assert.equal(discrepancy.severity, 'medium');
});

// Scenario 6: AccessFallbackEngine prioritizes confirmed AVAILABLE > LIMITED and excludes unverified/disputed
test('Scenario 6: AccessFallbackEngine ranks verified alternatives and never promotes UNVERIFIED as confirmed', () => {
  const unavailableOrigin = makeFacilityView(1, 'Origin Facility', {
    services: [makeServiceView({ facilityId: 1, effectiveStatus: 'UNAVAILABLE', recordedStatus: 'UNAVAILABLE' })],
  });
  const unverifiedNearby = makeFacilityView(2, 'Closest Unverified CHC', {
    latitude: 12.425,
    longitude: 75.739,
    services: [
      makeServiceView({
        facilityId: 2,
        effectiveStatus: 'UNVERIFIED',
        recordedStatus: 'AVAILABLE',
        freshnessState: 'expired',
        isExpired: true,
        minutesSinceVerification: 900,
      }),
    ],
  });
  const disputedNearby = makeFacilityView(3, 'Disputed Nursing Home', {
    latitude: 12.426,
    longitude: 75.74,
    services: [makeServiceView({ facilityId: 3, effectiveStatus: 'DISPUTED', recordedStatus: 'DISPUTED' })],
  });
  const limitedCloser = makeFacilityView(4, 'Limited Sub-District Hospital', {
    latitude: 12.45,
    longitude: 75.76,
    services: [
      makeServiceView({
        facilityId: 4,
        effectiveStatus: 'LIMITED',
        recordedStatus: 'LIMITED',
        restrictionNote: '1 obstetric bed remaining',
        minutesSinceVerification: 20,
      }),
    ],
  });
  const availableFarther = makeFacilityView(5, 'Verified District Hospital', {
    latitude: 12.52,
    longitude: 75.82,
    services: [
      makeServiceView({
        facilityId: 5,
        effectiveStatus: 'AVAILABLE',
        recordedStatus: 'AVAILABLE',
        minutesSinceVerification: 35,
      }),
    ],
  });

  const fallback = selectVerifiedAlternatives({
    facilities: [unavailableOrigin, unverifiedNearby, disputedNearby, limitedCloser, availableFarther],
    requiredServiceCode: 'maternity_delivery',
    excludeFacilityId: 1,
    userLat: 12.4244,
    userLng: 75.7382,
  });

  assert.equal(fallback.hasVerifiedAlternative, true);
  assert.equal(fallback.verifiedAlternatives.length, 2);
  assert.equal(fallback.verifiedAlternatives[0].facility.id, 5);
  assert.equal(fallback.verifiedAlternatives[0].verifiedTier, 'CONFIRMED_AVAILABLE');
  assert.equal(fallback.verifiedAlternatives[1].facility.id, 4);
  assert.equal(fallback.verifiedAlternatives[1].verifiedTier, 'CONFIRMED_LIMITED');
  assert.equal(fallback.unverifiedCallAheadFacilities.length, 1);
  assert.equal(fallback.unverifiedCallAheadFacilities[0].facilityId, 2);
});

// Scenario 7: Zero verified alternatives returns 108 / 112 emergency guidance immediately
test('Scenario 7: zero verified alternatives provides 108 & 112 helplines instead of recommending unverified sites', () => {
  const unverifiedOnly = makeFacilityView(10, 'Unverified Rural Clinic', {
    services: [
      makeServiceView({
        facilityId: 10,
        serviceCode: 'oxygen_availability',
        serviceName: 'Oxygen Availability',
        effectiveStatus: 'UNVERIFIED',
        recordedStatus: 'UNVERIFIED',
        lastVerifiedAt: null,
      }),
    ],
  });

  const fallback = selectVerifiedAlternatives({
    facilities: [unverifiedOnly],
    requiredServiceCode: 'oxygen_availability',
  });

  assert.equal(fallback.hasVerifiedAlternative, false);
  assert.equal(fallback.verifiedAlternatives.length, 0);
  assert.equal(fallback.unverifiedCallAheadFacilities.length, 1);
  const numbers = fallback.emergencyGuidance.helplines.map((h) => h.number);
  assert.ok(numbers.includes('108'));
  assert.ok(numbers.includes('112'));
  assert.match(fallback.emergencyGuidance.message, /108 \/ 112/);
});

// Scenario 8: Unauthorized citizen / unauthenticated / suspended worker rejected cleanly
test('Scenario 8: RBAC middleware rejects unauthenticated citizens and suspended staff accounts', async () => {
  // 8a: Unauthenticated request to requireAuth -> 401
  const unauthReq = { headers: {} } as AuthRequest;
  const unauthMock = createMockRes();
  let unauthNextCalled = false;
  await requireAuth(unauthReq, unauthMock.res, () => {
    unauthNextCalled = true;
  });
  assert.equal(unauthNextCalled, false);
  assert.equal(unauthMock.getStatus(), 401);

  const staffOnlyGuard = requireRole(['relief_worker', 'admin']);

  // 8b: Citizen role trying to submit verification -> 403
  const citizenProfile: ProfileRecord = {
    id: 21,
    uid: 'citizen-uid',
    email: 'citizen@example.org',
    fullName: 'Citizen User',
    role: 'citizen',
    assignedArea: 'Kodagu',
    preferredLanguage: 'en',
    isSuspended: false,
  };
  const citizenMock = createMockRes();
  let citizenNext = false;
  staffOnlyGuard({ profile: citizenProfile } as AuthRequest, citizenMock.res, () => {
    citizenNext = true;
  });
  assert.equal(citizenNext, false);
  assert.equal(citizenMock.getStatus(), 403);

  // 8c: Suspended relief worker -> 403
  const suspendedWorker: ProfileRecord = {
    ...citizenProfile,
    id: 22,
    uid: 'suspended-worker',
    role: 'relief_worker',
    isSuspended: true,
  };
  const suspendedMock = createMockRes();
  let suspendedNext = false;
  staffOnlyGuard({ profile: suspendedWorker } as AuthRequest, suspendedMock.res, () => {
    suspendedNext = true;
  });
  assert.equal(suspendedNext, false);
  assert.equal(suspendedMock.getStatus(), 403);

  // 8d: Active relief_worker -> permitted
  const activeWorker: ProfileRecord = {
    ...suspendedWorker,
    isSuspended: false,
  };
  const okMock = createMockRes();
  let okNext = false;
  staffOnlyGuard({ profile: activeWorker } as AuthRequest, okMock.res, () => {
    okNext = true;
  });
  assert.equal(okNext, true);
});

// Scenario 9: Voice integration & multilingual CareTruth lookup works when Gemini & Ollama are offline
test('Scenario 9: voice intake handles multilingual CareTruth queries via deterministic fallback without delaying emergency warnings', async () => {
  const prevGemini = process.env['GEMINI_API_KEY'];
  const prevLocal = process.env['LOCAL_LLM_ENABLED'];
  delete process.env['GEMINI_API_KEY'];
  process.env['LOCAL_LLM_ENABLED'] = 'false';

  try {
    const hiIntent = detectCareTruthServiceIntent('क्या पास के अस्पताल में ऑक्सीजन उपलब्ध है?');
    assert.equal(hiIntent.shouldCheckCareTruth, true);
    assert.equal(hiIntent.serviceCode, 'oxygen_availability');

    const knIntent = detectCareTruthServiceIntent('ಹೆರಿಗೆ ಸೇವೆ ಲಭ್ಯ ಇದೆಯೇ?');
    assert.equal(knIntent.shouldCheckCareTruth, true);
    assert.equal(knIntent.serviceCode, 'maternity_delivery');

    const matFac = makeFacilityView(31, 'Demo Kodagu Hospital', {
      distanceKm: 2.1,
      services: [
        makeServiceView({
          facilityId: 31,
          serviceCode: 'maternity_delivery',
          serviceName: 'Maternity & Delivery',
          effectiveStatus: 'AVAILABLE',
          minutesSinceVerification: 18,
        }),
      ],
    });
    const oxyFac = makeFacilityView(32, 'Demo Stale Oxy Center', {
      services: [
        makeServiceView({
          facilityId: 32,
          serviceCode: 'oxygen_availability',
          serviceName: 'Oxygen Availability',
          effectiveStatus: 'UNVERIFIED',
          freshnessState: 'expired',
          isExpired: true,
          lastVerifiedAt: '2026-12-12T04:00:00Z',
          minutesSinceVerification: 1200,
        }),
      ],
    });

    const maternityTurn = await runConversationalIntakeTurn({
      language: 'en',
      messages: [
        { role: 'user', text: 'Is maternity service available at the nearest hospital? Severe bleeding right now.' },
      ],
      lookupCareTruthAvailability: async ({ serviceCode }) => ({
        serviceCode,
        serviceName: 'Maternity & Delivery',
        facilities: [matFac],
        fallback: selectVerifiedAlternatives({
          facilities: [matFac],
          requiredServiceCode: serviceCode,
        }),
      }),
    });

    assert.equal(maternityTurn.immediateEmergencyWarning, true);
    assert.ok(maternityTurn.emergencyMessage);
    assert.equal(maternityTurn.providerUsed, 'deterministic_fallback');
    assert.equal(maternityTurn.careTruthServiceCode, 'maternity_delivery');
    assert.match(maternityTurn.reply, /Demo Kodagu Hospital/);
    assert.match(maternityTurn.reply, /108|112|emergency/i);

    const oxygenTurn = await runConversationalIntakeTurn({
      language: 'en',
      messages: [{ role: 'user', text: 'Is oxygen available?' }],
      lookupCareTruthAvailability: async ({ serviceCode }) => ({
        serviceCode,
        serviceName: 'Oxygen Availability',
        facilities: [oxyFac],
        fallback: selectVerifiedAlternatives({
          facilities: [oxyFac],
          requiredServiceCode: serviceCode,
        }),
      }),
    });

    assert.equal(oxygenTurn.providerUsed, 'deterministic_fallback');
    assert.equal(oxygenTurn.careTruthServiceCode, 'oxygen_availability');
    assert.match(oxygenTurn.reply, /outdated|unverified/i);
    assert.match(oxygenTurn.reply, /108 \/ 112|contact the facility/i);
  } finally {
    if (prevGemini !== undefined) process.env['GEMINI_API_KEY'] = prevGemini;
    if (prevLocal !== undefined) process.env['LOCAL_LLM_ENABLED'] = prevLocal;
  }
});

// Scenario 10: Never-verified and stale records clearly self-label as UNVERIFIED rather than live
test('Scenario 10: never-verified directory record is explicitly labelled UNVERIFIED even offline', () => {
  const result = evaluateServiceFreshness({
    recordedStatus: 'AVAILABLE', // directory claim without staff verification timestamp
    serviceCategory: 'pharmacy_stock',
    lastVerifiedAt: null,
    currentShift: '24x7',
    policy: getPolicy('pharmacy_stock'),
  });

  assert.equal(result.effectiveStatus, 'UNVERIFIED');
  assert.equal(result.freshnessState, 'never_verified');
  assert.equal(result.isExpired, true);
  assert.equal(result.minutesSinceVerification, null);
  assert.match(result.freshnessReason, /Directory listing alone does not confirm/i);
});
