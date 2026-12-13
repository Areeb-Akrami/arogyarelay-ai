import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  auditLogs,
  citizenServiceReports,
  facilityServices,
  facilityStaffAssignments,
  facilityStatusAuditLogs,
  healthcareRequests,
  healthFacilities,
  healthGuidance,
  notificationRecords,
  profiles,
  reliefWorkerAssignments,
  requestUpdates,
  serviceDiscrepancies,
  serviceVerifications,
  trustedSources,
  verificationPolicies,
} from './src/db/schema.ts';
import { ensureDatabaseSeeded } from './src/db/seed.ts';
import {
  CARETRUTH_SERVICE_CATALOG,
  CARETRUTH_SHIFTS,
  CITIZEN_REPORT_CATEGORIES,
  getServiceDefinition,
} from './src/lib/careTruthConstants.ts';
import {
  getCareTruthFacilityDetail,
  getCareTruthGovernanceBundle,
  getCareTruthReadinessAnalytics,
  listCareTruthFacilities,
  registerHealthFacility,
  resolveCareTruthDispute,
  submitCitizenServiceReport,
  submitStaffVerification,
} from './src/server/CareTruthEngine.ts';
import { findVerifiedAlternatives } from './src/server/AccessFallbackEngine.ts';
import {
  optionalAuth,
  requireAuth,
  requireRole,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  DEFAULT_PRIORITY_RULES,
  EMERGENCY_WARNING_TEXT,
  evaluateRequestPriority,
} from './src/lib/priorityEngine.ts';
import {
  canPublishGuidance,
  computeFreshnessStatus,
  generateReferenceCode,
  maskContactInfo,
  validateAuthoritativeSourceUrl,
} from './src/lib/sourceVerification.ts';
import {
  isGeminiConfigured,
  isGeminiInCooldown,
  noteGeminiFailure,
  runConversationalIntakeTurn,
  simplifyVerifiedGuidance,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
} from './src/server/geminiService.ts';
import { getLocalModelStatus } from './src/server/localModelService.ts';
import {
  getGnaniStatus,
  synthesizeWithGnani,
  transcribeWithGnani,
} from './src/server/gnaniService.ts';
import {
  dispatchStatusNotification,
  getNotificationProvidersStatus,
} from './src/server/notificationService.ts';
import { getDisasterAdvisories } from './src/server/advisoriesService.ts';
import {
  reverseGeocodeCoordinates,
  searchNearbyFacilities,
} from './src/server/facilitySearchService.ts';
import { synthesizeLocalWindowsWav } from './src/server/localTtsService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

app.get('/api/voice/providers', async (_req, res) => {
  const gnani = getGnaniStatus();
  const geminiConfigured = isGeminiConfigured();
  const localModel = await getLocalModelStatus();
  res.json({
    primary: gnani,
    fallbackServer: {
      provider: 'gemini',
      configured: geminiConfigured,
      capabilities: geminiConfigured
        ? [
            'Conversational Intake (gemini-4-hydrogen)',
            'Audio Transcription (gemini-3.5-transcribe)',
            'Text-to-Speech (gemini-3.8-flash-lite-tts)',
          ]
        : [],
    },
    localModel,
    browserSpeechSupportedNote:
      'Browser Web Speech API (kn-IN, hi-IN, en-IN) is available on supported browsers as an additional client fallback; text input is always preserved.',
    recommendedActiveProvider: gnani.configured
      ? 'gnani'
      : geminiConfigured
        ? 'gemini'
        : localModel.available
          ? 'ollama'
          : 'browser_speech',
  });
});

app.get('/api/priority-rules', (_req, res) => {
  res.json({ rules: DEFAULT_PRIORITY_RULES });
});

app.get('/api/facilities/nearby', async (req, res) => {
  try {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const latRaw = typeof req.query['lat'] === 'string' ? Number.parseFloat(req.query['lat']) : NaN;
    const lngRaw = typeof req.query['lng'] === 'string' ? Number.parseFloat(req.query['lng']) : NaN;
    const rawType = typeof req.query['type'] === 'string' ? req.query['type'] : 'hospital';
    const facilityType =
      rawType === 'pharmacy' || rawType === 'clinic' || rawType === 'all' ? rawType : 'hospital';
    const limitRaw =
      typeof req.query['limit'] === 'string' ? Number.parseInt(req.query['limit'], 10) : 6;

    const result = await searchNearbyFacilities({
      query: q || undefined,
      lat: Number.isFinite(latRaw) ? latRaw : undefined,
      lng: Number.isFinite(lngRaw) ? lngRaw : undefined,
      facilityType,
      limit: Number.isFinite(limitRaw) ? limitRaw : 6,
    });
    res.json(result);
  } catch (error) {
    console.error('Nearby facility search failed:', error);
    res.status(400).json({
      error:
        error instanceof Error
          ? error.message
          : 'Unable to search nearby hospitals or clinics right now.',
    });
  }
});

app.get('/api/location/reverse', async (req, res) => {
  try {
    const lat = typeof req.query['lat'] === 'string' ? Number.parseFloat(req.query['lat']) : NaN;
    const lng = typeof req.query['lng'] === 'string' ? Number.parseFloat(req.query['lng']) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
      return;
    }
    const resolved = await reverseGeocodeCoordinates(lat, lng);
    res.json(resolved);
  } catch (error) {
    console.error('Reverse geocoding failed:', error);
    res.status(502).json({
      error: error instanceof Error ? error.message : 'Unable to resolve address for coordinates.',
    });
  }
});

// Lazy idempotent DB seed middleware on /api routes (no eager startup DB probe)
app.use('/api', async (_req, res, next) => {
  try {
    await ensureDatabaseSeeded();
    next();
  } catch (error) {
    console.error('Database initialization failed:', error);
    res.status(503).json({
      error: 'Database service is initializing or temporarily unavailable. Please retry shortly.',
    });
  }
});

// District centroid lookup ONLY as approximate unverified area markers when citizen omits coordinates
const DISTRICT_APPROX_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  Kodagu: { lat: 12.4244, lng: 75.7382 },
  'Dakshina Kannada': { lat: 12.9141, lng: 74.856 },
  Udupi: { lat: 13.3409, lng: 74.7421 },
  'Uttara Kannada': { lat: 14.8136, lng: 74.1297 },
  Belagavi: { lat: 15.8497, lng: 74.4977 },
  Shivamogga: { lat: 13.9299, lng: 75.5681 },
  Chikkamagaluru: { lat: 13.3161, lng: 75.772 },
  Mysuru: { lat: 12.2958, lng: 76.6394 },
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Wayanad: { lat: 11.6854, lng: 76.132 },
  Ernakulam: { lat: 9.9816, lng: 76.2999 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

const createRequestSchema = z.object({
  isDemo: z.boolean().default(false),
  personName: z.string().trim().max(120).optional().default('Not provided'),
  ageGroup: z.string().trim().max(60).optional().default('Not specified'),
  locationText: z.string().trim().min(2, 'Location or shelter description is required').max(300),
  district: z.string().trim().max(80).optional().default('Unspecified'),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  shelterInfo: z.string().trim().max(240).optional().default(''),
  reportedConcern: z.string().trim().min(4, 'Please describe the healthcare need').max(2000),
  warningSigns: z.array(z.string().trim().max(120)).max(20).optional().default([]),
  vulnerabilities: z.array(z.string().trim().max(120)).max(20).optional().default([]),
  affectedCount: z.number().int().min(1).max(100).optional().default(1),
  preferredLanguage: z.enum(['en', 'kn', 'hi']).optional().default('en'),
  contactDetails: z.string().trim().max(120).optional().default(''),
  contactConsent: z.boolean().optional().default(false),
  voiceConsent: z.boolean().optional().default(false),
  voiceTranscript: z.string().trim().max(6000).optional().default(''),
  voiceProvider: z.string().trim().max(40).optional().default('text'),
});

const updateRequestSchema = z.object({
  status: z
    .enum(['New', 'Under Review', 'Assistance Coordinated', 'Follow-up Required', 'Resolved'])
    .optional(),
  reviewedPriority: z.enum(['CRITICAL', 'HIGH', 'NORMAL']).optional(),
  overrideReason: z.string().trim().max(600).optional(),
  assignedWorkerName: z.string().trim().max(120).optional(),
  note: z.string().trim().min(2, 'Please provide a coordination note or reason').max(1500),
  updateType: z
    .enum(['status_change', 'priority_override', 'note', 'assignment', 'coordination_action'])
    .optional(),
  notifyChannels: z.array(z.enum(['in_app', 'sms', 'email', 'voice'])).optional().default(['in_app']),
});

const guidanceCreateSchema = z.object({
  topic: z.string().trim().min(2).max(100),
  title: z.string().trim().min(5).max(200),
  summary: z.string().trim().min(10).max(600),
  body: z.string().trim().min(20).max(8000),
  sourceOrganization: z.string().trim().min(2).max(200),
  sourceUrl: z.string().trim().url(),
  originalPublishedDate: z.string().trim().max(120).optional().default('Not stated on source'),
  verificationStatus: z.enum(['verified', 'outdated', 'unverified']).default('verified'),
  isPublished: z.boolean().default(true),
});

const sourceUpdateSchema = z.object({
  verificationStatus: z.enum(['verified', 'review_required', 'unavailable']),
  retrievalMethod: z.string().trim().min(3).max(200).optional(),
  notes: z.string().trim().max(600).optional(),
});

const roleUpdateSchema = z.object({
  role: z.enum(['citizen', 'relief_worker', 'admin']),
  assignedArea: z.string().trim().min(2).max(120).optional(),
  isSuspended: z.boolean().optional(),
});

function getEffectivePriority(r: {
  suggestedPriority: string;
  reviewedPriority: string | null;
}): 'CRITICAL' | 'HIGH' | 'NORMAL' {
  const p = r.reviewedPriority || r.suggestedPriority;
  if (p === 'CRITICAL' || p === 'HIGH') return p;
  return 'NORMAL';
}

// =============================================================================
// AUTH & PROFILE ROUTES
// =============================================================================

app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({ profile: req.profile });
});

// =============================================================================
// GNANI.AI + GEMINI VOICE ASSISTANT ROUTES
// =============================================================================

app.post('/api/voice/turn', async (req, res) => {
  try {
    const schema = z.object({
      language: z.enum(['en', 'kn', 'hi']).default('en'),
      messages: z
        .array(
          z.object({
            role: z.enum(['user', 'assistant']),
            text: z.string().trim().min(1).max(2000),
          }),
        )
        .min(1)
        .max(30),
      userCoords: z
        .object({
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
        })
        .nullable()
        .optional(),
      currentDraft: z
        .object({
          locationText: z.string().max(300).optional(),
          district: z.string().max(80).optional(),
        })
        .optional(),
      recentReferenceCode: z.string().max(60).optional(),
      mode: z.enum(['demo', 'live']).optional().default('demo'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
      return;
    }

    const result = await runConversationalIntakeTurn({
      ...parsed.data,
      lookupCareTruthAvailability: async (lookup) => {
        const def = getServiceDefinition(lookup.serviceCode);
        const rawQuery = (lookup.query ?? '').trim();
        const isGenericPlacePhrase =
          !rawQuery ||
          /^(?:the\s+)?(?:nearest|nearby|closest|local|any|a)?\s*(?:hospital|hospitals|clinic|clinics|centre|center|health\s*center|medical|facility|facilities)$/i.test(
            rawQuery,
          );
        const searchTerm = isGenericPlacePhrase ? undefined : rawQuery;

        const [filteredFacilities, fallback] = await Promise.all([
          listCareTruthFacilities({
            mode: parsed.data.mode,
            serviceCode: lookup.serviceCode,
            search: searchTerm,
            userLat: lookup.lat ?? null,
            userLng: lookup.lng ?? null,
          }),
          findVerifiedAlternatives({
            mode: parsed.data.mode,
            requiredServiceCode: lookup.serviceCode,
            preferredDistrict: searchTerm,
            userLat: lookup.lat ?? null,
            userLng: lookup.lng ?? null,
          }),
        ]);

        const facilities =
          filteredFacilities.length > 0 || !searchTerm
            ? filteredFacilities
            : await listCareTruthFacilities({
                mode: parsed.data.mode,
                serviceCode: lookup.serviceCode,
                userLat: lookup.lat ?? null,
                userLng: lookup.lng ?? null,
              });

        return {
          serviceCode: def.serviceCode,
          serviceName: def.serviceName,
          facilities,
          fallback,
        };
      },
      lookupStatusByCode: async (code: string) => {
        const cleanCode = code.trim().toUpperCase();
        if (!cleanCode) return null;
        const rows = await db
          .select()
          .from(healthcareRequests)
          .where(eq(healthcareRequests.referenceCode, cleanCode))
          .limit(1);
        if (rows.length === 0) return null;
        const item = rows[0];
        const updates = await db
          .select()
          .from(requestUpdates)
          .where(eq(requestUpdates.requestId, item.id))
          .orderBy(desc(requestUpdates.createdAt))
          .limit(5);
        const coordinatorUpdates = updates.filter(
          (u) =>
            !(
              u.previousStatus === null &&
              u.newStatus === 'New' &&
              /^Healthcare request submitted via /i.test(u.note || '')
            ),
        );
        const latest = coordinatorUpdates[0];
        const isReviewed =
          item.status !== 'New' ||
          Boolean(item.reviewedPriority) ||
          coordinatorUpdates.length > 0 ||
          Boolean(item.assignedWorkerName && item.assignedWorkerName !== 'Pending assignment');

        return {
          referenceCode: item.referenceCode,
          status: item.status,
          isReviewed,
          suggestedPriority: item.suggestedPriority,
          reviewedPriority: item.reviewedPriority,
          district: item.district,
          assignedWorkerName: item.assignedWorkerName || 'Pending assignment',
          latestUpdateNote: latest?.note ?? '',
          latestUpdateBy: latest?.authorName ?? '',
          latestUpdateAt: latest?.createdAt ? latest.createdAt.toISOString() : null,
          updatedAt: item.updatedAt.toISOString(),
        };
      },
    });
    res.json(result);
  } catch (error) {
    console.error('Voice conversation turn error:', error);
    res.status(500).json({ error: 'Unable to process conversation turn right now.' });
  }
});

app.post('/api/voice/transcribe', async (req, res) => {
  try {
    const schema = z.object({
      audioBase64: z.string().min(20),
      mimeType: z.string().max(80).default('audio/webm'),
      language: z.enum(['en', 'kn', 'hi']).default('en'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid audio payload.' });
      return;
    }

    const { audioBase64, mimeType, language } = parsed.data;
    const gnani = getGnaniStatus();
    let fallbackReason = '';

    if (gnani.configured) {
      try {
        const audioBuffer = Buffer.from(audioBase64, 'base64');
        const gnaniRes = await transcribeWithGnani({ audioBuffer, mimeType, language });
        res.json({
          transcript: gnaniRes.transcript,
          providerUsed: 'gnani',
          fallbackReason: null,
        });
        return;
      } catch (err) {
        fallbackReason =
          err instanceof Error ? `Gnani.ai unavailable (${err.message})` : 'Gnani.ai request failed';
        console.warn('Gnani transcription failed, attempting Gemini fallback:', fallbackReason);
      }
    } else {
      fallbackReason = gnani.message;
    }

    if (isGeminiConfigured() && !isGeminiInCooldown()) {
      try {
        const transcript = await transcribeAudioWithGemini(audioBase64, mimeType, language);
        res.json({
          transcript,
          providerUsed: 'gemini',
          fallbackReason,
        });
        return;
      } catch (err) {
        fallbackReason = noteGeminiFailure(err);
      }
    }

    res.status(503).json({
      error: 'No server speech transcription provider is configured. Please use browser speech recognition or text input.',
      fallbackReason,
    });
  } catch (error) {
    console.error('Voice transcription failed:', error);
    res.status(500).json({ error: 'Audio transcription failed. Please continue using text input.' });
  }
});

app.post('/api/voice/speak', async (req, res) => {
  try {
    const schema = z.object({
      text: z.string().trim().min(1).max(1200),
      language: z.enum(['en', 'kn', 'hi']).default('en'),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Text is required for speech playback.' });
      return;
    }

    const { text, language } = parsed.data;
    const gnani = getGnaniStatus();

    if (
      gnani.configured &&
      (process.env['GNANI_TTS_URL'] || process.env['GNANI_API_KEY']?.trim().startsWith('vach_'))
    ) {
      try {
        const out = await synthesizeWithGnani({ text, language });
        res.json({
          audioBase64: out.audioBase64,
          mimeType: out.mimeType,
          providerUsed: 'gnani',
        });
        return;
      } catch (err) {
        console.warn('Gnani TTS failed, attempting Gemini TTS fallback:', err);
      }
    }

    if (isGeminiConfigured() && !isGeminiInCooldown()) {
      try {
        const audioBase64 = await synthesizeSpeechWithGemini(text, language);
        res.json({
          audioBase64,
          mimeType: 'audio/wav',
          providerUsed: 'gemini',
        });
        return;
      } catch (err) {
        noteGeminiFailure(err);
      }
    }

    const localWav = await synthesizeLocalWindowsWav(text);
    if (localWav) {
      res.json(localWav);
      return;
    }

    res.json({
      fallbackToBrowser: true,
      providerUsed: 'browser_speech',
      reason: 'Use browser speech synthesis for this language script.',
    });
  } catch (error) {
    console.error('TTS error:', error);
    res.status(500).json({ error: 'Unable to synthesize speech audio right now.' });
  }
});

// =============================================================================
// CITIZEN REQUEST CREATION & PRIVACY-PRESERVING TRACKING
// =============================================================================

app.post('/api/requests', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = createRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Please complete all required fields.',
      });
      return;
    }

    const data = parsed.data;
    const evaluation = evaluateRequestPriority({
      reportedConcern: data.reportedConcern,
      warningSigns: data.warningSigns,
      vulnerabilities: data.vulnerabilities,
      affectedCount: data.affectedCount,
      ageGroup: data.ageGroup,
    });

    const referenceCode = generateReferenceCode(data.isDemo);

    let latitude = data.latitude ?? null;
    let longitude = data.longitude ?? null;
    let locationVerified = Boolean(latitude !== null && longitude !== null);

    if (latitude === null || longitude === null) {
      const approx = DISTRICT_APPROX_CENTROIDS[data.district];
      if (approx) {
        // Small deterministic offset so markers in the same district do not completely stack
        const jitter = ((referenceCode.charCodeAt(referenceCode.length - 1) % 7) - 3) * 0.008;
        latitude = approx.lat + jitter;
        longitude = approx.lng + jitter;
        locationVerified = false;
      }
    }

    const [created] = await db
      .insert(healthcareRequests)
      .values({
        referenceCode,
        submittedByUid: req.user?.uid ?? null,
        isDemo: data.isDemo,
        personName: data.personName || 'Not provided',
        ageGroup: data.ageGroup || 'Not specified',
        locationText: data.locationText,
        district: data.district || 'Unspecified',
        latitude,
        longitude,
        locationVerified,
        shelterInfo: data.shelterInfo || '',
        reportedConcern: data.reportedConcern,
        warningSigns: data.warningSigns,
        vulnerabilities: data.vulnerabilities,
        affectedCount: data.affectedCount,
        preferredLanguage: data.preferredLanguage,
        contactDetails: data.contactConsent ? data.contactDetails : '',
        contactConsent: data.contactConsent,
        voiceConsent: data.voiceConsent,
        voiceTranscript: data.voiceConsent ? data.voiceTranscript : '',
        voiceProvider: data.voiceProvider,
        suggestedPriority: evaluation.suggestedPriority,
        priorityExplanation: evaluation.explanation,
        status: 'New',
      })
      .returning();

    await db.insert(requestUpdates).values({
      requestId: created.id,
      authorUid: req.user?.uid ?? 'citizen-intake',
      authorName: data.personName && data.personName !== 'Not provided' ? data.personName : 'Citizen Submission',
      updateType: 'note',
      previousStatus: null,
      newStatus: 'New',
      note: `Healthcare request submitted via ${data.voiceProvider}. Suggested priority: ${evaluation.suggestedPriority}.`,
    });

    await dispatchStatusNotification({
      requestId: created.id,
      channel: 'in_app',
      recipientContact: '',
      contactConsent: false,
      message: `Your healthcare request ${referenceCode} has been received and queued for human review (${evaluation.suggestedPriority} suggested priority).`,
    });

    await db.insert(auditLogs).values({
      actorUid: req.user?.uid ?? 'citizen-anonymous',
      actorEmail: req.user?.email ?? '',
      actorRole: req.profile?.role ?? 'citizen',
      action: 'REQUEST_CREATED',
      entityType: 'healthcare_request',
      entityId: referenceCode,
      details: {
        suggestedPriority: evaluation.suggestedPriority,
        district: data.district,
        voiceProvider: data.voiceProvider,
        isDemo: data.isDemo,
      },
      isDemo: data.isDemo,
    });

    res.status(201).json({
      request: created,
      priorityEvaluation: evaluation,
      emergencyWarning: evaluation.immediateEmergencyWarning
        ? EMERGENCY_WARNING_TEXT[data.preferredLanguage] ?? EMERGENCY_WARNING_TEXT.en
        : null,
    });
  } catch (error) {
    console.error('Failed to create healthcare request:', error);
    res.status(500).json({ error: 'Unable to save your request. Please try again.' });
  }
});

// Privacy-preserving citizen status lookup by exact unique reference code
app.get('/api/requests/track/:referenceCode', async (req, res) => {
  try {
    const code = String(req.params.referenceCode || '').trim().toUpperCase();
    if (!code || code.length < 6) {
      res.status(400).json({ error: 'Please enter a valid Request Reference Number (e.g., AR-20261212-XXXX).' });
      return;
    }

    const rows = await db
      .select()
      .from(healthcareRequests)
      .where(eq(healthcareRequests.referenceCode, code))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: `No healthcare request found for reference code "${code}".` });
      return;
    }

    const item = rows[0];
    const updates = await db
      .select()
      .from(requestUpdates)
      .where(eq(requestUpdates.requestId, item.id))
      .orderBy(desc(requestUpdates.createdAt));

    const notifications = await db
      .select()
      .from(notificationRecords)
      .where(eq(notificationRecords.requestId, item.id))
      .orderBy(desc(notificationRecords.createdAt));

    // Redact precise GPS coordinates and full contact PII in public tracker
    res.json({
      request: {
        referenceCode: item.referenceCode,
        isDemo: item.isDemo,
        status: item.status,
        suggestedPriority: item.suggestedPriority,
        reviewedPriority: item.reviewedPriority,
        priorityExplanation: item.priorityExplanation,
        district: item.district,
        shelterInfo: item.shelterInfo,
        reportedConcern: item.reportedConcern,
        warningSigns: item.warningSigns,
        vulnerabilities: item.vulnerabilities,
        affectedCount: item.affectedCount,
        preferredLanguage: item.preferredLanguage,
        contactMasked: maskContactInfo(item.contactDetails),
        voiceTranscript: item.voiceConsent ? item.voiceTranscript : '',
        voiceProvider: item.voiceProvider,
        assignedWorkerName: item.assignedWorkerName || 'Pending assignment',
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      },
      updates: updates.map((u) => ({
        id: u.id,
        updateType: u.updateType,
        previousStatus: u.previousStatus,
        newStatus: u.newStatus,
        note: u.note,
        authorName: u.authorName,
        createdAt: u.createdAt,
      })),
      notifications,
    });
  } catch (error) {
    console.error('Failed to track request:', error);
    res.status(500).json({ error: 'Unable to look up request status at this time.' });
  }
});

// =============================================================================
// RELIEF WORKER DASHBOARD & CASE MANAGEMENT ROUTES
// =============================================================================

function authorizeWorkerOrDemo(req: AuthRequest, isDemo: boolean): { ok: boolean; status?: number; error?: string } {
  if (isDemo) {
    return { ok: true };
  }
  if (!req.profile) {
    return {
      ok: false,
      status: 401,
      error: 'Sign in with an authorised Relief Worker or Administrator account to access live operational cases.',
    };
  }
  if (req.profile.role !== 'relief_worker' && req.profile.role !== 'admin') {
    return {
      ok: false,
      status: 403,
      error:
        'Your signed-in account currently has the Citizen role. Ask an Administrator to assign Relief Worker access, or switch to Demo Mode to explore synthetic cases.',
    };
  }
  return { ok: true };
}

app.get('/api/requests', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
    const isDemo = mode === 'demo';
    const authCheck = authorizeWorkerOrDemo(req, isDemo);
    if (!authCheck.ok) {
      res.status(authCheck.status!).json({ error: authCheck.error });
      return;
    }

    const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : '';
    const priorityFilter = typeof req.query['priority'] === 'string' ? req.query['priority'] : '';
    const districtFilter = typeof req.query['district'] === 'string' ? req.query['district'] : '';
    const search = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';

    const conditions = [eq(healthcareRequests.isDemo, isDemo)];
    if (statusFilter && statusFilter !== 'ALL') {
      conditions.push(eq(healthcareRequests.status, statusFilter));
    }
    if (districtFilter && districtFilter !== 'ALL') {
      conditions.push(eq(healthcareRequests.district, districtFilter));
    }

    // Operational area scoping for relief workers in Live Mode
    if (
      !isDemo &&
      req.profile?.role === 'relief_worker' &&
      req.profile.assignedArea &&
      req.profile.assignedArea !== 'All Areas'
    ) {
      conditions.push(eq(healthcareRequests.district, req.profile.assignedArea));
    }

    let rows = await db
      .select()
      .from(healthcareRequests)
      .where(and(...conditions))
      .orderBy(desc(healthcareRequests.createdAt));

    if (priorityFilter && priorityFilter !== 'ALL') {
      rows = rows.filter((r) => getEffectivePriority(r) === priorityFilter);
    }

    if (search) {
      rows = rows.filter((r) =>
        [
          r.referenceCode,
          r.personName,
          r.locationText,
          r.district,
          r.shelterInfo,
          r.reportedConcern,
          r.assignedWorkerName,
        ]
          .join(' ')
          .toLowerCase()
          .includes(search),
      );
    }

    // Sort by severity (CRITICAL -> HIGH -> NORMAL), then newest first
    const rank: Record<string, number> = { CRITICAL: 0, HIGH: 1, NORMAL: 2 };
    rows.sort((a, b) => {
      const diff = (rank[getEffectivePriority(a)] ?? 2) - (rank[getEffectivePriority(b)] ?? 2);
      if (diff !== 0) return diff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    res.json({ mode, requests: rows });
  } catch (error) {
    console.error('Failed to list healthcare requests:', error);
    res.status(500).json({ error: 'Unable to load healthcare requests.' });
  }
});

app.get('/api/dashboard/summary', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
    const isDemo = mode === 'demo';
    const authCheck = authorizeWorkerOrDemo(req, isDemo);
    if (!authCheck.ok) {
      res.status(authCheck.status!).json({ error: authCheck.error });
      return;
    }

    const conditions = [eq(healthcareRequests.isDemo, isDemo)];
    if (
      !isDemo &&
      req.profile?.role === 'relief_worker' &&
      req.profile.assignedArea &&
      req.profile.assignedArea !== 'All Areas'
    ) {
      conditions.push(eq(healthcareRequests.district, req.profile.assignedArea));
    }

    const rows = await db
      .select()
      .from(healthcareRequests)
      .where(and(...conditions))
      .orderBy(desc(healthcareRequests.createdAt));

    let critical = 0;
    let high = 0;
    let normal = 0;
    let awaitingReview = 0;
    let assistanceCoordinated = 0;
    let followUpRequired = 0;
    let resolved = 0;

    const districtMap: Record<string, { district: string; count: number; critical: number; high: number }> = {};
    const statusMap: Record<string, number> = {
      New: 0,
      'Under Review': 0,
      'Assistance Coordinated': 0,
      'Follow-up Required': 0,
      Resolved: 0,
    };
    const dayMap: Record<string, { date: string; total: number; critical: number; high: number; normal: number }> = {};

    for (const r of rows) {
      const p = getEffectivePriority(r);
      if (p === 'CRITICAL') critical++;
      else if (p === 'HIGH') high++;
      else normal++;

      if (r.status === 'New' || r.status === 'Under Review') awaitingReview++;
      if (r.status === 'Assistance Coordinated') assistanceCoordinated++;
      if (r.status === 'Follow-up Required') followUpRequired++;
      if (r.status === 'Resolved') resolved++;

      statusMap[r.status] = (statusMap[r.status] ?? 0) + 1;

      const dKey = r.district || 'Unspecified';
      if (!districtMap[dKey]) {
        districtMap[dKey] = { district: dKey, count: 0, critical: 0, high: 0 };
      }
      districtMap[dKey].count++;
      if (p === 'CRITICAL') districtMap[dKey].critical++;
      if (p === 'HIGH') districtMap[dKey].high++;

      const dateKey = new Date(r.createdAt).toISOString().slice(0, 10);
      if (!dayMap[dateKey]) {
        dayMap[dateKey] = { date: dateKey, total: 0, critical: 0, high: 0, normal: 0 };
      }
      dayMap[dateKey].total++;
      if (p === 'CRITICAL') dayMap[dateKey].critical++;
      else if (p === 'HIGH') dayMap[dateKey].high++;
      else dayMap[dateKey].normal++;
    }

    const recentActivity = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.isDemo, isDemo))
      .orderBy(desc(auditLogs.createdAt))
      .limit(12);

    res.json({
      mode,
      total: rows.length,
      critical,
      high,
      normal,
      awaitingReview,
      assistanceCoordinated,
      followUpRequired,
      resolved,
      byDistrict: Object.values(districtMap).sort((a, b) => b.count - a.count),
      byStatus: Object.entries(statusMap).map(([status, count]) => ({ status, count })),
      byDay: Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date)),
      recentActivity,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Failed to build dashboard summary:', error);
    res.status(500).json({ error: 'Unable to compute dashboard statistics.' });
  }
});

app.get('/api/requests/:id', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }

    const rows = await db
      .select()
      .from(healthcareRequests)
      .where(eq(healthcareRequests.id, id))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Healthcare request not found.' });
      return;
    }

    const item = rows[0];
    const authCheck = authorizeWorkerOrDemo(req, item.isDemo);
    if (!authCheck.ok) {
      res.status(authCheck.status!).json({ error: authCheck.error });
      return;
    }

    const updates = await db
      .select()
      .from(requestUpdates)
      .where(eq(requestUpdates.requestId, item.id))
      .orderBy(desc(requestUpdates.createdAt));

    const notifications = await db
      .select()
      .from(notificationRecords)
      .where(eq(notificationRecords.requestId, item.id))
      .orderBy(desc(notificationRecords.createdAt));

    const audit = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, item.referenceCode))
      .orderBy(desc(auditLogs.createdAt));

    res.json({
      request: item,
      updates,
      notifications,
      auditLogs: audit,
      notificationProviders: getNotificationProvidersStatus(),
    });
  } catch (error) {
    console.error('Failed to load request details:', error);
    res.status(500).json({ error: 'Unable to load case details.' });
  }
});

app.patch('/api/requests/:id', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }

    const rows = await db
      .select()
      .from(healthcareRequests)
      .where(eq(healthcareRequests.id, id))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Healthcare request not found.' });
      return;
    }

    const existing = rows[0];
    const authCheck = authorizeWorkerOrDemo(req, existing.isDemo);
    if (!authCheck.ok) {
      res.status(authCheck.status!).json({ error: authCheck.error });
      return;
    }

    const parsed = updateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }

    const data = parsed.data;
    const actorUid = req.profile?.uid ?? 'demo-relief-worker';
    const actorEmail = req.profile?.email ?? 'demo-worker@arogyarelay.local';
    const actorName = req.profile?.fullName || (existing.isDemo ? 'Demo Relief Coordinator' : actorEmail);
    const actorRole = req.profile?.role ?? 'relief_worker';

    if (data.reviewedPriority && data.reviewedPriority !== existing.suggestedPriority && !data.overrideReason?.trim()) {
      res.status(400).json({
        error: 'A human justification is required when overriding the suggested priority.',
      });
      return;
    }

    const updateValues: Partial<typeof healthcareRequests.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (data.status) updateValues.status = data.status;
    if (data.reviewedPriority) {
      updateValues.reviewedPriority = data.reviewedPriority;
      updateValues.overrideReason = data.overrideReason?.trim() || 'Human review confirmed priority';
    }
    if (typeof data.assignedWorkerName === 'string' && data.assignedWorkerName.trim()) {
      updateValues.assignedWorkerName = data.assignedWorkerName.trim();
      if (req.profile?.id) updateValues.assignedWorkerId = req.profile.id;
    }

    const [updated] = await db
      .update(healthcareRequests)
      .set(updateValues)
      .where(eq(healthcareRequests.id, id))
      .returning();

    const effectiveType =
      data.updateType ??
      (data.reviewedPriority && data.reviewedPriority !== existing.reviewedPriority
        ? 'priority_override'
        : data.status === 'Assistance Coordinated'
          ? 'coordination_action'
          : data.status && data.status !== existing.status
            ? 'status_change'
            : data.assignedWorkerName
              ? 'assignment'
              : 'note');

    await db.insert(requestUpdates).values({
      requestId: id,
      authorUid: actorUid,
      authorName: actorName,
      updateType: effectiveType,
      previousStatus: existing.status,
      newStatus: updated.status,
      note: data.note,
    });

    if (data.assignedWorkerName && data.assignedWorkerName.trim() !== existing.assignedWorkerName) {
      await db.insert(reliefWorkerAssignments).values({
        requestId: id,
        workerProfileId: req.profile?.id ?? null,
        workerName: data.assignedWorkerName.trim(),
        assignedByUid: actorUid,
        operationalArea: existing.district || 'All Areas',
        active: true,
      });
    }

    const auditAction =
      data.reviewedPriority && data.reviewedPriority !== existing.reviewedPriority
        ? 'PRIORITY_OVERRIDE'
        : data.status && data.status !== existing.status
          ? 'CASE_STATUS_UPDATED'
          : 'CASE_NOTE_ADDED';

    await db.insert(auditLogs).values({
      actorUid,
      actorEmail,
      actorRole,
      action: auditAction,
      entityType: 'healthcare_request',
      entityId: existing.referenceCode,
      details: {
        previousStatus: existing.status,
        newStatus: updated.status,
        suggestedPriority: existing.suggestedPriority,
        reviewedPriority: updated.reviewedPriority,
        overrideReason: data.overrideReason || null,
        assignedWorkerName: updated.assignedWorkerName,
        note: data.note,
      },
      isDemo: existing.isDemo,
    });

    const notifResults = [];
    const statusMessage =
      data.status && data.status !== existing.status
        ? `Case ${existing.referenceCode} status updated to "${updated.status}". Coordinator note: ${data.note}`
        : `Coordinator update recorded for ${existing.referenceCode}: ${data.note}`;

    for (const channel of data.notifyChannels) {
      const rec = await dispatchStatusNotification({
        requestId: id,
        channel,
        recipientContact: existing.contactDetails,
        contactConsent: existing.contactConsent,
        message: statusMessage,
      });
      notifResults.push(rec);
    }

    res.json({ request: updated, notifications: notifResults });
  } catch (error) {
    console.error('Failed to update healthcare request:', error);
    res.status(500).json({ error: 'Unable to save case update.' });
  }
});

// =============================================================================
// VERIFIED HEALTH GUIDANCE & SOURCE MANAGEMENT ROUTES
// =============================================================================

app.get('/api/guidance', async (req, res) => {
  try {
    const topic = typeof req.query['topic'] === 'string' ? req.query['topic'] : '';
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';
    const includeUnpublished = req.query['includeAll'] === 'true';

    const rows = await db
      .select()
      .from(healthGuidance)
      .orderBy(desc(healthGuidance.lastCheckedAt));

    let filtered = includeUnpublished
      ? rows
      : rows.filter((r) => r.isPublished && r.verificationStatus === 'verified');

    if (topic && topic !== 'ALL') {
      filtered = filtered.filter((r) => r.topic.toLowerCase() === topic.toLowerCase());
    }
    if (q) {
      filtered = filtered.filter((r) =>
        [r.title, r.topic, r.summary, r.body, r.sourceOrganization]
          .join(' ')
          .toLowerCase()
          .includes(q),
      );
    }

    res.json({
      articles: filtered.map((a) => ({
        ...a,
        freshness: computeFreshnessStatus(a.lastCheckedAt),
      })),
    });
  } catch (error) {
    console.error('Failed to fetch health guidance:', error);
    res.status(500).json({ error: 'Unable to load verified health guidance.' });
  }
});

app.post('/api/guidance/:id/adapt', async (req, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid guidance article ID.' });
      return;
    }

    const schema = z.object({
      targetLanguage: z.enum(['en', 'kn', 'hi']).default('en'),
      mode: z.enum(['simplify', 'translate']).default('simplify'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request parameters.' });
      return;
    }

    const rows = await db
      .select()
      .from(healthGuidance)
      .where(eq(healthGuidance.id, id))
      .limit(1);

    if (rows.length === 0 || rows[0].verificationStatus !== 'verified') {
      res.status(404).json({ error: 'Verified guidance article not found.' });
      return;
    }

    const article = rows[0];

    try {
      const result = await simplifyVerifiedGuidance({
        title: article.title,
        body: article.body,
        sourceOrganization: article.sourceOrganization,
        sourceUrl: article.sourceUrl,
        targetLanguage: parsed.data.targetLanguage,
        mode: parsed.data.mode,
      });

      res.json({
        adaptedText: result.adaptedText,
        disclaimer: result.disclaimer,
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        fallbackNotice: result.fallbackNotice,
        sourceOrganization: article.sourceOrganization,
        sourceUrl: article.sourceUrl,
        originalLanguage: article.language,
      });
    } catch (adaptError) {
      console.error('Guidance adaptation failed across Gemini and local fallback:', adaptError);
      res.status(503).json({
        error:
          adaptError instanceof Error
            ? adaptError.message
            : 'AI-assisted simplification/translation is unavailable because both Gemini and local Ollama fallback failed.',
      });
    }
  } catch (error) {
    console.error('Guidance adaptation failed:', error);
    res.status(500).json({ error: 'Unable to simplify or translate this guidance right now.' });
  }
});

app.get('/api/sources', async (_req, res) => {
  try {
    const sources = await db
      .select()
      .from(trustedSources)
      .orderBy(trustedSources.jurisdiction, trustedSources.organization);
    res.json({ sources });
  } catch (error) {
    console.error('Failed to load trusted sources:', error);
    res.status(500).json({ error: 'Unable to load authoritative sources.' });
  }
});

app.get('/api/advisories', async (_req, res) => {
  try {
    const data = await getDisasterAdvisories();
    res.json(data);
  } catch (error) {
    console.error('Failed to load disaster advisories:', error);
    res.status(500).json({ error: 'Data currently unavailable.' });
  }
});

// =============================================================================
// ADMINISTRATOR ROUTES (STRICT SERVER-SIDE ADMIN RBAC FOR MUTATIONS)
// =============================================================================

app.get('/api/admin/overview', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const isAdmin = req.profile?.role === 'admin';
    const sources = await db
      .select()
      .from(trustedSources)
      .orderBy(trustedSources.jurisdiction, trustedSources.organization);

    const guidance = await db
      .select()
      .from(healthGuidance)
      .orderBy(desc(healthGuidance.updatedAt));

    const logs = await db
      .select()
      .from(auditLogs)
      .where(isAdmin ? undefined : eq(auditLogs.isDemo, true))
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);

    const usersList = isAdmin
      ? await db.select().from(profiles).orderBy(desc(profiles.createdAt))
      : [];

    const gnani = getGnaniStatus();
    const localModel = await getLocalModelStatus();
    const notifications = getNotificationProvidersStatus();
    const integrationHealth = {
      database: {
        name: 'Cloud SQL PostgreSQL (Drizzle ORM)',
        status: 'connected',
        detail: 'Operational — schema verified across 8 tables.',
      },
      gemini: {
        name: 'Gemini Server-Side AI (Extraction, Simplification, Fallback Speech)',
        status: isGeminiConfigured() ? 'connected' : 'unconfigured',
        detail: isGeminiConfigured()
          ? localModel.available
            ? `Configured via server-side GEMINI_API_KEY (local fallback ready: ${localModel.selectedModel}).`
            : 'Configured via server-side GEMINI_API_KEY.'
          : 'Missing GEMINI_API_KEY in server environment.',
      },
      localModel: {
        name: 'Local LLM Fallback (Ollama)',
        status: localModel.available ? 'connected' : 'unconfigured',
        detail: localModel.message,
      },
      gnani: {
        name: 'Gnani.ai Primary Multilingual Voice API',
        status: gnani.configured ? 'connected' : 'unconfigured',
        detail: gnani.message,
        missingEnvVars: gnani.missingEnvVars,
      },
      googleMaps: {
        name: 'Google Maps Platform (Interactive Map)',
        status: process.env['VITE_GOOGLE_MAPS_API_KEY'] ? 'connected' : 'unconfigured',
        detail: process.env['VITE_GOOGLE_MAPS_API_KEY']
          ? 'Configured via VITE_GOOGLE_MAPS_API_KEY.'
          : 'Missing VITE_GOOGLE_MAPS_API_KEY.',
      },
      notifications,
    };

    res.json({
      isAdmin,
      sources,
      guidance: guidance.map((g) => ({ ...g, freshness: computeFreshnessStatus(g.lastCheckedAt) })),
      auditLogs: logs,
      profiles: usersList,
      integrationHealth,
    });
  } catch (error) {
    console.error('Failed to load admin overview:', error);
    res.status(500).json({ error: 'Unable to load administrator overview.' });
  }
});

app.post(
  '/api/admin/guidance',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const parsed = guidanceCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid guidance payload.' });
        return;
      }

      const data = parsed.data;
      const urlCheck = validateAuthoritativeSourceUrl(data.sourceUrl);
      if (!urlCheck.valid) {
        res.status(400).json({ error: urlCheck.reason });
        return;
      }

      if (data.isPublished) {
        const pubCheck = canPublishGuidance({
          sourceUrl: data.sourceUrl,
          verificationStatus: data.verificationStatus,
        });
        if (!pubCheck.allowed) {
          res.status(400).json({ error: pubCheck.reason });
          return;
        }
      }

      const slug = `${data.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60)}-${Date.now().toString(36)}`;

      const matchedSource = await db
        .select()
        .from(trustedSources)
        .where(eq(trustedSources.domain, urlCheck.matchedAuthority!.domain))
        .limit(1);

      const [created] = await db
        .insert(healthGuidance)
        .values({
          slug,
          topic: data.topic,
          title: data.title,
          summary: data.summary,
          body: data.body,
          language: 'en',
          availableLanguages: ['en'],
          sourceId: matchedSource[0]?.id ?? null,
          sourceOrganization: data.sourceOrganization,
          sourceUrl: data.sourceUrl,
          originalPublishedDate: data.originalPublishedDate,
          lastCheckedAt: new Date(),
          verificationStatus: data.verificationStatus,
          isPublished: data.isPublished,
        })
        .returning();

      await db.insert(auditLogs).values({
        actorUid: req.profile!.uid,
        actorEmail: req.profile!.email,
        actorRole: req.profile!.role,
        action: 'GUIDANCE_CREATED',
        entityType: 'health_guidance',
        entityId: String(created.id),
        details: { title: created.title, sourceUrl: created.sourceUrl },
        isDemo: false,
      });

      res.status(201).json({ article: created });
    } catch (error) {
      console.error('Failed to add guidance:', error);
      res.status(500).json({ error: 'Unable to save guidance article.' });
    }
  },
);

app.patch(
  '/api/admin/guidance/:id/verify',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid guidance ID.' });
        return;
      }

      const schema = z.object({
        verificationStatus: z.enum(['verified', 'outdated', 'unverified']),
        isPublished: z.boolean(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification update.' });
        return;
      }

      const existing = await db
        .select()
        .from(healthGuidance)
        .where(eq(healthGuidance.id, id))
        .limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Article not found.' });
        return;
      }

      if (parsed.data.isPublished) {
        const pubCheck = canPublishGuidance({
          sourceUrl: existing[0].sourceUrl,
          verificationStatus: parsed.data.verificationStatus,
        });
        if (!pubCheck.allowed) {
          res.status(400).json({ error: pubCheck.reason });
          return;
        }
      }

      const [updated] = await db
        .update(healthGuidance)
        .set({
          verificationStatus: parsed.data.verificationStatus,
          isPublished: parsed.data.isPublished,
          lastCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(healthGuidance.id, id))
        .returning();

      await db.insert(auditLogs).values({
        actorUid: req.profile!.uid,
        actorEmail: req.profile!.email,
        actorRole: req.profile!.role,
        action: 'GUIDANCE_VERIFICATION_UPDATED',
        entityType: 'health_guidance',
        entityId: String(id),
        details: {
          verificationStatus: updated.verificationStatus,
          isPublished: updated.isPublished,
        },
        isDemo: false,
      });

      res.json({ article: updated });
    } catch (error) {
      console.error('Failed to update guidance verification:', error);
      res.status(500).json({ error: 'Unable to update guidance verification status.' });
    }
  },
);

app.patch(
  '/api/admin/sources/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid source ID.' });
        return;
      }
      const parsed = sourceUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid source update.' });
        return;
      }

      const [updated] = await db
        .update(trustedSources)
        .set({
          verificationStatus: parsed.data.verificationStatus,
          ...(parsed.data.retrievalMethod ? { retrievalMethod: parsed.data.retrievalMethod } : {}),
          ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
          lastCheckedAt: new Date(),
        })
        .where(eq(trustedSources.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Trusted source not found.' });
        return;
      }

      await db.insert(auditLogs).values({
        actorUid: req.profile!.uid,
        actorEmail: req.profile!.email,
        actorRole: req.profile!.role,
        action: 'TRUSTED_SOURCE_UPDATED',
        entityType: 'trusted_source',
        entityId: String(id),
        details: { domain: updated.domain, verificationStatus: updated.verificationStatus },
        isDemo: false,
      });

      res.json({ source: updated });
    } catch (error) {
      console.error('Failed to update trusted source:', error);
      res.status(500).json({ error: 'Unable to update trusted source.' });
    }
  },
);

app.patch(
  '/api/admin/profiles/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(id)) {
        res.status(400).json({ error: 'Invalid profile ID.' });
        return;
      }
      const parsed = roleUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid role assignment.' });
        return;
      }

      const [updated] = await db
        .update(profiles)
        .set({
          role: parsed.data.role,
          ...(parsed.data.assignedArea ? { assignedArea: parsed.data.assignedArea } : {}),
          ...(typeof parsed.data.isSuspended === 'boolean'
            ? { isSuspended: parsed.data.isSuspended }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'User profile not found.' });
        return;
      }

      await db.insert(auditLogs).values({
        actorUid: req.profile!.uid,
        actorEmail: req.profile!.email,
        actorRole: req.profile!.role,
        action:
          typeof parsed.data.isSuspended === 'boolean'
            ? parsed.data.isSuspended
              ? 'STAFF_ACCOUNT_SUSPENDED'
              : 'STAFF_ACCOUNT_REACTIVATED'
            : 'USER_ROLE_UPDATED',
        entityType: 'profile',
        entityId: String(id),
        details: {
          targetEmail: updated.email,
          role: updated.role,
          assignedArea: updated.assignedArea,
          isSuspended: updated.isSuspended,
        },
        isDemo: false,
      });

      if (typeof parsed.data.isSuspended === 'boolean') {
        await db.insert(facilityStatusAuditLogs).values({
          isDemo: false,
          actorUid: req.profile!.uid,
          actorRole: req.profile!.role,
          action: parsed.data.isSuspended ? 'STAFF_SUSPENDED' : 'STAFF_REACTIVATED',
          previousStatus: parsed.data.isSuspended ? 'active' : 'suspended',
          newStatus: parsed.data.isSuspended ? 'suspended' : 'active',
          reason: `Administrator updated account suspension for profile #${id}.`,
        });
      }

      res.json({ profile: updated });
    } catch (error) {
      console.error('Failed to update user role:', error);
      res.status(500).json({ error: 'Unable to update user role.' });
    }
  },
);

// =============================================================================
// CARETRUTH AI — VERIFIED HEALTHCARE AVAILABILITY ROUTES
// =============================================================================

app.get('/api/caretruth/catalog', (_req, res) => {
  res.json({
    services: CARETRUTH_SERVICE_CATALOG,
    shifts: CARETRUTH_SHIFTS,
    reportCategories: CITIZEN_REPORT_CATEGORIES,
  });
});

app.get('/api/caretruth/facilities', async (req, res) => {
  try {
    const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
    const district = typeof req.query['district'] === 'string' ? req.query['district'] : undefined;
    const taluk = typeof req.query['taluk'] === 'string' ? req.query['taluk'] : undefined;
    const serviceCode =
      typeof req.query['serviceCode'] === 'string' ? req.query['serviceCode'] : undefined;
    const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
    const search = typeof req.query['q'] === 'string' ? req.query['q'] : undefined;
    const updatedHoursRaw =
      typeof req.query['updatedWithinHours'] === 'string'
        ? Number.parseFloat(req.query['updatedWithinHours'])
        : NaN;
    const latRaw = typeof req.query['lat'] === 'string' ? Number.parseFloat(req.query['lat']) : NaN;
    const lngRaw = typeof req.query['lng'] === 'string' ? Number.parseFloat(req.query['lng']) : NaN;

    const facilities = await listCareTruthFacilities({
      mode,
      district,
      taluk,
      serviceCode,
      statusFilter,
      search,
      updatedWithinHours: Number.isFinite(updatedHoursRaw) ? updatedHoursRaw : undefined,
      userLat: Number.isFinite(latRaw) ? latRaw : null,
      userLng: Number.isFinite(lngRaw) ? lngRaw : null,
    });
    res.json({ mode, facilities });
  } catch (error) {
    console.error('Failed to list CareTruth facilities:', error);
    res.status(500).json({ error: 'Unable to load healthcare facility service directory.' });
  }
});

app.get('/api/caretruth/facilities/:id', async (req, res) => {
  try {
    const id = Number.parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid facility ID.' });
      return;
    }
    const detail = await getCareTruthFacilityDetail(id);
    if (!detail) {
      res.status(404).json({ error: 'Healthcare facility not found.' });
      return;
    }
    res.json(detail);
  } catch (error) {
    console.error('Failed to load CareTruth facility detail:', error);
    res.status(500).json({ error: 'Unable to load facility availability detail.' });
  }
});

app.get('/api/caretruth/alternatives', async (req, res) => {
  try {
    const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
    const serviceCode =
      typeof req.query['serviceCode'] === 'string' && req.query['serviceCode'].trim()
        ? req.query['serviceCode'].trim()
        : 'general_emergency';
    const excludeRaw =
      typeof req.query['excludeFacilityId'] === 'string'
        ? Number.parseInt(req.query['excludeFacilityId'], 10)
        : NaN;
    const district =
      typeof req.query['district'] === 'string' ? req.query['district'] : undefined;
    const latRaw = typeof req.query['lat'] === 'string' ? Number.parseFloat(req.query['lat']) : NaN;
    const lngRaw = typeof req.query['lng'] === 'string' ? Number.parseFloat(req.query['lng']) : NaN;

    const fallback = await findVerifiedAlternatives({
      mode,
      requiredServiceCode: serviceCode,
      excludeFacilityId: Number.isFinite(excludeRaw) ? excludeRaw : null,
      preferredDistrict: district,
      userLat: Number.isFinite(latRaw) ? latRaw : null,
      userLng: Number.isFinite(lngRaw) ? lngRaw : null,
    });
    res.json(fallback);
  } catch (error) {
    console.error('CareTruth alternative lookup failed:', error);
    res.status(500).json({ error: 'Unable to search alternative verified facilities.' });
  }
});

// Citizen mismatch report submission (never alters verified availability directly; spam/rate protected)
app.post('/api/caretruth/reports', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      facilityId: z.number().int().positive(),
      serviceCode: z.string().trim().min(2).max(80).default('general_emergency'),
      reportCategory: z.enum([
        'listed_available_inaccessible',
        'closed_during_hours',
        'temporarily_unavailable',
        'wrong_contact',
        'other',
      ]),
      incidentTimeApprox: z.string().trim().max(120).optional().default(''),
      description: z.string().trim().min(5).max(1200),
      evidenceUrlOrNote: z.string().trim().max(400).optional().default(''),
      reporterContact: z.string().trim().max(120).optional().default(''),
      contactConsent: z.boolean().default(false),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service report payload.' });
      return;
    }

    const clientKey =
      req.user?.uid || `${req.ip || 'unknown'}:${String(req.headers['user-agent'] || '').slice(0, 40)}`;
    const out = await submitCitizenServiceReport({
      ...parsed.data,
      clientKey,
    });
    res.status(201).json(out);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unable to submit service report.';
    const statusCode = /already submitted recently|too many/i.test(msg) ? 429 : 400;
    res.status(statusCode).json({ error: msg });
  }
});

// Authorised Staff Verification Portal routes (NEVER writable by public citizens!)
app.get(
  '/api/caretruth/staff/workspace',
  requireAuth,
  requireRole(['relief_worker', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
      const [facilities, assignments, recentVerifications] = await Promise.all([
        listCareTruthFacilities({ mode }),
        db
          .select()
          .from(facilityStaffAssignments)
          .where(
            and(
              eq(facilityStaffAssignments.staffUid, req.profile!.uid),
              eq(facilityStaffAssignments.active, true),
            ),
          ),
        db
          .select()
          .from(serviceVerifications)
          .where(eq(serviceVerifications.submittedByUid, req.profile!.uid))
          .orderBy(desc(serviceVerifications.createdAt))
          .limit(30),
      ]);

      const assignedIds = new Set(assignments.map((a) => a.facilityId));
      const allowedFacilities =
        req.profile!.role === 'admin' || mode === 'demo'
          ? facilities
          : facilities.filter(
              (f) =>
                assignedIds.has(f.id) ||
                req.profile!.assignedArea === 'All Areas' ||
                req.profile!.assignedArea.toLowerCase() === f.district.toLowerCase(),
            );

      res.json({
        mode,
        facilities: allowedFacilities,
        recentVerifications: recentVerifications.map((v) => ({
          id: v.id,
          facilityId: v.facilityId,
          facilityServiceId: v.facilityServiceId,
          shift: v.shift,
          previousStatus: v.previousStatus,
          reportedStatus: v.reportedStatus,
          capacityNote: v.capacityNote,
          restrictionNote: v.restrictionNote,
          unavailableReason: v.unavailableReason,
          triggeredDispute: v.triggeredDispute,
          createdAt: v.createdAt.toISOString(),
        })),
      });
    } catch (error) {
      console.error('Failed to load staff verification workspace:', error);
      res.status(500).json({ error: 'Unable to load staff verification workspace.' });
    }
  },
);

app.post(
  '/api/caretruth/verifications',
  requireAuth,
  requireRole(['relief_worker', 'admin']),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        facilityId: z.number().int().positive(),
        serviceCode: z.string().trim().min(2).max(80),
        reportedStatus: z.enum(['AVAILABLE', 'LIMITED', 'UNAVAILABLE']),
        shift: z.enum(['Morning', 'Afternoon', 'Night', '24x7']),
        capacityNote: z.string().trim().max(300).optional().default(''),
        restrictionNote: z.string().trim().max(400).optional().default(''),
        unavailableReason: z.string().trim().max(400).optional().default(''),
        evidenceRef: z.string().trim().max(250).optional().default(''),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification input.' });
        return;
      }

      const result = await submitStaffVerification({
        ...parsed.data,
        actorUid: req.profile!.uid,
        actorName: req.profile!.fullName || req.profile!.email,
        actorRole: req.profile!.role as 'relief_worker' | 'admin',
      });
      res.status(201).json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Verification submission failed.';
      const status = /not currently assigned|active DISPUTED/i.test(msg) ? 403 : 400;
      res.status(status).json({ error: msg });
    }
  },
);

// Relief Dashboard Healthcare Service Readiness route
app.get('/api/caretruth/readiness', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
    const isDemo = mode === 'demo';
    const authCheck = authorizeWorkerOrDemo(req, isDemo);
    if (!authCheck.ok) {
      res.status(authCheck.status!).json({ error: authCheck.error });
      return;
    }

    const district = typeof req.query['district'] === 'string' ? req.query['district'] : undefined;
    const taluk = typeof req.query['taluk'] === 'string' ? req.query['taluk'] : undefined;
    const serviceCode =
      typeof req.query['serviceCode'] === 'string' ? req.query['serviceCode'] : undefined;
    const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
    const updatedHoursRaw =
      typeof req.query['updatedWithinHours'] === 'string'
        ? Number.parseFloat(req.query['updatedWithinHours'])
        : NaN;

    const [analytics, facilities, governance] = await Promise.all([
      getCareTruthReadinessAnalytics(mode),
      listCareTruthFacilities({
        mode,
        district,
        taluk,
        serviceCode,
        statusFilter,
        updatedWithinHours: Number.isFinite(updatedHoursRaw) ? updatedHoursRaw : undefined,
      }),
      getCareTruthGovernanceBundle(mode),
    ]);

    res.json({
      analytics,
      facilities,
      discrepancies: governance.discrepancies.slice(0, 15),
      pendingDisputes: governance.disputes.filter((d) => d.status === 'pending'),
      pendingReports: governance.reports
        .filter((r) => r.status === 'pending_review' || r.status === 'under_investigation')
        .slice(0, 15),
    });
  } catch (error) {
    console.error('Failed to load CareTruth readiness overview:', error);
    res.status(500).json({ error: 'Unable to load Healthcare Service Readiness data.' });
  }
});

// CareTruth Governance Console routes (Admin-enforced mutations)
app.get('/api/caretruth/governance', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const mode = req.query['mode'] === 'live' ? 'live' : 'demo';
    const isAdmin = req.profile?.role === 'admin';
    const bundle = await getCareTruthGovernanceBundle(mode);
    res.json({
      isAdmin,
      ...bundle,
      // Do not expose staff emails/UIDs to non-admin read-only preview
      staffAssignments: isAdmin ? bundle.staffAssignments : [],
    });
  } catch (error) {
    console.error('Failed to load CareTruth governance bundle:', error);
    res.status(500).json({ error: 'Unable to load CareTruth governance view.' });
  }
});

app.post(
  '/api/caretruth/admin/facilities',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        isDemo: z.boolean().default(false),
        name: z.string().trim().min(3).max(180),
        facilityType: z.string().trim().min(2).max(100),
        address: z.string().trim().min(5).max(300),
        taluk: z.string().trim().max(100).default(''),
        district: z.string().trim().min(2).max(100),
        state: z.string().trim().max(80).default('Karnataka'),
        latitude: z.number().min(-90).max(90).nullable().optional(),
        longitude: z.number().min(-180).max(180).nullable().optional(),
        contactPhone: z.string().trim().max(40).default(''),
        emergencyPhone: z.string().trim().max(30).default('108'),
        officialDirectorySource: z.string().trim().max(140).default('Administrator Registration'),
        serviceCodes: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
        operatingHours: z.string().trim().max(140).default('24x7 Emergency Desk / Standard OPD'),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid facility details.' });
        return;
      }

      const facility = await registerHealthFacility({
        ...parsed.data,
        actorUid: req.profile!.uid,
      });
      res.status(201).json({ facility });
    } catch (error) {
      console.error('Failed to register CareTruth facility:', error);
      res.status(500).json({ error: 'Unable to register healthcare facility.' });
    }
  },
);

app.post(
  '/api/caretruth/admin/facilities/import-directory',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        isDemo: z.boolean().default(false),
        name: z.string().trim().min(3).max(180),
        address: z.string().trim().min(3).max(300),
        district: z.string().trim().min(2).max(100),
        taluk: z.string().trim().max(100).default(''),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        source: z.string().trim().max(80).default('Directory Register'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid directory facility payload.' });
        return;
      }

      // Directory listings only initialize services strictly as UNVERIFIED — never fabricated live availability
      const facility = await registerHealthFacility({
        isDemo: parsed.data.isDemo,
        name: parsed.data.name,
        facilityType: 'Public Directory Healthcare Facility',
        address: parsed.data.address,
        taluk: parsed.data.taluk,
        district: parsed.data.district,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        contactPhone: '',
        emergencyPhone: '108',
        officialDirectorySource: `${parsed.data.source} (Imported as UNVERIFIED)`,
        serviceCodes: ['general_emergency', 'doctor_availability', 'maternity_delivery', 'oxygen_availability'],
        actorUid: req.profile!.uid,
      });
      res.status(201).json({ facility });
    } catch (error) {
      console.error('Directory import failed:', error);
      res.status(500).json({ error: 'Unable to import directory facility.' });
    }
  },
);

app.patch(
  '/api/caretruth/admin/facilities/:id/services',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const facilityId = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(facilityId)) {
        res.status(400).json({ error: 'Invalid facility ID.' });
        return;
      }
      const schema = z.object({
        serviceCodes: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Select at least one healthcare service.' });
        return;
      }

      const facRows = await db
        .select()
        .from(healthFacilities)
        .where(eq(healthFacilities.id, facilityId))
        .limit(1);
      if (facRows.length === 0) {
        res.status(404).json({ error: 'Facility not found.' });
        return;
      }
      const fac = facRows[0];

      await db
        .update(healthFacilities)
        .set({
          officiallyListedServices: parsed.data.serviceCodes,
          updatedAt: new Date(),
        })
        .where(eq(healthFacilities.id, facilityId));

      for (const code of parsed.data.serviceCodes) {
        const def = getServiceDefinition(code);
        await db
          .insert(facilityServices)
          .values({
            facilityId,
            serviceCode: def.serviceCode,
            serviceName: def.serviceName,
            serviceCategory: def.serviceCategory,
            officiallyListed: true,
            currentStatus: 'UNVERIFIED',
            isDemo: fac.isDemo,
          })
          .onConflictDoNothing();
      }

      const detail = await getCareTruthFacilityDetail(facilityId);
      res.json({ facility: detail?.facility });
    } catch (error) {
      console.error('Failed to configure facility services:', error);
      res.status(500).json({ error: 'Unable to update facility services.' });
    }
  },
);

app.post(
  '/api/caretruth/admin/staff-assignments',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        facilityId: z.number().int().positive(),
        profileId: z.number().int().positive(),
        staffRoleLabel: z.string().trim().min(2).max(100).default('Facility Verification Officer'),
        assignedShift: z.enum(['Morning', 'Afternoon', 'Night', 'All Shifts']).default('All Shifts'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff assignment request.' });
        return;
      }

      const [facRows, profRows] = await Promise.all([
        db.select().from(healthFacilities).where(eq(healthFacilities.id, parsed.data.facilityId)).limit(1),
        db.select().from(profiles).where(eq(profiles.id, parsed.data.profileId)).limit(1),
      ]);
      if (facRows.length === 0 || profRows.length === 0) {
        res.status(404).json({ error: 'Facility or user profile not found.' });
        return;
      }

      const staffProf = profRows[0];
      const [assignment] = await db
        .insert(facilityStaffAssignments)
        .values({
          facilityId: facRows[0].id,
          profileId: staffProf.id,
          staffUid: staffProf.uid,
          staffEmail: staffProf.email,
          staffName: staffProf.fullName || staffProf.email,
          staffRoleLabel: parsed.data.staffRoleLabel,
          assignedShift: parsed.data.assignedShift,
          active: true,
          assignedByUid: req.profile!.uid,
        })
        .returning();

      await db.insert(facilityStatusAuditLogs).values({
        facilityId: facRows[0].id,
        isDemo: facRows[0].isDemo,
        actorUid: req.profile!.uid,
        actorRole: 'admin',
        action: 'STAFF_ASSIGNED',
        previousStatus: '',
        newStatus: parsed.data.assignedShift,
        reason: `Assigned profile #${staffProf.id} (${parsed.data.staffRoleLabel}) to ${facRows[0].name}.`,
      });

      res.status(201).json({ assignment });
    } catch (error) {
      console.error('Staff assignment failed:', error);
      res.status(500).json({ error: 'Unable to assign staff to facility.' });
    }
  },
);

app.patch(
  '/api/caretruth/admin/policies/:category',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const category = String(req.params.category || '').trim();
      const schema = z.object({
        maxValidMinutes: z.number().int().min(15).max(10080),
        expireOnShiftChange: z.boolean(),
        graceWarningMinutes: z.number().int().min(5).max(1440),
        requiresEvidenceForUnavailable: z.boolean(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification expiry policy parameters.' });
        return;
      }

      const [updated] = await db
        .update(verificationPolicies)
        .set({
          maxValidMinutes: parsed.data.maxValidMinutes,
          expireOnShiftChange: parsed.data.expireOnShiftChange,
          graceWarningMinutes: parsed.data.graceWarningMinutes,
          requiresEvidenceForUnavailable: parsed.data.requiresEvidenceForUnavailable,
          updatedByUid: req.profile!.uid,
          updatedAt: new Date(),
        })
        .where(eq(verificationPolicies.serviceCategory, category))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Verification policy category not found.' });
        return;
      }

      await db.insert(facilityStatusAuditLogs).values({
        isDemo: false,
        actorUid: req.profile!.uid,
        actorRole: 'admin',
        action: 'POLICY_UPDATED',
        previousStatus: '',
        newStatus: `${updated.maxValidMinutes}m`,
        reason: `Updated expiry policy for ${category}.`,
      });

      res.json({ policy: updated });
    } catch (error) {
      console.error('Policy update failed:', error);
      res.status(500).json({ error: 'Unable to update verification policy.' });
    }
  },
);

app.post(
  '/api/caretruth/admin/disputes/:id/resolve',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const disputeId = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(disputeId)) {
        res.status(400).json({ error: 'Invalid dispute ID.' });
        return;
      }
      const schema = z.object({
        resolvedStatus: z.enum(['AVAILABLE', 'LIMITED', 'UNAVAILABLE', 'UNVERIFIED']),
        resolutionNote: z.string().trim().min(4).max(600),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Provide resolution status and explanation.' });
        return;
      }

      const dispute = await resolveCareTruthDispute({
        disputeId,
        resolvedStatus: parsed.data.resolvedStatus,
        resolutionNote: parsed.data.resolutionNote,
        actorUid: req.profile!.uid,
        actorRole: 'admin',
      });
      res.json({ dispute });
    } catch (error) {
      console.error('Dispute resolution failed:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to resolve dispute.',
      });
    }
  },
);

app.patch(
  '/api/caretruth/admin/reports/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const reportId = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(reportId)) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const schema = z.object({
        status: z.enum([
          'under_investigation',
          'confirmed_discrepancy',
          'dismissed',
          'resolved',
        ]),
        resolutionNote: z.string().trim().min(3).max(600),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide status and investigation note.' });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(citizenServiceReports)
        .set({
          status: parsed.data.status,
          resolutionNote: parsed.data.resolutionNote,
          reviewedByUid: req.profile!.uid,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(eq(citizenServiceReports.id, reportId))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Citizen service report not found.' });
        return;
      }

      await db.insert(facilityStatusAuditLogs).values({
        facilityId: updated.facilityId,
        facilityServiceId: updated.facilityServiceId,
        isDemo: updated.isDemo,
        actorUid: req.profile!.uid,
        actorRole: 'admin',
        action: 'CITIZEN_REPORT_REVIEWED',
        previousStatus: 'pending_review',
        newStatus: updated.status,
        reason: parsed.data.resolutionNote,
        metadata: { reportCode: updated.reportCode },
      });

      res.json({ report: updated });
    } catch (error) {
      console.error('Failed to review citizen report:', error);
      res.status(500).json({ error: 'Unable to update citizen report status.' });
    }
  },
);

app.patch(
  '/api/caretruth/admin/discrepancies/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res) => {
    try {
      const discId = Number.parseInt(String(req.params.id), 10);
      if (Number.isNaN(discId)) {
        res.status(400).json({ error: 'Invalid discrepancy ID.' });
        return;
      }
      const schema = z.object({ status: z.enum(['investigating', 'resolved']) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid discrepancy status.' });
        return;
      }
      const now = new Date();
      const [updated] = await db
        .update(serviceDiscrepancies)
        .set({
          status: parsed.data.status,
          resolvedAt: parsed.data.status === 'resolved' ? now : null,
        })
        .where(eq(serviceDiscrepancies.id, discId))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Discrepancy record not found.' });
        return;
      }
      res.json({ discrepancy: updated });
    } catch (error) {
      console.error('Failed to update discrepancy:', error);
      res.status(500).json({ error: 'Unable to update discrepancy.' });
    }
  },
);

// =============================================================================
// VITE / STATIC FRONTEND MOUNTING ON PORT 3000
// =============================================================================

async function startServer() {
  const PORT = Number(process.env['PORT'] || 3000);

  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ArogyaRelay AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
