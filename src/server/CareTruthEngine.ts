import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  citizenServiceReports,
  facilityServices,
  facilityStaffAssignments,
  facilityStatusAuditLogs,
  healthFacilities,
  profiles,
  serviceDiscrepancies,
  serviceDisputeResolutions,
  serviceVerifications,
  verificationPolicies,
} from '../db/schema.ts';
import {
  CARETRUTH_SERVICE_CATALOG,
  DEFAULT_VERIFICATION_POLICIES,
  getActiveShiftWindow,
  getServiceDefinition,
  type CareTruthShift,
  type CareTruthStatus,
  type VerificationPolicyRule,
} from '../lib/careTruthConstants.ts';
import { maskContactInfo } from '../lib/sourceVerification.ts';
import { haversineKm } from './facilitySearchService.ts';
import type {
  AppMode,
  CareTruthAvailabilityStatus,
  CareTruthCitizenReportRecord,
  CareTruthDiscrepancyRecord,
  CareTruthDisputeRecord,
  CareTruthFacilityView,
  CareTruthPolicyRecord,
  CareTruthReadinessAnalytics,
  CareTruthServiceView,
  CareTruthVerificationHistoryItem,
} from '../types.ts';

export interface FreshnessEvaluationInput {
  recordedStatus: string;
  serviceCategory: string;
  lastVerifiedAt: Date | null;
  currentShift: string;
  policy: VerificationPolicyRule;
  now?: Date;
  activeShiftNow?: CareTruthShift;
  hasPendingDispute?: boolean;
}

export interface FreshnessEvaluationResult {
  effectiveStatus: CareTruthAvailabilityStatus;
  freshnessState: 'current' | 'expiring_soon' | 'expired' | 'never_verified' | 'disputed';
  isExpired: boolean;
  minutesSinceVerification: number | null;
  freshnessReason: string;
}

/**
 * Pure verification freshness engine: determines whether a facility service confirmation
 * is still valid according to category policy and shift-change boundaries.
 * Never infers facility closure solely from expired verification.
 */
export function evaluateServiceFreshness(
  input: FreshnessEvaluationInput,
): FreshnessEvaluationResult {
  const now = input.now ?? new Date();
  const activeShiftNow = input.activeShiftNow ?? getActiveShiftWindow(now);
  const recorded = (input.recordedStatus || 'UNVERIFIED').toUpperCase() as CareTruthAvailabilityStatus;

  if (recorded === 'DISPUTED' || input.hasPendingDispute) {
    return {
      effectiveStatus: 'DISPUTED',
      freshnessState: 'disputed',
      isExpired: false,
      minutesSinceVerification: input.lastVerifiedAt
        ? Math.max(0, Math.round((now.getTime() - input.lastVerifiedAt.getTime()) / 60_000))
        : null,
      freshnessReason:
        'Conflicting staff reports submitted; pending authorised coordinator resolution.',
    };
  }

  if (!input.lastVerifiedAt || recorded === 'UNVERIFIED') {
    return {
      effectiveStatus: 'UNVERIFIED',
      freshnessState: 'never_verified',
      isExpired: true,
      minutesSinceVerification: null,
      freshnessReason:
        'No verified staff confirmation recorded. Directory listing alone does not confirm live availability.',
    };
  }

  const minutesSince = Math.max(
    0,
    Math.round((now.getTime() - input.lastVerifiedAt.getTime()) / 60_000),
  );

  const shiftExpired =
    Boolean(input.policy.expireOnShiftChange) &&
    Boolean(input.currentShift) &&
    input.currentShift !== '24x7' &&
    input.currentShift !== activeShiftNow &&
    minutesSince >= Math.min(240, Math.round(input.policy.maxValidMinutes * 0.5));

  if (minutesSince > input.policy.maxValidMinutes || shiftExpired) {
    const expiredWhy = shiftExpired
      ? `Confirmed for prior ${input.currentShift} shift (${minutesSince}m ago) before ${activeShiftNow} shift handover.`
      : `Last confirmation (${minutesSince}m ago) exceeded ${input.policy.maxValidMinutes}m policy window.`;
    return {
      effectiveStatus: 'UNVERIFIED',
      freshnessState: 'expired',
      isExpired: true,
      minutesSinceVerification: minutesSince,
      freshnessReason: `${expiredWhy} Status marked UNVERIFIED (facility may still be open—call desk directly).`,
    };
  }

  const warningThreshold = Math.max(
    30,
    input.policy.maxValidMinutes - input.policy.graceWarningMinutes,
  );
  if (minutesSince >= warningThreshold) {
    return {
      effectiveStatus: recorded,
      freshnessState: 'expiring_soon',
      isExpired: false,
      minutesSinceVerification: minutesSince,
      freshnessReason: `Confirmed ${minutesSince}m ago; scheduled re-verification due within ${Math.max(1, input.policy.maxValidMinutes - minutesSince)}m.`,
    };
  }

  return {
    effectiveStatus: recorded,
    freshnessState: 'current',
    isExpired: false,
    minutesSinceVerification: minutesSince,
    freshnessReason: `Verified ${minutesSince}m ago during ${input.currentShift || activeShiftNow} shift.`,
  };
}

export interface ConflictCheckInput {
  incomingStatus: 'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE';
  incomingActorUid: string;
  recentVerifications: Array<{
    id: number;
    submittedByUid: string;
    reportedStatus: string;
    createdAt: Date;
  }>;
  conflictWindowMinutes?: number;
  now?: Date;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  conflictingIds: number[];
  disputedStatuses: string[];
  reason: string;
}

/**
 * Pure conflict detection engine: flags DISPUTED whenever two distinct authorised staff
 * submit conflicting availability statuses within the active verification window.
 */
export function detectVerificationConflict(input: ConflictCheckInput): ConflictCheckResult {
  const now = input.now ?? new Date();
  const windowMs = (input.conflictWindowMinutes ?? 180) * 60_000;

  const conflicting = input.recentVerifications.filter((v) => {
    const ageMs = now.getTime() - v.createdAt.getTime();
    return (
      ageMs >= 0 &&
      ageMs <= windowMs &&
      v.submittedByUid !== input.incomingActorUid &&
      v.reportedStatus.toUpperCase() !== input.incomingStatus
    );
  });

  if (conflicting.length === 0) {
    return {
      hasConflict: false,
      conflictingIds: [],
      disputedStatuses: [],
      reason: '',
    };
  }

  const statuses = Array.from(
    new Set([...conflicting.map((c) => c.reportedStatus.toUpperCase()), input.incomingStatus]),
  );
  return {
    hasConflict: true,
    conflictingIds: conflicting.map((c) => c.id),
    disputedStatuses: statuses,
    reason: `Conflicting staff reports submitted within ${input.conflictWindowMinutes ?? 180} minutes (${statuses.join(' vs ')}).`,
  };
}

export function detectServiceMismatch(params: {
  officiallyListed: boolean;
  reportedStatus: string;
  shift: string;
  recentUnavailableCount: number;
  pendingCitizenReportCount: number;
}): {
  detected: boolean;
  discrepancyType:
    | 'listed_vs_staff_unavailable'
    | 'night_shift_gap'
    | 'citizen_vs_verified_conflict';
  severity: 'high' | 'medium' | 'low';
  summary: string;
} | null {
  if (
    params.officiallyListed &&
    params.reportedStatus === 'UNAVAILABLE' &&
    params.shift === 'Night'
  ) {
    return {
      detected: true,
      discrepancyType: 'night_shift_gap',
      severity: 'high',
      summary: `Service is officially listed, yet authorised staff reported UNAVAILABLE during Night shift (occurrences: ${params.recentUnavailableCount}).`,
    };
  }

  if (
    params.officiallyListed &&
    (params.reportedStatus === 'UNAVAILABLE' || params.reportedStatus === 'LIMITED') &&
    params.recentUnavailableCount >= 2
  ) {
    return {
      detected: true,
      discrepancyType: 'listed_vs_staff_unavailable',
      severity: 'high',
      summary: `Officially listed service repeatedly reported ${params.reportedStatus} (${params.recentUnavailableCount} recent confirmations).`,
    };
  }

  if (params.reportedStatus === 'AVAILABLE' && params.pendingCitizenReportCount >= 2) {
    return {
      detected: true,
      discrepancyType: 'citizen_vs_verified_conflict',
      severity: 'medium',
      summary: `${params.pendingCitizenReportCount} citizen reports conflict with current AVAILABLE listing; coordinator verification requested.`,
    };
  }

  return null;
}

async function getPolicyMap(): Promise<Map<string, VerificationPolicyRule>> {
  const map = new Map<string, VerificationPolicyRule>();
  for (const def of DEFAULT_VERIFICATION_POLICIES) {
    map.set(def.serviceCategory, def);
  }
  const rows = await db.select().from(verificationPolicies);
  for (const r of rows) {
    map.set(r.serviceCategory as VerificationPolicyRule['serviceCategory'], {
      serviceCategory: r.serviceCategory as VerificationPolicyRule['serviceCategory'],
      displayName: r.displayName,
      maxValidMinutes: r.maxValidMinutes,
      expireOnShiftChange: r.expireOnShiftChange,
      graceWarningMinutes: r.graceWarningMinutes,
      requiresEvidenceForUnavailable: r.requiresEvidenceForUnavailable,
    });
  }
  return map;
}

function resolvePolicy(
  policyMap: Map<string, VerificationPolicyRule>,
  category: string,
): VerificationPolicyRule {
  return (
    policyMap.get(category) ??
    policyMap.get('general_service') ??
    DEFAULT_VERIFICATION_POLICIES[DEFAULT_VERIFICATION_POLICIES.length - 1]
  );
}

/**
 * Citizen-safe projection: strips all staff personal UIDs/emails/phones, keeps only role + desk contacts.
 */
function buildServiceView(
  row: typeof facilityServices.$inferSelect,
  policyMap: Map<string, VerificationPolicyRule>,
  pendingDisputeServiceIds: Set<number>,
  now: Date,
): CareTruthServiceView {
  const policy = resolvePolicy(policyMap, row.serviceCategory);
  const freshness = evaluateServiceFreshness({
    recordedStatus: row.currentStatus,
    serviceCategory: row.serviceCategory,
    lastVerifiedAt: row.lastVerifiedAt,
    currentShift: row.currentShift,
    policy,
    now,
    hasPendingDispute: pendingDisputeServiceIds.has(row.id),
  });

  return {
    id: row.id,
    facilityId: row.facilityId,
    serviceCode: row.serviceCode,
    serviceName: row.serviceName,
    serviceCategory: row.serviceCategory,
    officiallyListed: row.officiallyListed,
    recordedStatus: row.currentStatus as CareTruthAvailabilityStatus,
    effectiveStatus: freshness.effectiveStatus,
    freshnessState: freshness.freshnessState,
    freshnessReason: freshness.freshnessReason,
    isExpired: freshness.isExpired,
    minutesSinceVerification: freshness.minutesSinceVerification,
    currentShift: row.currentShift,
    capacityNote: row.capacityNote,
    restrictionNote: row.restrictionNote,
    unavailableReason: row.unavailableReason,
    evidenceRef: row.evidenceRef,
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    verifiedByRole: row.verifiedByRole || (row.lastVerifiedAt ? 'authorised_staff' : ''),
    nextExpectedVerificationAt: row.nextExpectedVerificationAt
      ? row.nextExpectedVerificationAt.toISOString()
      : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listCareTruthFacilities(params: {
  mode: AppMode;
  district?: string;
  taluk?: string;
  serviceCode?: string;
  statusFilter?: string;
  search?: string;
  updatedWithinHours?: number;
  userLat?: number | null;
  userLng?: number | null;
  includeInactive?: boolean;
}): Promise<CareTruthFacilityView[]> {
  const isDemo = params.mode === 'demo';
  const now = new Date();
  const [policyMap, facRows, svcRows, openDisputes] = await Promise.all([
    getPolicyMap(),
    db
      .select()
      .from(healthFacilities)
      .where(
        params.includeInactive
          ? eq(healthFacilities.isDemo, isDemo)
          : and(eq(healthFacilities.isDemo, isDemo), eq(healthFacilities.active, true)),
      )
      .orderBy(healthFacilities.district, healthFacilities.name),
    db.select().from(facilityServices).where(eq(facilityServices.isDemo, isDemo)),
    db
      .select({ facilityServiceId: serviceDisputeResolutions.facilityServiceId })
      .from(serviceDisputeResolutions)
      .where(and(eq(serviceDisputeResolutions.isDemo, isDemo), eq(serviceDisputeResolutions.status, 'pending'))),
  ]);

  const pendingDisputeIds = new Set(openDisputes.map((d) => d.facilityServiceId));
  const servicesByFac = new Map<number, CareTruthServiceView[]>();
  for (const s of svcRows) {
    const view = buildServiceView(s, policyMap, pendingDisputeIds, now);
    const list = servicesByFac.get(s.facilityId) ?? [];
    list.push(view);
    servicesByFac.set(s.facilityId, list);
  }

  const hasCoords =
    typeof params.userLat === 'number' &&
    Number.isFinite(params.userLat) &&
    typeof params.userLng === 'number' &&
    Number.isFinite(params.userLng);

  let results: CareTruthFacilityView[] = facRows.map((f) => {
    const svcs = servicesByFac.get(f.id) ?? [];
    const distanceKm =
      hasCoords && typeof f.latitude === 'number' && typeof f.longitude === 'number'
        ? haversineKm(params.userLat!, params.userLng!, f.latitude, f.longitude)
        : null;

    let latestMs = 0;
    for (const s of svcs) {
      if (s.lastVerifiedAt) {
        const ms = new Date(s.lastVerifiedAt).getTime();
        if (ms > latestMs) latestMs = ms;
      }
    }

    return {
      id: f.id,
      facilityCode: f.facilityCode,
      isDemo: f.isDemo,
      name: f.name,
      facilityType: f.facilityType,
      address: f.address,
      taluk: f.taluk,
      district: f.district,
      state: f.state,
      latitude: f.latitude,
      longitude: f.longitude,
      distanceKm,
      contactPhone: f.contactPhone,
      emergencyPhone: f.emergencyPhone,
      officialDirectorySource: f.officialDirectorySource,
      officiallyListedServices: f.officiallyListedServices,
      operatingHours: f.operatingHours,
      active: f.active,
      services: svcs,
      readinessSummary: {
        availableCount: svcs.filter((s) => s.effectiveStatus === 'AVAILABLE').length,
        limitedCount: svcs.filter((s) => s.effectiveStatus === 'LIMITED').length,
        unavailableCount: svcs.filter((s) => s.effectiveStatus === 'UNAVAILABLE').length,
        unverifiedCount: svcs.filter((s) => s.effectiveStatus === 'UNVERIFIED').length,
        disputedCount: svcs.filter((s) => s.effectiveStatus === 'DISPUTED').length,
        latestVerifiedAt: latestMs > 0 ? new Date(latestMs).toISOString() : null,
      },
    };
  });

  if (params.district && params.district !== 'ALL') {
    const distNeedle = params.district.toLowerCase();
    results = results.filter((f) => f.district.toLowerCase() === distNeedle);
  }
  if (params.taluk && params.taluk !== 'ALL') {
    const talukNeedle = params.taluk.toLowerCase();
    results = results.filter((f) => f.taluk.toLowerCase().includes(talukNeedle));
  }
  if (params.search && params.search.trim()) {
    const q = params.search.trim().toLowerCase();
    results = results.filter((f) =>
      [f.name, f.address, f.taluk, f.district, f.facilityType, f.facilityCode]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }
  if (params.serviceCode && params.serviceCode !== 'ALL') {
    results = results.filter((f) => f.services.some((s) => s.serviceCode === params.serviceCode));
  }
  if (params.statusFilter && params.statusFilter !== 'ALL') {
    const st = params.statusFilter.toUpperCase();
    results = results.filter((f) =>
      params.serviceCode && params.serviceCode !== 'ALL'
        ? f.services.some(
            (s) => s.serviceCode === params.serviceCode && s.effectiveStatus === st,
          )
        : f.services.some((s) => s.effectiveStatus === st),
    );
  }
  if (params.updatedWithinHours && Number.isFinite(params.updatedWithinHours)) {
    const cutoff = now.getTime() - params.updatedWithinHours * 3600 * 1000;
    results = results.filter(
      (f) => f.readinessSummary.latestVerifiedAt && new Date(f.readinessSummary.latestVerifiedAt).getTime() >= cutoff,
    );
  }

  if (hasCoords) {
    results.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
  }

  return results;
}

export async function getCareTruthFacilityDetail(facilityId: number): Promise<{
  facility: CareTruthFacilityView;
  history: CareTruthVerificationHistoryItem[];
  openDiscrepancies: CareTruthDiscrepancyRecord[];
} | null> {
  const rows = await db
    .select()
    .from(healthFacilities)
    .where(eq(healthFacilities.id, facilityId))
    .limit(1);
  if (rows.length === 0) return null;

  const fac = rows[0];
  const all = await listCareTruthFacilities({
    mode: fac.isDemo ? 'demo' : 'live',
    includeInactive: true,
  });
  const facilityView = all.find((f) => f.id === facilityId);
  if (!facilityView) return null;

  const svcNameMap = new Map(facilityView.services.map((s) => [s.id, { code: s.serviceCode, name: s.serviceName }]));

  const [verifRows, discRows] = await Promise.all([
    db
      .select()
      .from(serviceVerifications)
      .where(eq(serviceVerifications.facilityId, facilityId))
      .orderBy(desc(serviceVerifications.createdAt))
      .limit(40),
    db
      .select()
      .from(serviceDiscrepancies)
      .where(eq(serviceDiscrepancies.facilityId, facilityId))
      .orderBy(desc(serviceDiscrepancies.detectedAt))
      .limit(20),
  ]);

  return {
    facility: facilityView,
    history: verifRows.map((v) => ({
      id: v.id,
      facilityId: v.facilityId,
      facilityName: fac.name,
      facilityServiceId: v.facilityServiceId,
      serviceCode: svcNameMap.get(v.facilityServiceId)?.code,
      serviceName: svcNameMap.get(v.facilityServiceId)?.name,
      shift: v.shift,
      previousStatus: v.previousStatus,
      reportedStatus: v.reportedStatus,
      capacityNote: v.capacityNote,
      restrictionNote: v.restrictionNote,
      unavailableReason: v.unavailableReason,
      evidenceRef: v.evidenceRef,
      // Citizen-safe role label only (never expose personal staff identity publicly)
      submittedByRole: v.submittedByRole,
      triggeredDispute: v.triggeredDispute,
      createdAt: v.createdAt.toISOString(),
    })),
    openDiscrepancies: discRows.map((d) => ({
      id: d.id,
      facilityId: d.facilityId,
      facilityName: fac.name,
      facilityServiceId: d.facilityServiceId,
      serviceName: svcNameMap.get(d.facilityServiceId)?.name,
      isDemo: d.isDemo,
      discrepancyType: d.discrepancyType,
      severity: d.severity,
      summary: d.summary,
      occurrenceCount: d.occurrenceCount,
      status: d.status,
      detectedAt: d.detectedAt.toISOString(),
    })),
  };
}

/**
 * Staff Verification Portal submission (strictly authorised relief_worker / admin only).
 * Evaluates conflict detection, mismatch alerts, immutable audit trail, and freshness window.
 */
export async function submitStaffVerification(params: {
  facilityId: number;
  serviceCode: string;
  reportedStatus: 'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE';
  shift: CareTruthShift;
  capacityNote?: string;
  restrictionNote?: string;
  unavailableReason?: string;
  evidenceRef?: string;
  actorUid: string;
  actorName: string;
  actorRole: 'relief_worker' | 'admin';
}): Promise<{
  service: CareTruthServiceView;
  verificationId: number;
  triggeredDispute: boolean;
  disputeMessage: string | null;
  discrepancyAlert: string | null;
}> {
  const now = new Date();
  const facRows = await db
    .select()
    .from(healthFacilities)
    .where(eq(healthFacilities.id, params.facilityId))
    .limit(1);
  if (facRows.length === 0) {
    throw new Error('Selected healthcare facility was not found.');
  }
  const fac = facRows[0];

  // For live facilities, verify relief_worker is assigned to this facility or area (admins override anywhere)
  if (!fac.isDemo && params.actorRole === 'relief_worker') {
    const assignments = await db
      .select()
      .from(facilityStaffAssignments)
      .where(
        and(
          eq(facilityStaffAssignments.facilityId, fac.id),
          eq(facilityStaffAssignments.staffUid, params.actorUid),
          eq(facilityStaffAssignments.active, true),
        ),
      )
      .limit(1);

    const profileRows = await db
      .select()
      .from(profiles)
      .where(eq(profiles.uid, params.actorUid))
      .limit(1);
    const areaMatch =
      profileRows[0] &&
      (profileRows[0].assignedArea === 'All Areas' ||
        profileRows[0].assignedArea.toLowerCase() === fac.district.toLowerCase());

    if (assignments.length === 0 && !areaMatch) {
      throw new Error(
        `You are not currently assigned to "${fac.name}" or ${fac.district}. Ask an Administrator to assign your staff profile.`,
      );
    }
  }

  let svcRows = await db
    .select()
    .from(facilityServices)
    .where(
      and(
        eq(facilityServices.facilityId, fac.id),
        eq(facilityServices.serviceCode, params.serviceCode),
      ),
    )
    .limit(1);

  if (svcRows.length === 0) {
    const def = getServiceDefinition(params.serviceCode);
    const [createdSvc] = await db
      .insert(facilityServices)
      .values({
        facilityId: fac.id,
        serviceCode: def.serviceCode,
        serviceName: def.serviceName,
        serviceCategory: def.serviceCategory,
        officiallyListed: fac.officiallyListedServices.includes(def.serviceCode),
        currentStatus: 'UNVERIFIED',
        isDemo: fac.isDemo,
      })
      .returning();
    svcRows = [createdSvc];
  }

  const svc = svcRows[0];
  const policyMap = await getPolicyMap();
  const policy = resolvePolicy(policyMap, svc.serviceCategory);

  if (
    params.reportedStatus === 'UNAVAILABLE' &&
    policy.requiresEvidenceForUnavailable &&
    !params.unavailableReason?.trim() &&
    !params.evidenceRef?.trim()
  ) {
    throw new Error(
      `Policy for ${policy.displayName} requires a brief reason or evidence reference when marking UNAVAILABLE.`,
    );
  }

  // Block normal submission directly into an already open dispute until Admin resolves it
  const openDisputes = await db
    .select()
    .from(serviceDisputeResolutions)
    .where(
      and(
        eq(serviceDisputeResolutions.facilityServiceId, svc.id),
        eq(serviceDisputeResolutions.status, 'pending'),
      ),
    )
    .limit(1);

  if (openDisputes.length > 0 && params.actorRole !== 'admin') {
    throw new Error(
      'This service has an active DISPUTED status requiring Administrator resolution before new updates.',
    );
  }

  const recentSameService = await db
    .select()
    .from(serviceVerifications)
    .where(
      and(
        eq(serviceVerifications.facilityServiceId, svc.id),
        gte(serviceVerifications.createdAt, new Date(now.getTime() - 180 * 60_000)),
      ),
    )
    .orderBy(desc(serviceVerifications.createdAt));

  const conflict = detectVerificationConflict({
    incomingStatus: params.reportedStatus,
    incomingActorUid: params.actorUid,
    recentVerifications: recentSameService.map((v) => ({
      id: v.id,
      submittedByUid: v.submittedByUid,
      reportedStatus: v.reportedStatus,
      createdAt: v.createdAt,
    })),
    now,
  });

  const nextExpected = new Date(now.getTime() + policy.maxValidMinutes * 60_000);
  const newRecordedStatus: CareTruthStatus = conflict.hasConflict
    ? 'DISPUTED'
    : params.reportedStatus;

  const disputeGroupId = conflict.hasConflict ? `DSP-${Date.now().toString(36).toUpperCase()}` : '';

  const [verifRow] = await db
    .insert(serviceVerifications)
    .values({
      facilityId: fac.id,
      facilityServiceId: svc.id,
      isDemo: fac.isDemo,
      submittedByUid: params.actorUid,
      submittedByName: params.actorName,
      submittedByRole: params.actorRole,
      shift: params.shift,
      previousStatus: svc.currentStatus,
      reportedStatus: params.reportedStatus,
      capacityNote: (params.capacityNote ?? '').trim(),
      restrictionNote: (params.restrictionNote ?? '').trim(),
      unavailableReason: (params.unavailableReason ?? '').trim(),
      evidenceRef: (params.evidenceRef ?? '').trim(),
      nextExpectedVerificationAt: nextExpected,
      triggeredDispute: conflict.hasConflict,
      disputeGroupId,
    })
    .returning();

  const [updatedSvc] = await db
    .update(facilityServices)
    .set({
      currentStatus: newRecordedStatus,
      currentShift: params.shift,
      capacityNote: (params.capacityNote ?? '').trim(),
      restrictionNote: (params.restrictionNote ?? '').trim(),
      unavailableReason: (params.unavailableReason ?? '').trim(),
      evidenceRef: (params.evidenceRef ?? '').trim(),
      lastVerifiedAt: now,
      verifiedByUid: params.actorUid,
      verifiedByRole: params.actorRole,
      nextExpectedVerificationAt: nextExpected,
      updatedAt: now,
    })
    .where(eq(facilityServices.id, svc.id))
    .returning();

  await db.insert(facilityStatusAuditLogs).values({
    facilityId: fac.id,
    facilityServiceId: svc.id,
    isDemo: fac.isDemo,
    actorUid: params.actorUid,
    actorRole: params.actorRole,
    action: conflict.hasConflict ? 'CONFLICT_DISPUTE_TRIGGERED' : 'SERVICE_VERIFIED',
    previousStatus: svc.currentStatus,
    newStatus: newRecordedStatus,
    reason:
      conflict.hasConflict
        ? conflict.reason
        : (params.unavailableReason || params.restrictionNote || params.capacityNote || `Verified for ${params.shift} shift`).trim(),
    metadata: {
      shift: params.shift,
      verificationId: verifRow.id,
      reportedStatus: params.reportedStatus,
    },
  });

  let disputeMessage: string | null = null;
  if (conflict.hasConflict) {
    await db.insert(serviceDisputeResolutions).values({
      facilityId: fac.id,
      facilityServiceId: svc.id,
      isDemo: fac.isDemo,
      conflictingVerificationIds: [...conflict.conflictingIds, verifRow.id],
      disputedStatuses: conflict.disputedStatuses,
      resolvedStatus: 'UNVERIFIED',
      status: 'pending',
    });

    await db.insert(serviceDiscrepancies).values({
      facilityId: fac.id,
      facilityServiceId: svc.id,
      isDemo: fac.isDemo,
      discrepancyType: 'conflicting_staff_reports',
      severity: 'high',
      summary: `${svc.serviceName}: ${conflict.reason}`,
      occurrenceCount: 1,
      status: 'open',
    });

    disputeMessage = `${svc.serviceName} marked DISPUTED (${conflict.disputedStatuses.join(' vs ')}) and escalated to coordinator/admin for resolution.`;
  }

  // Mismatch detection (e.g., officially listed maternity/service repeatedly unavailable on night shift)
  const sevenDayUnavailable = await db
    .select({ id: serviceVerifications.id })
    .from(serviceVerifications)
    .where(
      and(
        eq(serviceVerifications.facilityServiceId, svc.id),
        inArray(serviceVerifications.reportedStatus, ['UNAVAILABLE', 'LIMITED']),
        gte(serviceVerifications.createdAt, new Date(now.getTime() - 7 * 24 * 3600_000)),
      ),
    );

  const pendingReports = await db
    .select({ id: citizenServiceReports.id })
    .from(citizenServiceReports)
    .where(
      and(
        eq(citizenServiceReports.facilityId, fac.id),
        eq(citizenServiceReports.serviceCode, svc.serviceCode),
        eq(citizenServiceReports.status, 'pending_review'),
      ),
    );

  const mismatch = detectServiceMismatch({
    officiallyListed: svc.officiallyListed,
    reportedStatus: params.reportedStatus,
    shift: params.shift,
    recentUnavailableCount: sevenDayUnavailable.length,
    pendingCitizenReportCount: pendingReports.length,
  });

  let discrepancyAlert: string | null = null;
  if (mismatch) {
    await db.insert(serviceDiscrepancies).values({
      facilityId: fac.id,
      facilityServiceId: svc.id,
      isDemo: fac.isDemo,
      discrepancyType: mismatch.discrepancyType,
      severity: mismatch.severity,
      summary: mismatch.summary,
      occurrenceCount: Math.max(1, sevenDayUnavailable.length),
      status: 'open',
    });
    await db.insert(facilityStatusAuditLogs).values({
      facilityId: fac.id,
      facilityServiceId: svc.id,
      isDemo: fac.isDemo,
      actorUid: 'caretruth-engine',
      actorRole: 'system',
      action: 'DISCREPANCY_FLAGGED',
      previousStatus: svc.currentStatus,
      newStatus: newRecordedStatus,
      reason: mismatch.summary,
    });
    discrepancyAlert = mismatch.summary;
  }

  const pendingSet = new Set<number>(conflict.hasConflict ? [svc.id] : []);
  return {
    service: buildServiceView(updatedSvc, policyMap, pendingSet, now),
    verificationId: verifRow.id,
    triggeredDispute: conflict.hasConflict,
    disputeMessage,
    discrepancyAlert,
  };
}

/**
 * Citizen mismatch report submission with anti-spam/duplicate protection.
 * NEVER alters verified facility availability directly.
 */
export async function submitCitizenServiceReport(params: {
  facilityId: number;
  serviceCode: string;
  reportCategory: string;
  incidentTimeApprox?: string;
  description?: string;
  evidenceUrlOrNote?: string;
  reporterContact?: string;
  contactConsent: boolean;
  clientKey: string;
}): Promise<{
  report: CareTruthCitizenReportRecord;
  discrepancyFlagged: boolean;
}> {
  const now = new Date();
  const facRows = await db
    .select()
    .from(healthFacilities)
    .where(eq(healthFacilities.id, params.facilityId))
    .limit(1);
  if (facRows.length === 0) {
    throw new Error('Facility not found.');
  }
  const fac = facRows[0];

  const svcRows = await db
    .select()
    .from(facilityServices)
    .where(
      and(
        eq(facilityServices.facilityId, fac.id),
        eq(facilityServices.serviceCode, params.serviceCode),
      ),
    )
    .limit(1);
  const svc = svcRows[0] ?? null;

  const bucket = Math.floor(now.getTime() / (15 * 60_000));
  const fpRaw = `${params.clientKey}:${fac.id}:${params.serviceCode}:${bucket}`;
  const fpHash = createHash('sha256').update(fpRaw).digest('hex');

  const recentDuplicate = await db
    .select({ id: citizenServiceReports.id })
    .from(citizenServiceReports)
    .where(
      and(
        eq(citizenServiceReports.facilityId, fac.id),
        eq(citizenServiceReports.fingerprintHash, fpHash),
        gte(citizenServiceReports.createdAt, new Date(now.getTime() - 15 * 60_000)),
      ),
    )
    .limit(1);

  if (recentDuplicate.length > 0) {
    throw new Error(
      'A similar service report for this facility was already submitted recently. Coordinators are reviewing it.',
    );
  }

  // Hourly per-client rate guard across facilities
  const clientPrefixHash = createHash('sha256').update(params.clientKey).digest('hex').slice(0, 16);
  const recentClientReports = await db
    .select({ id: citizenServiceReports.id, reportCode: citizenServiceReports.reportCode })
    .from(citizenServiceReports)
    .where(gte(citizenServiceReports.createdAt, new Date(now.getTime() - 60 * 60_000)));
  const sameClientCount = recentClientReports.filter((r) =>
    r.reportCode.endsWith(`-${clientPrefixHash.slice(0, 4).toUpperCase()}`),
  ).length;
  if (sameClientCount >= 6) {
    throw new Error('Too many facility mismatch reports submitted in the last hour. Please retry later.');
  }

  const reportCode = `CTR-${Date.now().toString(36).toUpperCase()}-${clientPrefixHash.slice(0, 4).toUpperCase()}`;
  const maskedContact =
    params.contactConsent && params.reporterContact?.trim()
      ? maskContactInfo(params.reporterContact.trim())
      : 'Anonymous / Consent not granted';

  const [created] = await db
    .insert(citizenServiceReports)
    .values({
      reportCode,
      isDemo: fac.isDemo,
      facilityId: fac.id,
      facilityServiceId: svc?.id ?? null,
      serviceCode: params.serviceCode,
      reportCategory: params.reportCategory,
      incidentTimeApprox: (params.incidentTimeApprox ?? '').trim(),
      description: (params.description ?? '').trim().slice(0, 1200),
      evidenceUrlOrNote: (params.evidenceUrlOrNote ?? '').trim().slice(0, 400),
      reporterContactMasked: maskedContact,
      contactConsent: params.contactConsent,
      fingerprintHash: fpHash,
      status: 'pending_review',
    })
    .returning();

  await db.insert(facilityStatusAuditLogs).values({
    facilityId: fac.id,
    facilityServiceId: svc?.id ?? null,
    isDemo: fac.isDemo,
    actorUid: 'citizen-reporter',
    actorRole: 'citizen',
    action: 'CITIZEN_REPORT_SUBMITTED',
    previousStatus: svc?.currentStatus ?? 'UNVERIFIED',
    newStatus: svc?.currentStatus ?? 'UNVERIFIED', // Verified status intentionally NOT overwritten!
    reason: `Citizen mismatch report (${params.reportCategory}) queued for coordinator review.`,
    metadata: { reportCode },
  });

  // Check if >= 2 open citizen reports conflict with AVAILABLE status -> notify discrepancy without altering status
  let discrepancyFlagged = false;
  if (svc && svc.currentStatus === 'AVAILABLE') {
    const openReports = await db
      .select({ id: citizenServiceReports.id })
      .from(citizenServiceReports)
      .where(
        and(
          eq(citizenServiceReports.facilityId, fac.id),
          eq(citizenServiceReports.serviceCode, params.serviceCode),
          inArray(citizenServiceReports.status, ['pending_review', 'under_investigation']),
        ),
      );
    if (openReports.length >= 2) {
      await db.insert(serviceDiscrepancies).values({
        facilityId: fac.id,
        facilityServiceId: svc.id,
        isDemo: fac.isDemo,
        discrepancyType: 'citizen_vs_verified_conflict',
        severity: 'medium',
        summary: `${openReports.length} citizen reports conflict with confirmed AVAILABLE status for ${svc.serviceName}; re-verification requested.`,
        occurrenceCount: openReports.length,
        status: 'open',
      });
      discrepancyFlagged = true;
    }
  }

  return {
    report: {
      id: created.id,
      reportCode: created.reportCode,
      isDemo: created.isDemo,
      facilityId: created.facilityId,
      facilityName: fac.name,
      serviceCode: created.serviceCode,
      reportCategory: created.reportCategory,
      incidentTimeApprox: created.incidentTimeApprox,
      description: created.description,
      evidenceUrlOrNote: created.evidenceUrlOrNote,
      reporterContactMasked: created.reporterContactMasked,
      status: created.status,
      resolutionNote: created.resolutionNote,
      createdAt: created.createdAt.toISOString(),
    },
    discrepancyFlagged,
  };
}

export async function getCareTruthReadinessAnalytics(
  mode: AppMode,
): Promise<CareTruthReadinessAnalytics> {
  const isDemo = mode === 'demo';
  const [facilities, reports, discrepancies, disputes] = await Promise.all([
    listCareTruthFacilities({ mode }),
    db.select().from(citizenServiceReports).where(eq(citizenServiceReports.isDemo, isDemo)),
    db.select().from(serviceDiscrepancies).where(eq(serviceDiscrepancies.isDemo, isDemo)),
    db.select().from(serviceDisputeResolutions).where(eq(serviceDisputeResolutions.isDemo, isDemo)),
  ]);

  let availableServices = 0;
  let limitedServices = 0;
  let temporarilyUnavailableServices = 0;
  let unverifiedOrExpiredServices = 0;
  let disputedServices = 0;
  let criticalServiceGaps = 0;
  let facilitiesWithRecentVerification = 0;
  let facilitiesRequiringVerification = 0;
  const verificationAges: number[] = [];

  const byDistrictMap = new Map<
    string,
    {
      district: string;
      facilities: number;
      available: number;
      limited: number;
      unavailable: number;
      unverified: number;
      disputed: number;
    }
  >();

  const svcGapMap = new Map<
    string,
    {
      serviceCode: string;
      serviceName: string;
      unavailableCount: number;
      unverifiedCount: number;
      disputedCount: number;
    }
  >();

  for (const fac of facilities) {
    const distBucket = byDistrictMap.get(fac.district) ?? {
      district: fac.district,
      facilities: 0,
      available: 0,
      limited: 0,
      unavailable: 0,
      unverified: 0,
      disputed: 0,
    };
    distBucket.facilities += 1;

    let facHasFresh = false;
    let facNeedsVerify = false;

    for (const s of fac.services) {
      const def = getServiceDefinition(s.serviceCode);
      const gapEntry = svcGapMap.get(s.serviceCode) ?? {
        serviceCode: s.serviceCode,
        serviceName: s.serviceName,
        unavailableCount: 0,
        unverifiedCount: 0,
        disputedCount: 0,
      };

      if (s.effectiveStatus === 'AVAILABLE') {
        availableServices++;
        distBucket.available++;
        facHasFresh = true;
      } else if (s.effectiveStatus === 'LIMITED') {
        limitedServices++;
        distBucket.limited++;
        facHasFresh = true;
      } else if (s.effectiveStatus === 'UNAVAILABLE') {
        temporarilyUnavailableServices++;
        distBucket.unavailable++;
        gapEntry.unavailableCount++;
        if (def.isCriticalService) criticalServiceGaps++;
      } else if (s.effectiveStatus === 'DISPUTED') {
        disputedServices++;
        distBucket.disputed++;
        gapEntry.disputedCount++;
        facNeedsVerify = true;
        if (def.isCriticalService) criticalServiceGaps++;
      } else {
        unverifiedOrExpiredServices++;
        distBucket.unverified++;
        gapEntry.unverifiedCount++;
        facNeedsVerify = true;
      }

      if (s.minutesSinceVerification !== null) {
        verificationAges.push(s.minutesSinceVerification);
      }

      svcGapMap.set(s.serviceCode, gapEntry);
    }

    if (facHasFresh && !facNeedsVerify) {
      facilitiesWithRecentVerification++;
    } else if (facHasFresh) {
      facilitiesWithRecentVerification++;
      facilitiesRequiringVerification++;
    } else {
      facilitiesRequiringVerification++;
    }

    byDistrictMap.set(fac.district, distBucket);
  }

  const totalServicesTracked =
    availableServices +
    limitedServices +
    temporarilyUnavailableServices +
    unverifiedOrExpiredServices +
    disputedServices;

  const verificationExpiryRatePct =
    totalServicesTracked > 0
      ? Number(((unverifiedOrExpiredServices / totalServicesTracked) * 100).toFixed(1))
      : 0;

  verificationAges.sort((a, b) => a - b);
  const medianVerificationAgeMinutes =
    verificationAges.length > 0
      ? verificationAges[Math.floor(verificationAges.length / 2)]
      : null;

  const resolvedDisputeHours = disputes
    .filter((d) => d.status === 'resolved' && d.resolvedAt)
    .map((d) =>
      Number(((d.resolvedAt!.getTime() - d.createdAt.getTime()) / 3_600_000).toFixed(2)),
    )
    .sort((a, b) => a - b);

  const medianDisputeResolutionHours =
    resolvedDisputeHours.length > 0
      ? resolvedDisputeHours[Math.floor(resolvedDisputeHours.length / 2)]
      : null;

  const pendingCitizenReports = reports.filter(
    (r) => r.status === 'pending_review' || r.status === 'under_investigation',
  ).length;

  const openMismatchFacIds = new Set(
    discrepancies.filter((d) => d.status !== 'resolved').map((d) => d.facilityId),
  );

  return {
    mode,
    totalFacilities: facilities.length,
    facilitiesWithRecentVerification,
    facilitiesRequiringVerification,
    totalServicesTracked,
    availableServices,
    limitedServices,
    temporarilyUnavailableServices,
    unverifiedOrExpiredServices,
    disputedServices,
    criticalServiceGaps,
    pendingCitizenReports,
    repeatedMismatchFacilities: openMismatchFacIds.size,
    verificationExpiryRatePct,
    medianVerificationAgeMinutes,
    medianDisputeResolutionHours,
    dataCompletenessNote:
      facilities.length === 0
        ? `No ${mode.toUpperCase()} healthcare facilities are registered yet. Unverified gaps cannot be measured until facilities are registered and staff begin verification.`
        : `${unverifiedOrExpiredServices} of ${totalServicesTracked} registered service entries are currently UNVERIFIED or expired. Unverified entries are excluded from confirmed availability metrics.`,
    byDistrict: Array.from(byDistrictMap.values()),
    unavailabilityByService: Array.from(svcGapMap.values()).filter(
      (s) => s.unavailableCount + s.unverifiedCount + s.disputedCount > 0,
    ),
  };
}

export async function getCareTruthGovernanceBundle(mode: AppMode): Promise<{
  facilities: CareTruthFacilityView[];
  policies: CareTruthPolicyRecord[];
  disputes: CareTruthDisputeRecord[];
  reports: CareTruthCitizenReportRecord[];
  discrepancies: CareTruthDiscrepancyRecord[];
  staffAssignments: Array<{
    id: number;
    facilityId: number;
    facilityName: string;
    staffUid: string;
    staffEmail: string;
    staffName: string;
    staffRoleLabel: string;
    assignedShift: string;
    active: boolean;
  }>;
  auditLogs: Array<{
    id: number;
    facilityId: number | null;
    facilityName: string;
    actorUid: string;
    actorRole: string;
    action: string;
    previousStatus: string;
    newStatus: string;
    reason: string;
    createdAt: string;
  }>;
  analytics: CareTruthReadinessAnalytics;
}> {
  const isDemo = mode === 'demo';
  const [
    facilities,
    policies,
    disputes,
    reports,
    discrepancies,
    assignments,
    auditRows,
    analytics,
  ] = await Promise.all([
    listCareTruthFacilities({ mode, includeInactive: true }),
    db.select().from(verificationPolicies).orderBy(verificationPolicies.serviceCategory),
    db
      .select()
      .from(serviceDisputeResolutions)
      .where(eq(serviceDisputeResolutions.isDemo, isDemo))
      .orderBy(desc(serviceDisputeResolutions.createdAt))
      .limit(50),
    db
      .select()
      .from(citizenServiceReports)
      .where(eq(citizenServiceReports.isDemo, isDemo))
      .orderBy(desc(citizenServiceReports.createdAt))
      .limit(60),
    db
      .select()
      .from(serviceDiscrepancies)
      .where(eq(serviceDiscrepancies.isDemo, isDemo))
      .orderBy(desc(serviceDiscrepancies.detectedAt))
      .limit(50),
    db.select().from(facilityStaffAssignments).orderBy(desc(facilityStaffAssignments.createdAt)),
    db
      .select()
      .from(facilityStatusAuditLogs)
      .where(eq(facilityStatusAuditLogs.isDemo, isDemo))
      .orderBy(desc(facilityStatusAuditLogs.createdAt))
      .limit(80),
    getCareTruthReadinessAnalytics(mode),
  ]);

  const facNameMap = new Map(facilities.map((f) => [f.id, f.name]));
  const svcMap = new Map<number, { code: string; name: string }>();
  for (const f of facilities) {
    for (const s of f.services) {
      svcMap.set(s.id, { code: s.serviceCode, name: s.serviceName });
    }
  }

  return {
    facilities,
    policies: policies.map((p) => ({
      id: p.id,
      serviceCategory: p.serviceCategory,
      displayName: p.displayName,
      maxValidMinutes: p.maxValidMinutes,
      expireOnShiftChange: p.expireOnShiftChange,
      graceWarningMinutes: p.graceWarningMinutes,
      requiresEvidenceForUnavailable: p.requiresEvidenceForUnavailable,
    })),
    disputes: disputes.map((d) => ({
      id: d.id,
      facilityId: d.facilityId,
      facilityName: facNameMap.get(d.facilityId) ?? `Facility #${d.facilityId}`,
      facilityServiceId: d.facilityServiceId,
      serviceCode: svcMap.get(d.facilityServiceId)?.code,
      serviceName: svcMap.get(d.facilityServiceId)?.name,
      isDemo: d.isDemo,
      conflictingVerificationIds: d.conflictingVerificationIds,
      disputedStatuses: d.disputedStatuses,
      resolvedStatus: d.resolvedStatus,
      resolutionNote: d.resolutionNote,
      status: d.status,
      createdAt: d.createdAt.toISOString(),
      resolvedAt: d.resolvedAt ? d.resolvedAt.toISOString() : null,
    })),
    reports: reports.map((r) => ({
      id: r.id,
      reportCode: r.reportCode,
      isDemo: r.isDemo,
      facilityId: r.facilityId,
      facilityName: facNameMap.get(r.facilityId) ?? `Facility #${r.facilityId}`,
      serviceCode: r.serviceCode,
      reportCategory: r.reportCategory,
      incidentTimeApprox: r.incidentTimeApprox,
      description: r.description,
      evidenceUrlOrNote: r.evidenceUrlOrNote,
      reporterContactMasked: r.reporterContactMasked,
      status: r.status,
      resolutionNote: r.resolutionNote,
      createdAt: r.createdAt.toISOString(),
    })),
    discrepancies: discrepancies.map((d) => ({
      id: d.id,
      facilityId: d.facilityId,
      facilityName: facNameMap.get(d.facilityId) ?? `Facility #${d.facilityId}`,
      facilityServiceId: d.facilityServiceId,
      serviceName: svcMap.get(d.facilityServiceId)?.name,
      isDemo: d.isDemo,
      discrepancyType: d.discrepancyType,
      severity: d.severity,
      summary: d.summary,
      occurrenceCount: d.occurrenceCount,
      status: d.status,
      detectedAt: d.detectedAt.toISOString(),
    })),
    staffAssignments: assignments
      .filter((a) => facNameMap.has(a.facilityId))
      .map((a) => ({
        id: a.id,
        facilityId: a.facilityId,
        facilityName: facNameMap.get(a.facilityId) ?? `Facility #${a.facilityId}`,
        staffUid: a.staffUid,
        staffEmail: a.staffEmail,
        staffName: a.staffName,
        staffRoleLabel: a.staffRoleLabel,
        assignedShift: a.assignedShift,
        active: a.active,
      })),
    auditLogs: auditRows.map((l) => ({
      id: l.id,
      facilityId: l.facilityId,
      facilityName: l.facilityId ? facNameMap.get(l.facilityId) ?? `Facility #${l.facilityId}` : 'Platform',
      actorUid: l.actorUid,
      actorRole: l.actorRole,
      action: l.action,
      previousStatus: l.previousStatus,
      newStatus: l.newStatus,
      reason: l.reason,
      createdAt: l.createdAt.toISOString(),
    })),
    analytics,
  };
}

export async function resolveCareTruthDispute(params: {
  disputeId: number;
  resolvedStatus: 'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE' | 'UNVERIFIED';
  resolutionNote: string;
  actorUid: string;
  actorRole: 'admin';
}): Promise<CareTruthDisputeRecord> {
  const now = new Date();
  const rows = await db
    .select()
    .from(serviceDisputeResolutions)
    .where(eq(serviceDisputeResolutions.id, params.disputeId))
    .limit(1);
  if (rows.length === 0) {
    throw new Error('Dispute record not found.');
  }
  const disp = rows[0];

  const [updatedDispute] = await db
    .update(serviceDisputeResolutions)
    .set({
      resolvedStatus: params.resolvedStatus,
      resolutionNote: params.resolutionNote.trim(),
      resolvedByUid: params.actorUid,
      resolvedByRole: params.actorRole,
      status: 'resolved',
      resolvedAt: now,
    })
    .where(eq(serviceDisputeResolutions.id, disp.id))
    .returning();

  const [svc] = await db
    .select()
    .from(facilityServices)
    .where(eq(facilityServices.id, disp.facilityServiceId))
    .limit(1);

  if (svc) {
    const policyMap = await getPolicyMap();
    const policy = resolvePolicy(policyMap, svc.serviceCategory);
    const nextExpected =
      params.resolvedStatus === 'UNVERIFIED'
        ? null
        : new Date(now.getTime() + policy.maxValidMinutes * 60_000);

    await db
      .update(facilityServices)
      .set({
        currentStatus: params.resolvedStatus,
        lastVerifiedAt: params.resolvedStatus === 'UNVERIFIED' ? null : now,
        verifiedByUid: params.actorUid,
        verifiedByRole: params.actorRole,
        nextExpectedVerificationAt: nextExpected,
        updatedAt: now,
      })
      .where(eq(facilityServices.id, svc.id));

    await db.insert(serviceVerifications).values({
      facilityId: disp.facilityId,
      facilityServiceId: svc.id,
      isDemo: disp.isDemo,
      submittedByUid: params.actorUid,
      submittedByName: 'Administrator Resolution',
      submittedByRole: params.actorRole,
      shift: svc.currentShift || getActiveShiftWindow(now),
      previousStatus: 'DISPUTED',
      reportedStatus: params.resolvedStatus,
      restrictionNote: params.resolutionNote.trim(),
      nextExpectedVerificationAt: nextExpected,
      triggeredDispute: false,
    });
  }

  await db
    .update(serviceDiscrepancies)
    .set({ status: 'resolved', resolvedAt: now })
    .where(
      and(
        eq(serviceDiscrepancies.facilityServiceId, disp.facilityServiceId),
        eq(serviceDiscrepancies.discrepancyType, 'conflicting_staff_reports'),
      ),
    );

  await db.insert(facilityStatusAuditLogs).values({
    facilityId: disp.facilityId,
    facilityServiceId: disp.facilityServiceId,
    isDemo: disp.isDemo,
    actorUid: params.actorUid,
    actorRole: params.actorRole,
    action: 'DISPUTE_RESOLVED',
    previousStatus: 'DISPUTED',
    newStatus: params.resolvedStatus,
    reason: params.resolutionNote.trim(),
    metadata: { disputeId: disp.id },
  });

  return {
    id: updatedDispute.id,
    facilityId: updatedDispute.facilityId,
    facilityServiceId: updatedDispute.facilityServiceId,
    isDemo: updatedDispute.isDemo,
    conflictingVerificationIds: updatedDispute.conflictingVerificationIds,
    disputedStatuses: updatedDispute.disputedStatuses,
    resolvedStatus: updatedDispute.resolvedStatus,
    resolutionNote: updatedDispute.resolutionNote,
    status: updatedDispute.status,
    createdAt: updatedDispute.createdAt.toISOString(),
    resolvedAt: updatedDispute.resolvedAt ? updatedDispute.resolvedAt.toISOString() : null,
  };
}

export async function registerHealthFacility(params: {
  isDemo: boolean;
  name: string;
  facilityType: string;
  address: string;
  taluk: string;
  district: string;
  state?: string;
  latitude?: number | null;
  longitude?: number | null;
  contactPhone: string;
  emergencyPhone?: string;
  officialDirectorySource?: string;
  serviceCodes: string[];
  operatingHours?: string;
  actorUid: string;
}): Promise<CareTruthFacilityView> {
  const facilityCode = `${params.isDemo ? 'CT-DEMO' : 'CT-FAC'}-${Date.now().toString(36).toUpperCase()}`;
  const validCodes =
    params.serviceCodes.length > 0
      ? params.serviceCodes
      : CARETRUTH_SERVICE_CATALOG.slice(0, 6).map((s) => s.serviceCode);

  const [created] = await db
    .insert(healthFacilities)
    .values({
      facilityCode,
      isDemo: params.isDemo,
      name: params.name.trim(),
      facilityType: params.facilityType.trim(),
      address: params.address.trim(),
      taluk: params.taluk.trim(),
      district: params.district.trim(),
      state: (params.state ?? 'Karnataka').trim(),
      latitude: params.latitude ?? null,
      longitude: params.longitude ?? null,
      contactPhone: params.contactPhone.trim(),
      emergencyPhone: (params.emergencyPhone ?? '108').trim(),
      officialDirectorySource: (params.officialDirectorySource ?? 'Administrator Registration').trim(),
      officiallyListedServices: validCodes,
      operatingHours: (params.operatingHours ?? '24x7 Emergency Desk / Standard OPD').trim(),
      active: true,
    })
    .returning();

  // Newly registered / imported facilities start strictly as UNVERIFIED (never fabricate availability!)
  for (const code of validCodes) {
    const def = getServiceDefinition(code);
    await db
      .insert(facilityServices)
      .values({
        facilityId: created.id,
        serviceCode: def.serviceCode,
        serviceName: def.serviceName,
        serviceCategory: def.serviceCategory,
        officiallyListed: true,
        currentStatus: 'UNVERIFIED',
        isDemo: params.isDemo,
      })
      .onConflictDoNothing();
  }

  await db.insert(facilityStatusAuditLogs).values({
    facilityId: created.id,
    isDemo: params.isDemo,
    actorUid: params.actorUid,
    actorRole: 'admin',
    action: 'FACILITY_REGISTERED',
    previousStatus: '',
    newStatus: 'UNVERIFIED',
    reason: `Registered facility (${created.officialDirectorySource}). Services initialized strictly UNVERIFIED awaiting staff check.`,
    metadata: { facilityCode, serviceCount: validCodes.length },
  });

  const detail = await getCareTruthFacilityDetail(created.id);
  return detail!.facility;
}
