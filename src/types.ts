export type AppMode = 'demo' | 'live';
export type UserRole = 'citizen' | 'relief_worker' | 'admin';
export type PriorityLevel = 'CRITICAL' | 'HIGH' | 'NORMAL';
export type RequestStatus =
  | 'New'
  | 'Under Review'
  | 'Assistance Coordinated'
  | 'Follow-up Required'
  | 'Resolved';

export type SupportedLanguage = 'en' | 'kn' | 'hi';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  assignedArea: string;
  preferredLanguage: string;
  isSuspended?: boolean;
  createdAt?: string;
}

export interface HealthcareRequestRecord {
  id: number;
  referenceCode: string;
  isDemo: boolean;
  personName: string;
  ageGroup: string;
  locationText: string;
  district: string;
  latitude: number | null;
  longitude: number | null;
  locationVerified: boolean;
  shelterInfo: string;
  reportedConcern: string;
  warningSigns: string[];
  vulnerabilities: string[];
  affectedCount: number;
  preferredLanguage: string;
  contactDetails: string;
  contactConsent: boolean;
  voiceConsent: boolean;
  voiceTranscript: string;
  voiceProvider: string;
  suggestedPriority: PriorityLevel;
  priorityExplanation: string;
  reviewedPriority: PriorityLevel | null;
  overrideReason: string;
  status: RequestStatus;
  assignedWorkerId: number | null;
  assignedWorkerName: string;
  createdAt: string;
  updatedAt: string;
}

export interface RequestUpdateRecord {
  id: number;
  requestId: number;
  authorUid: string;
  authorName: string;
  updateType: string;
  previousStatus: string | null;
  newStatus: string | null;
  note: string;
  createdAt: string;
}

export interface NotificationRecordItem {
  id: number;
  requestId: number;
  channel: 'in_app' | 'sms' | 'email' | 'voice';
  recipientMasked: string;
  message: string;
  provider: string;
  deliveryStatus: 'sent' | 'delivered' | 'failed' | 'unconfigured';
  providerError: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  isDemo: boolean;
  createdAt: string;
}

export interface TrustedSourceRecord {
  id: number;
  organization: string;
  domain: string;
  baseUrl: string;
  jurisdiction: 'India' | 'International';
  verificationStatus: 'verified' | 'review_required' | 'unavailable';
  retrievalMethod: string;
  lastCheckedAt: string;
  notes: string;
}

export interface HealthGuidanceRecord {
  id: number;
  slug: string;
  topic: string;
  title: string;
  summary: string;
  body: string;
  language: string;
  availableLanguages: string[];
  sourceId: number | null;
  sourceOrganization: string;
  sourceUrl: string;
  originalPublishedDate: string;
  lastCheckedAt: string;
  verificationStatus: 'verified' | 'outdated' | 'unverified';
  isPublished: boolean;
  freshness?: 'fresh' | 'review_due' | 'outdated';
}

export interface DashboardSummary {
  mode: AppMode;
  total: number;
  critical: number;
  high: number;
  normal: number;
  awaitingReview: number;
  assistanceCoordinated: number;
  followUpRequired: number;
  resolved: number;
  byDistrict: Array<{ district: string; count: number; critical: number; high: number }>;
  byStatus: Array<{ status: string; count: number }>;
  byDay: Array<{ date: string; total: number; critical: number; high: number; normal: number }>;
  recentActivity: AuditLogRecord[];
  generatedAt: string;
}

export interface VoiceProviderInfo {
  primary: {
    provider: 'gnani';
    configured: boolean;
    baseUrl: string;
    missingEnvVars: string[];
    supportedLanguages: string[];
    message: string;
  };
  fallbackServer: {
    provider: 'gemini';
    configured: boolean;
    capabilities: string[];
  };
  localModel?: {
    enabled: boolean;
    available: boolean;
    provider: 'ollama';
    baseUrl: string;
    selectedModel: string | null;
    availableModels: string[];
    message: string;
  };
  browserSpeechSupportedNote: string;
  recommendedActiveProvider: 'gnani' | 'gemini' | 'ollama' | 'browser_speech' | 'text';
}

export interface NearbyFacility {
  id: string;
  name: string;
  category: 'hospital' | 'clinic' | 'pharmacy';
  address: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  openNow: boolean | null;
  businessStatus: string;
  rating: number | null;
  directionsUrl: string;
  source: 'google_places' | 'openstreetmap';
}

export interface FacilitySearchResult {
  query: string;
  resolvedCenter: {
    lat: number;
    lng: number;
    label: string;
  };
  facilityType: 'hospital' | 'clinic' | 'pharmacy' | 'all';
  facilities: NearbyFacility[];
  providerUsed: 'google_places' | 'openstreetmap';
  operationalCaveat: string;
}

export interface AgentStepRecord {
  tool:
    | 'search_nearby_facilities'
    | 'check_caretruth_availability'
    | 'check_request_status'
    | 'evaluate_priority'
    | 'extract_intake_fields';
  status: 'completed' | 'needs_location' | 'unavailable';
  summary: string;
  query?: string;
  provider?: string;
}

export type CareTruthAvailabilityStatus =
  | 'AVAILABLE'
  | 'LIMITED'
  | 'UNAVAILABLE'
  | 'UNVERIFIED'
  | 'DISPUTED';

export interface CareTruthServiceView {
  id: number;
  facilityId: number;
  serviceCode: string;
  serviceName: string;
  serviceCategory: string;
  officiallyListed: boolean;
  recordedStatus: CareTruthAvailabilityStatus;
  effectiveStatus: CareTruthAvailabilityStatus;
  freshnessState: 'current' | 'expiring_soon' | 'expired' | 'never_verified' | 'disputed';
  freshnessReason: string;
  isExpired: boolean;
  minutesSinceVerification: number | null;
  currentShift: string;
  capacityNote: string;
  restrictionNote: string;
  unavailableReason: string;
  evidenceRef: string;
  lastVerifiedAt: string | null;
  verifiedByRole: string;
  nextExpectedVerificationAt: string | null;
  updatedAt: string;
}

export interface CareTruthFacilityView {
  id: number;
  facilityCode: string;
  isDemo: boolean;
  name: string;
  facilityType: string;
  address: string;
  taluk: string;
  district: string;
  state: string;
  latitude: number | null;
  longitude: number | null;
  distanceKm?: number | null;
  contactPhone: string;
  emergencyPhone: string;
  officialDirectorySource: string;
  officiallyListedServices: string[];
  operatingHours: string;
  active: boolean;
  services: CareTruthServiceView[];
  readinessSummary: {
    availableCount: number;
    limitedCount: number;
    unavailableCount: number;
    unverifiedCount: number;
    disputedCount: number;
    latestVerifiedAt: string | null;
  };
}

export interface CareTruthAlternativeMatch {
  facility: CareTruthFacilityView;
  service: CareTruthServiceView;
  distanceKm: number | null;
  verifiedTier: 'CONFIRMED_AVAILABLE' | 'CONFIRMED_LIMITED';
  priorityReason: string;
}

export interface CareTruthFallbackResponse {
  requiredServiceCode: string;
  requiredServiceName: string;
  hasVerifiedAlternative: boolean;
  verifiedAlternatives: CareTruthAlternativeMatch[];
  unverifiedCallAheadFacilities: Array<{
    facilityId: number;
    name: string;
    district: string;
    contactPhone: string;
    emergencyPhone: string;
    distanceKm: number | null;
    effectiveStatus: CareTruthAvailabilityStatus;
  }>;
  emergencyGuidance: {
    message: string;
    helplines: Array<{ number: string; label: string }>;
  };
}

export interface CareTruthPolicyRecord {
  id: number;
  serviceCategory: string;
  displayName: string;
  maxValidMinutes: number;
  expireOnShiftChange: boolean;
  graceWarningMinutes: number;
  requiresEvidenceForUnavailable: boolean;
}

export interface CareTruthVerificationHistoryItem {
  id: number;
  facilityId: number;
  facilityName?: string;
  facilityServiceId: number;
  serviceCode?: string;
  serviceName?: string;
  shift: string;
  previousStatus: string;
  reportedStatus: string;
  capacityNote: string;
  restrictionNote: string;
  unavailableReason: string;
  evidenceRef: string;
  submittedByRole: string;
  triggeredDispute: boolean;
  createdAt: string;
}

export interface CareTruthCitizenReportRecord {
  id: number;
  reportCode: string;
  isDemo: boolean;
  facilityId: number;
  facilityName?: string;
  serviceCode: string;
  reportCategory: string;
  incidentTimeApprox: string;
  description: string;
  evidenceUrlOrNote: string;
  reporterContactMasked: string;
  status: string;
  resolutionNote: string;
  createdAt: string;
}

export interface CareTruthDiscrepancyRecord {
  id: number;
  facilityId: number;
  facilityName?: string;
  facilityServiceId: number;
  serviceName?: string;
  isDemo: boolean;
  discrepancyType: string;
  severity: string;
  summary: string;
  occurrenceCount: number;
  status: string;
  detectedAt: string;
}

export interface CareTruthDisputeRecord {
  id: number;
  facilityId: number;
  facilityName?: string;
  facilityServiceId: number;
  serviceCode?: string;
  serviceName?: string;
  isDemo: boolean;
  conflictingVerificationIds: number[];
  disputedStatuses: string[];
  resolvedStatus: string;
  resolutionNote: string;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface CareTruthReadinessAnalytics {
  mode: AppMode;
  totalFacilities: number;
  facilitiesWithRecentVerification: number;
  facilitiesRequiringVerification: number;
  totalServicesTracked: number;
  availableServices: number;
  limitedServices: number;
  temporarilyUnavailableServices: number;
  unverifiedOrExpiredServices: number;
  disputedServices: number;
  criticalServiceGaps: number;
  pendingCitizenReports: number;
  repeatedMismatchFacilities: number;
  verificationExpiryRatePct: number;
  medianVerificationAgeMinutes: number | null;
  medianDisputeResolutionHours: number | null;
  dataCompletenessNote: string;
  byDistrict: Array<{
    district: string;
    facilities: number;
    available: number;
    limited: number;
    unavailable: number;
    unverified: number;
    disputed: number;
  }>;
  unavailabilityByService: Array<{
    serviceCode: string;
    serviceName: string;
    unavailableCount: number;
    unverifiedCount: number;
    disputedCount: number;
  }>;
}

export interface StatusCheckSnapshot {
  referenceCode: string;
  status: RequestStatus | string;
  isReviewed: boolean;
  suggestedPriority: PriorityLevel | string;
  reviewedPriority: PriorityLevel | string | null;
  district: string;
  assignedWorkerName: string;
  latestUpdateNote: string;
  latestUpdateBy: string;
  latestUpdateAt: string | null;
  updatedAt: string;
}
