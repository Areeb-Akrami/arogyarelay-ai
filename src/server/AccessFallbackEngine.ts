import { EMERGENCY_HELPLINES } from '../lib/firstAidSupport.ts';
import { getServiceDefinition } from '../lib/careTruthConstants.ts';
import { haversineKm } from './facilitySearchService.ts';
import { listCareTruthFacilities } from './CareTruthEngine.ts';
import type {
  AppMode,
  CareTruthAlternativeMatch,
  CareTruthFacilityView,
  CareTruthFallbackResponse,
  CareTruthServiceView,
} from '../types.ts';

export interface PureFallbackInput {
  facilities: CareTruthFacilityView[];
  requiredServiceCode: string;
  excludeFacilityId?: number | null;
  preferredDistrict?: string;
  userLat?: number | null;
  userLng?: number | null;
}

/**
 * Pure alternative ranking logic:
 * - Strictly excludes UNVERIFIED, UNAVAILABLE, and DISPUTED facilities from confirmed alternatives.
 * - Prioritizes: CONFIRMED_AVAILABLE > CONFIRMED_LIMITED -> shorter distance -> fresher timestamp -> emergency coordination.
 * - Separates unverified facilities into call-ahead references and always preserves 108 / 112 helplines.
 */
export function selectVerifiedAlternatives(
  input: PureFallbackInput,
): CareTruthFallbackResponse {
  const def = getServiceDefinition(input.requiredServiceCode);
  const hasCoords =
    typeof input.userLat === 'number' &&
    Number.isFinite(input.userLat) &&
    typeof input.userLng === 'number' &&
    Number.isFinite(input.userLng);

  const verifiedAlternatives: CareTruthAlternativeMatch[] = [];
  const unverifiedCallAhead: CareTruthFallbackResponse['unverifiedCallAheadFacilities'] = [];

  for (const fac of input.facilities) {
    if (!fac.active) continue;
    if (input.excludeFacilityId && fac.id === input.excludeFacilityId) continue;

    const matchSvc: CareTruthServiceView | undefined = fac.services.find(
      (s) => s.serviceCode === input.requiredServiceCode,
    );
    if (!matchSvc) continue;

    const dist =
      typeof fac.distanceKm === 'number'
        ? fac.distanceKm
        : hasCoords && typeof fac.latitude === 'number' && typeof fac.longitude === 'number'
          ? haversineKm(input.userLat!, input.userLng!, fac.latitude, fac.longitude)
          : null;

    if (matchSvc.effectiveStatus === 'AVAILABLE' || matchSvc.effectiveStatus === 'LIMITED') {
      const tier =
        matchSvc.effectiveStatus === 'AVAILABLE' ? 'CONFIRMED_AVAILABLE' : 'CONFIRMED_LIMITED';
      const freshnessLabel =
        matchSvc.minutesSinceVerification !== null
          ? `${matchSvc.minutesSinceVerification}m ago`
          : 'Recently';
      const distLabel = dist !== null ? ` · ${dist} km` : '';
      const restrictionPart = matchSvc.restrictionNote
        ? ` · Restriction: ${matchSvc.restrictionNote}`
        : '';

      verifiedAlternatives.push({
        facility: { ...fac, distanceKm: dist },
        service: matchSvc,
        distanceKm: dist,
        verifiedTier: tier,
        priorityReason: `${matchSvc.effectiveStatus} (confirmed ${freshnessLabel}${distLabel})${restrictionPart}`,
      });
    } else if (matchSvc.effectiveStatus === 'UNVERIFIED') {
      unverifiedCallAhead.push({
        facilityId: fac.id,
        name: fac.name,
        district: fac.district,
        contactPhone: fac.contactPhone,
        emergencyPhone: fac.emergencyPhone,
        distanceKm: dist,
        effectiveStatus: matchSvc.effectiveStatus,
      });
    }
  }

  verifiedAlternatives.sort((a, b) => {
    // 1. Service availability certainty first (AVAILABLE before LIMITED)
    if (a.verifiedTier !== b.verifiedTier) {
      return a.verifiedTier === 'CONFIRMED_AVAILABLE' ? -1 : 1;
    }

    // 2. Accessibility / distance (or district match when GPS absent)
    if (hasCoords) {
      const da = a.distanceKm ?? 99999;
      const db = b.distanceKm ?? 99999;
      if (Math.abs(da - db) > 0.5) return da - db;
    } else if (input.preferredDistrict) {
      const pref = input.preferredDistrict.toLowerCase();
      const ma = a.facility.district.toLowerCase() === pref ? 0 : 1;
      const mb = b.facility.district.toLowerCase() === pref ? 0 : 1;
      if (ma !== mb) return ma - mb;
    }

    // 3. Verification freshness (newest verified first)
    const minA = a.service.minutesSinceVerification ?? 99999;
    const minB = b.service.minutesSinceVerification ?? 99999;
    if (minA !== minB) return minA - minB;

    // 4. Emergency coordination capability
    const ambA = a.facility.services.some(
      (s) => s.serviceCode === 'ambulance_coordination' && s.effectiveStatus === 'AVAILABLE',
    )
      ? 0
      : 1;
    const ambB = b.facility.services.some(
      (s) => s.serviceCode === 'ambulance_coordination' && s.effectiveStatus === 'AVAILABLE',
    )
      ? 0
      : 1;
    return ambA - ambB;
  });

  unverifiedCallAhead.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));

  const hasVerifiedAlternative = verifiedAlternatives.length > 0;
  return {
    requiredServiceCode: def.serviceCode,
    requiredServiceName: def.serviceName,
    hasVerifiedAlternative,
    verifiedAlternatives: verifiedAlternatives.slice(0, 6),
    unverifiedCallAheadFacilities: unverifiedCallAhead.slice(0, 4),
    emergencyGuidance: {
      message: hasVerifiedAlternative
        ? 'Verified alternative(s) shown below reflect latest staff confirmations. Call ahead for critical transfers or contact 108/112 emergency services immediately if needed.'
        : `No recently verified alternative facility was found offering ${def.serviceName}. Do not rely on unverified directory status in an emergency—contact 108 / 112 immediately or call facility desks below before travelling.`,
      helplines: EMERGENCY_HELPLINES.map((h) => ({ number: h.number, label: h.label })),
    },
  };
}

export async function findVerifiedAlternatives(params: {
  mode: AppMode;
  requiredServiceCode: string;
  excludeFacilityId?: number | null;
  preferredDistrict?: string;
  userLat?: number | null;
  userLng?: number | null;
}): Promise<CareTruthFallbackResponse> {
  const facilities = await listCareTruthFacilities({
    mode: params.mode,
    serviceCode: params.requiredServiceCode,
    userLat: params.userLat,
    userLng: params.userLng,
  });

  return selectVerifiedAlternatives({
    facilities,
    requiredServiceCode: params.requiredServiceCode,
    excludeFacilityId: params.excludeFacilityId,
    preferredDistrict: params.preferredDistrict,
    userLat: params.userLat,
    userLng: params.userLng,
  });
}
