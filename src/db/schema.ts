import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const profiles = pgTable('profiles', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull().default(''),
  role: text('role').notNull().default('citizen'), // 'citizen' | 'relief_worker' | 'admin'
  assignedArea: text('assigned_area').notNull().default('All Areas'),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  isSuspended: boolean('is_suspended').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const healthcareRequests = pgTable('healthcare_requests', {
  id: serial('id').primaryKey(),
  referenceCode: text('reference_code').notNull().unique(),
  submittedByUid: text('submitted_by_uid'),
  isDemo: boolean('is_demo').notNull().default(false),
  personName: text('person_name').notNull().default('Not provided'),
  ageGroup: text('age_group').notNull().default('Not specified'),
  locationText: text('location_text').notNull(),
  district: text('district').notNull().default('Unspecified'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  locationVerified: boolean('location_verified').notNull().default(false),
  shelterInfo: text('shelter_info').notNull().default(''),
  reportedConcern: text('reported_concern').notNull(),
  warningSigns: jsonb('warning_signs').$type<string[]>().notNull().default([]),
  vulnerabilities: jsonb('vulnerabilities').$type<string[]>().notNull().default([]),
  affectedCount: integer('affected_count').notNull().default(1),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  contactDetails: text('contact_details').notNull().default(''),
  contactConsent: boolean('contact_consent').notNull().default(false),
  voiceConsent: boolean('voice_consent').notNull().default(false),
  voiceTranscript: text('voice_transcript').notNull().default(''),
  voiceProvider: text('voice_provider').notNull().default('text'),
  suggestedPriority: text('suggested_priority').notNull().default('NORMAL'), // 'CRITICAL' | 'HIGH' | 'NORMAL'
  priorityExplanation: text('priority_explanation').notNull().default(''),
  reviewedPriority: text('reviewed_priority'), // nullable until human reviews or overrides
  overrideReason: text('override_reason').notNull().default(''),
  status: text('status').notNull().default('New'), // 'New' | 'Under Review' | 'Assistance Coordinated' | 'Follow-up Required' | 'Resolved'
  assignedWorkerId: integer('assigned_worker_id').references(() => profiles.id),
  assignedWorkerName: text('assigned_worker_name').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const requestUpdates = pgTable('request_updates', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id')
    .references(() => healthcareRequests.id, { onDelete: 'cascade' })
    .notNull(),
  authorUid: text('author_uid').notNull(),
  authorName: text('author_name').notNull(),
  updateType: text('update_type').notNull(), // 'status_change' | 'priority_override' | 'note' | 'assignment' | 'coordination_action'
  previousStatus: text('previous_status'),
  newStatus: text('new_status'),
  note: text('note').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const trustedSources = pgTable('trusted_sources', {
  id: serial('id').primaryKey(),
  organization: text('organization').notNull(),
  domain: text('domain').notNull().unique(),
  baseUrl: text('base_url').notNull(),
  jurisdiction: text('jurisdiction').notNull().default('India'), // 'India' | 'International'
  verificationStatus: text('verification_status').notNull().default('verified'), // 'verified' | 'review_required' | 'unavailable'
  retrievalMethod: text('retrieval_method').notNull().default('Manually verified official web guidance'),
  lastCheckedAt: timestamp('last_checked_at').defaultNow().notNull(),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const healthGuidance = pgTable('health_guidance', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  topic: text('topic').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull(),
  language: text('language').notNull().default('en'),
  availableLanguages: jsonb('available_languages').$type<string[]>().notNull().default(['en']),
  sourceId: integer('source_id').references(() => trustedSources.id),
  sourceOrganization: text('source_organization').notNull(),
  sourceUrl: text('source_url').notNull(),
  originalPublishedDate: text('original_published_date').notNull().default('Not stated on source'),
  lastCheckedAt: timestamp('last_checked_at').defaultNow().notNull(),
  verificationStatus: text('verification_status').notNull().default('verified'), // 'verified' | 'outdated' | 'unverified'
  isPublished: boolean('is_published').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const reliefWorkerAssignments = pgTable('relief_worker_assignments', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id')
    .references(() => healthcareRequests.id, { onDelete: 'cascade' })
    .notNull(),
  workerProfileId: integer('worker_profile_id').references(() => profiles.id),
  workerName: text('worker_name').notNull(),
  assignedByUid: text('assigned_by_uid').notNull(),
  operationalArea: text('operational_area').notNull().default('All Areas'),
  active: boolean('active').notNull().default(true),
  assignedAt: timestamp('assigned_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUid: text('actor_uid').notNull(),
  actorEmail: text('actor_email').notNull().default(''),
  actorRole: text('actor_role').notNull().default('system'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notificationRecords = pgTable('notification_records', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id')
    .references(() => healthcareRequests.id, { onDelete: 'cascade' })
    .notNull(),
  channel: text('channel').notNull(), // 'in_app' | 'sms' | 'voice' | 'email'
  recipientMasked: text('recipient_masked').notNull().default('Citizen Portal Tracker'),
  message: text('message').notNull(),
  provider: text('provider').notNull().default('ArogyaRelay In-App'),
  deliveryStatus: text('delivery_status').notNull().default('sent'), // 'sent' | 'delivered' | 'failed' | 'unconfigured'
  providerError: text('provider_error').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const healthcareRequestsRelations = relations(healthcareRequests, ({ one, many }) => ({
  assignedWorker: one(profiles, {
    fields: [healthcareRequests.assignedWorkerId],
    references: [profiles.id],
  }),
  updates: many(requestUpdates),
  assignments: many(reliefWorkerAssignments),
  notifications: many(notificationRecords),
}));

export const requestUpdatesRelations = relations(requestUpdates, ({ one }) => ({
  request: one(healthcareRequests, {
    fields: [requestUpdates.requestId],
    references: [healthcareRequests.id],
  }),
}));

export const healthGuidanceRelations = relations(healthGuidance, ({ one }) => ({
  source: one(trustedSources, {
    fields: [healthGuidance.sourceId],
    references: [trustedSources.id],
  }),
}));

export const notificationRecordsRelations = relations(notificationRecords, ({ one }) => ({
  request: one(healthcareRequests, {
    fields: [notificationRecords.requestId],
    references: [healthcareRequests.id],
  }),
}));

// =============================================================================
// CARETRUTH AI — VERIFIED HEALTHCARE SERVICE AVAILABILITY ENTITIES
// =============================================================================

export const healthFacilities = pgTable(
  'health_facilities',
  {
    id: serial('id').primaryKey(),
    facilityCode: text('facility_code').notNull().unique(),
    isDemo: boolean('is_demo').notNull().default(false),
    name: text('name').notNull(),
    facilityType: text('facility_type').notNull().default('Government District Hospital'),
    address: text('address').notNull(),
    taluk: text('taluk').notNull().default(''),
    district: text('district').notNull(),
    state: text('state').notNull().default('Karnataka'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    contactPhone: text('contact_phone').notNull().default(''), // Facility official desk phone only (never staff mobile)
    emergencyPhone: text('emergency_phone').notNull().default('108'),
    officialDirectorySource: text('official_directory_source').notNull().default('Manual Registration'),
    officiallyListedServices: jsonb('officially_listed_services').$type<string[]>().notNull().default([]),
    operatingHours: text('operating_hours').notNull().default('24x7 Emergency Desk / Standard OPD'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('hf_demo_district_idx').on(table.isDemo, table.district, table.taluk)],
);

export const verificationPolicies = pgTable('verification_policies', {
  id: serial('id').primaryKey(),
  serviceCategory: text('service_category').notNull().unique(),
  displayName: text('display_name').notNull(),
  maxValidMinutes: integer('max_valid_minutes').notNull().default(480),
  expireOnShiftChange: boolean('expire_on_shift_change').notNull().default(false),
  graceWarningMinutes: integer('grace_warning_minutes').notNull().default(60),
  requiresEvidenceForUnavailable: boolean('requires_evidence_for_unavailable').notNull().default(false),
  updatedByUid: text('updated_by_uid').notNull().default('system'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const facilityServices = pgTable(
  'facility_services',
  {
    id: serial('id').primaryKey(),
    facilityId: integer('facility_id')
      .references(() => healthFacilities.id, { onDelete: 'cascade' })
      .notNull(),
    serviceCode: text('service_code').notNull(),
    serviceName: text('service_name').notNull(),
    serviceCategory: text('service_category').notNull().default('general_service'),
    officiallyListed: boolean('officially_listed').notNull().default(true),
    currentStatus: text('current_status').notNull().default('UNVERIFIED'), // AVAILABLE | LIMITED | UNAVAILABLE | UNVERIFIED | DISPUTED
    currentShift: text('current_shift').notNull().default(''),
    capacityNote: text('capacity_note').notNull().default(''),
    restrictionNote: text('restriction_note').notNull().default(''),
    unavailableReason: text('unavailable_reason').notNull().default(''),
    evidenceRef: text('evidence_ref').notNull().default(''),
    lastVerifiedAt: timestamp('last_verified_at'),
    verifiedByUid: text('verified_by_uid').notNull().default(''),
    verifiedByRole: text('verified_by_role').notNull().default(''),
    nextExpectedVerificationAt: timestamp('next_expected_verification_at'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('fs_facility_service_uidx').on(table.facilityId, table.serviceCode),
    index('fs_demo_status_idx').on(table.isDemo, table.currentStatus, table.serviceCode),
  ],
);

export const serviceVerifications = pgTable(
  'service_verifications',
  {
    id: serial('id').primaryKey(),
    facilityId: integer('facility_id')
      .references(() => healthFacilities.id, { onDelete: 'cascade' })
      .notNull(),
    facilityServiceId: integer('facility_service_id')
      .references(() => facilityServices.id, { onDelete: 'cascade' })
      .notNull(),
    isDemo: boolean('is_demo').notNull().default(false),
    submittedByUid: text('submitted_by_uid').notNull(),
    submittedByName: text('submitted_by_name').notNull().default(''),
    submittedByRole: text('submitted_by_role').notNull().default('relief_worker'),
    shift: text('shift').notNull().default('Morning'),
    previousStatus: text('previous_status').notNull().default('UNVERIFIED'),
    reportedStatus: text('reported_status').notNull(), // AVAILABLE | LIMITED | UNAVAILABLE
    capacityNote: text('capacity_note').notNull().default(''),
    restrictionNote: text('restriction_note').notNull().default(''),
    unavailableReason: text('unavailable_reason').notNull().default(''),
    evidenceRef: text('evidence_ref').notNull().default(''),
    nextExpectedVerificationAt: timestamp('next_expected_verification_at'),
    triggeredDispute: boolean('triggered_dispute').notNull().default(false),
    disputeGroupId: text('dispute_group_id').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sv_service_created_idx').on(table.facilityServiceId, table.createdAt)],
);

export const facilityStaffAssignments = pgTable(
  'facility_staff_assignments',
  {
    id: serial('id').primaryKey(),
    facilityId: integer('facility_id')
      .references(() => healthFacilities.id, { onDelete: 'cascade' })
      .notNull(),
    profileId: integer('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
    staffUid: text('staff_uid').notNull(),
    staffEmail: text('staff_email').notNull(),
    staffName: text('staff_name').notNull().default(''),
    staffRoleLabel: text('staff_role_label').notNull().default('Facility Verification Officer'),
    assignedShift: text('assigned_shift').notNull().default('All Shifts'),
    active: boolean('active').notNull().default(true),
    assignedByUid: text('assigned_by_uid').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('fsa_facility_uid_idx').on(table.facilityId, table.staffUid, table.active)],
);

export const citizenServiceReports = pgTable(
  'citizen_service_reports',
  {
    id: serial('id').primaryKey(),
    reportCode: text('report_code').notNull().unique(),
    isDemo: boolean('is_demo').notNull().default(false),
    facilityId: integer('facility_id')
      .references(() => healthFacilities.id, { onDelete: 'cascade' })
      .notNull(),
    facilityServiceId: integer('facility_service_id').references(() => facilityServices.id, {
      onDelete: 'set null',
    }),
    serviceCode: text('service_code').notNull().default('general_emergency'),
    reportCategory: text('report_category').notNull(),
    incidentTimeApprox: text('incident_time_approx').notNull().default(''),
    description: text('description').notNull().default(''),
    evidenceUrlOrNote: text('evidence_url_or_note').notNull().default(''),
    reporterContactMasked: text('reporter_contact_masked').notNull().default('Not provided'),
    contactConsent: boolean('contact_consent').notNull().default(false),
    fingerprintHash: text('fingerprint_hash').notNull(),
    status: text('status').notNull().default('pending_review'), // pending_review | under_investigation | confirmed_discrepancy | dismissed | resolved
    resolutionNote: text('resolution_note').notNull().default(''),
    reviewedByUid: text('reviewed_by_uid').notNull().default(''),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('csr_facility_fp_idx').on(table.facilityId, table.fingerprintHash, table.createdAt),
  ],
);

export const serviceDiscrepancies = pgTable(
  'service_discrepancies',
  {
    id: serial('id').primaryKey(),
    facilityId: integer('facility_id')
      .references(() => healthFacilities.id, { onDelete: 'cascade' })
      .notNull(),
    facilityServiceId: integer('facility_service_id')
      .references(() => facilityServices.id, { onDelete: 'cascade' })
      .notNull(),
    isDemo: boolean('is_demo').notNull().default(false),
    discrepancyType: text('discrepancy_type').notNull(), // listed_vs_staff_unavailable | night_shift_gap | citizen_vs_verified_conflict | conflicting_staff_reports
    severity: text('severity').notNull().default('medium'), // high | medium | low
    summary: text('summary').notNull(),
    occurrenceCount: integer('occurrence_count').notNull().default(1),
    status: text('status').notNull().default('open'), // open | investigating | resolved
    detectedAt: timestamp('detected_at').defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sd_facility_status_idx').on(table.isDemo, table.status, table.facilityId)],
);

export const serviceDisputeResolutions = pgTable(
  'service_dispute_resolutions',
  {
    id: serial('id').primaryKey(),
    facilityId: integer('facility_id')
      .references(() => healthFacilities.id, { onDelete: 'cascade' })
      .notNull(),
    facilityServiceId: integer('facility_service_id')
      .references(() => facilityServices.id, { onDelete: 'cascade' })
      .notNull(),
    isDemo: boolean('is_demo').notNull().default(false),
    conflictingVerificationIds: jsonb('conflicting_verification_ids').$type<number[]>().notNull().default([]),
    disputedStatuses: jsonb('disputed_statuses').$type<string[]>().notNull().default([]),
    resolvedStatus: text('resolved_status').notNull().default('UNVERIFIED'),
    resolutionNote: text('resolution_note').notNull().default(''),
    resolvedByUid: text('resolved_by_uid').notNull().default(''),
    resolvedByRole: text('resolved_by_role').notNull().default(''),
    status: text('status').notNull().default('pending'), // pending | resolved
    createdAt: timestamp('created_at').defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at'),
  },
  (table) => [index('sdr_facility_status_idx').on(table.isDemo, table.status, table.facilityId)],
);

export const facilityStatusAuditLogs = pgTable(
  'facility_status_audit_logs',
  {
    id: serial('id').primaryKey(),
    facilityId: integer('facility_id').references(() => healthFacilities.id, { onDelete: 'set null' }),
    facilityServiceId: integer('facility_service_id').references(() => facilityServices.id, {
      onDelete: 'set null',
    }),
    isDemo: boolean('is_demo').notNull().default(false),
    actorUid: text('actor_uid').notNull(),
    actorRole: text('actor_role').notNull().default('system'),
    action: text('action').notNull(),
    previousStatus: text('previous_status').notNull().default(''),
    newStatus: text('new_status').notNull().default(''),
    reason: text('reason').notNull().default(''),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('fsal_demo_created_idx').on(table.isDemo, table.createdAt)],
);
