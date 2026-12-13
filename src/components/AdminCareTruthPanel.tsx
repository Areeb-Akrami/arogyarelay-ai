import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  Lock,
  Plus,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/firebase';
import { CARETRUTH_SERVICE_CATALOG, CARETRUTH_SHIFTS } from '../lib/careTruthConstants';
import { CareTruthStatusBadge } from './CareTruthBadge';
import type {
  AppMode,
  CareTruthCitizenReportRecord,
  CareTruthDiscrepancyRecord,
  CareTruthDisputeRecord,
  CareTruthFacilityView,
  CareTruthPolicyRecord,
  CareTruthReadinessAnalytics,
  NearbyFacility,
  UserProfile,
} from '../types';

interface AdminCareTruthPanelProps {
  profile: UserProfile | null;
  onSignIn: () => void;
}

interface GovernanceResponse {
  isAdmin: boolean;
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
}

export function AdminCareTruthPanel({ profile, onSignIn }: AdminCareTruthPanelProps) {
  const [mode, setMode] = useState<AppMode>('demo');
  const [gov, setGov] = useState<GovernanceResponse | null>(null);
  const [profilesList, setProfilesList] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Register Facility Form
  const [showRegister, setShowRegister] = useState(false);
  const [newFac, setNewFac] = useState({
    name: '',
    facilityType: 'Government District Hospital',
    address: '',
    taluk: '',
    district: 'Uttara Kannada',
    contactPhone: '',
    emergencyPhone: '108',
    officialDirectorySource: 'Official District Health Directory',
    serviceCodes: [
      'general_emergency',
      'maternity_delivery',
      'oxygen_availability',
      'doctor_availability',
      'essential_medicines',
    ],
  });

  // Real Directory Import (initializes strictly as UNVERIFIED!)
  const [dirQuery, setDirQuery] = useState('');
  const [dirResults, setDirResults] = useState<NearbyFacility[]>([]);
  const [dirSearching, setDirSearching] = useState(false);

  // Staff assignment
  const [assignForm, setAssignForm] = useState({
    facilityId: 0,
    profileId: 0,
    staffRoleLabel: 'Duty Verification Officer',
    assignedShift: 'All Shifts' as 'Morning' | 'Afternoon' | 'Night' | 'All Shifts',
  });

  // Dispute / Report actions
  const [resolutionNotes, setResolutionNotes] = useState<Record<number, string>>({});
  const [reportNotes, setReportNotes] = useState<Record<number, string>>({});

  async function loadGovernance() {
    setLoading(true);
    setError(null);
    try {
      const [govResp, adminResp] = await Promise.all([
        optionalAuthFetch(`/api/caretruth/governance?mode=${mode}`),
        optionalAuthFetch('/api/admin/overview'),
      ]);
      const govJson = await govResp.json();
      if (!govResp.ok) throw new Error(govJson.error || 'Could not load CareTruth governance.');
      setGov(govJson);

      if (adminResp.ok) {
        const adminJson = await adminResp.json();
        setProfilesList(adminJson.profiles || []);
        if (govJson.facilities?.length > 0 && !assignForm.facilityId) {
          setAssignForm((f) => ({ ...f, facilityId: govJson.facilities[0].id }));
        }
        if (adminJson.profiles?.length > 0 && !assignForm.profileId) {
          setAssignForm((f) => ({ ...f, profileId: adminJson.profiles[0].id }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load CareTruth governance.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadGovernance();
  }, [mode, profile?.uid, profile?.role]);

  const isAdmin = Boolean(gov?.isAdmin);

  async function handleRegisterFacility(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const resp = await authFetch('/api/caretruth/admin/facilities', {
        method: 'POST',
        body: JSON.stringify({
          isDemo: mode === 'demo',
          ...newFac,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Registration failed.');
      setFeedback(
        `Registered "${data.facility.name}" (${data.facility.facilityCode}). All services initialized as UNVERIFIED awaiting staff verification.`,
      );
      setShowRegister(false);
      setNewFac((p) => ({ ...p, name: '', address: '', taluk: '', contactPhone: '' }));
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not register facility.');
    }
  }

  async function handleDirectoryLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!dirQuery.trim()) return;
    setDirSearching(true);
    try {
      const resp = await fetch(
        `/api/facilities/nearby?q=${encodeURIComponent(dirQuery.trim())}&type=hospital&limit=5`,
      );
      const data = await resp.json();
      if (resp.ok) {
        setDirResults(data.facilities || []);
      }
    } finally {
      setDirSearching(false);
    }
  }

  async function handleImportDirectoryFacility(fac: NearbyFacility) {
    setError(null);
    setFeedback(null);
    try {
      const resp = await authFetch('/api/caretruth/admin/facilities/import-directory', {
        method: 'POST',
        body: JSON.stringify({
          isDemo: mode === 'demo',
          name: fac.name,
          address: fac.address,
          district: dirQuery.trim(),
          latitude: fac.latitude,
          longitude: fac.longitude,
          source: fac.source === 'google_places' ? 'Google Places Directory' : 'OpenStreetMap Directory',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Import failed.');
      setFeedback(
        `Imported "${data.facility.name}" strictly as UNVERIFIED live availability (never assumed open/ready without staff confirmation).`,
      );
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Directory import failed.');
    }
  }

  async function handleAssignStaff(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const resp = await authFetch('/api/caretruth/admin/staff-assignments', {
        method: 'POST',
        body: JSON.stringify(assignForm),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Staff assignment failed.');
      setFeedback('Authorised staff member assigned to healthcare facility.');
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to assign staff.');
    }
  }

  async function handleUpdatePolicy(pol: CareTruthPolicyRecord) {
    setError(null);
    setFeedback(null);
    try {
      const resp = await authFetch(
        `/api/caretruth/admin/policies/${encodeURIComponent(pol.serviceCategory)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            maxValidMinutes: pol.maxValidMinutes,
            expireOnShiftChange: pol.expireOnShiftChange,
            graceWarningMinutes: pol.graceWarningMinutes,
            requiresEvidenceForUnavailable: pol.requiresEvidenceForUnavailable,
          }),
        },
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Policy update failed.');
      setFeedback(`Updated verification freshness policy for "${pol.displayName}".`);
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Policy update failed.');
    }
  }

  async function handleResolveDispute(
    disputeId: number,
    resolvedStatus: 'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE' | 'UNVERIFIED',
  ) {
    const note = resolutionNotes[disputeId]?.trim() || `Administrator resolved dispute to ${resolvedStatus}`;
    setError(null);
    setFeedback(null);
    try {
      const resp = await authFetch(`/api/caretruth/admin/disputes/${disputeId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolvedStatus, resolutionNote: note }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not resolve dispute.');
      setFeedback(`Resolved dispute #${disputeId} to ${resolvedStatus}.`);
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispute resolution failed.');
    }
  }

  async function handleReviewReport(
    reportId: number,
    status: 'under_investigation' | 'confirmed_discrepancy' | 'dismissed' | 'resolved',
  ) {
    const resolutionNote = reportNotes[reportId]?.trim() || `Reviewed by Admin (${status}).`;
    setError(null);
    setFeedback(null);
    try {
      const resp = await authFetch(`/api/caretruth/admin/reports/${reportId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolutionNote }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Report review failed.');
      setFeedback(`Updated citizen report status to ${status}.`);
      await loadGovernance();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report review failed.');
    }
  }

  function exportAuditCsv() {
    if (!gov) return;
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    const rows = [
      'Timestamp,Facility,Action,PreviousStatus,NewStatus,ActorRole,Reason',
      ...gov.auditLogs.map((l) =>
        [l.createdAt, l.facilityName, l.action, l.previousStatus, l.newStatus, l.actorRole, l.reason]
          .map(esc)
          .join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `caretruth-audit-trail-${mode}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" aria-hidden="true" />
            CareTruth Facility Governance, Expiry Policies &amp; Dispute Resolution
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Register real facilities as UNVERIFIED, assign facility officers, configure expiry
            rules, and investigate citizen reports.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <div className="inline-flex p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setMode('demo')}
              className={`px-2.5 py-1 rounded font-semibold ${
                mode === 'demo' ? 'bg-amber-100 text-amber-950' : 'text-slate-600'
              }`}
            >
              Demo Registry
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`px-2.5 py-1 rounded font-semibold ${
                mode === 'live' ? 'bg-teal-100 text-teal-950' : 'text-slate-600'
              }`}
            >
              Live Registry
            </button>
          </div>
          <button
            type="button"
            onClick={exportAuditCsv}
            disabled={!gov?.auditLogs.length}
            className="px-3 py-1.5 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export Trail
          </button>
          <button
            type="button"
            onClick={() => void loadGovernance()}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {!isAdmin && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Administrator sign-in required to register facilities, modify expiry policies, assign
              staff, or resolve disputes.
            </span>
          </div>
          {!profile && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3 py-1.5 bg-[#0B1F3A] text-white font-semibold rounded-md whitespace-nowrap"
            >
              Sign In
            </button>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800">
          {error}
        </div>
      )}
      {feedback && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-3 text-xs text-teal-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {feedback}
        </div>
      )}

      {loading || !gov ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
          Loading CareTruth governance records...
        </div>
      ) : (
        <>
          {/* Facilities Registration & Real Directory Import */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-teal-700" />
                  Registered Facilities ({gov.facilities.length} in {mode.toUpperCase()} scope)
                </h3>
                <p className="text-xs text-slate-500">
                  Every newly registered or directory-imported facility initializes strictly as UNVERIFIED.
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowRegister((v) => !v)}
                  className="px-3 py-1.5 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {showRegister ? 'Cancel' : 'Register Facility'}
                </button>
              )}
            </div>

            {isAdmin && showRegister && (
              <form
                onSubmit={handleRegisterFacility}
                className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    required
                    placeholder="Official Facility Name *"
                    value={newFac.name}
                    onChange={(e) => setNewFac((p) => ({ ...p, name: e.target.value }))}
                    className="h-9 px-3 border border-slate-300 rounded bg-white sm:col-span-2"
                  />
                  <input
                    required
                    placeholder="District *"
                    value={newFac.district}
                    onChange={(e) => setNewFac((p) => ({ ...p, district: e.target.value }))}
                    className="h-9 px-3 border border-slate-300 rounded bg-white"
                  />
                  <input
                    required
                    placeholder="Street Address / Ward *"
                    value={newFac.address}
                    onChange={(e) => setNewFac((p) => ({ ...p, address: e.target.value }))}
                    className="h-9 px-3 border border-slate-300 rounded bg-white sm:col-span-2"
                  />
                  <input
                    placeholder="Taluk"
                    value={newFac.taluk}
                    onChange={(e) => setNewFac((p) => ({ ...p, taluk: e.target.value }))}
                    className="h-9 px-3 border border-slate-300 rounded bg-white"
                  />
                  <input
                    placeholder="Verified Facility Desk Phone (NOT personal staff mobile)"
                    value={newFac.contactPhone}
                    onChange={(e) => setNewFac((p) => ({ ...p, contactPhone: e.target.value }))}
                    className="h-9 px-3 border border-slate-300 rounded bg-white"
                  />
                  <input
                    placeholder="Official Directory Source (e.g. NHM Register)"
                    value={newFac.officialDirectorySource}
                    onChange={(e) =>
                      setNewFac((p) => ({ ...p, officialDirectorySource: e.target.value }))
                    }
                    className="h-9 px-3 border border-slate-300 rounded bg-white sm:col-span-2"
                  />
                </div>
                <div>
                  <div className="font-semibold text-slate-700 mb-1">
                    Officially Listed Services to Track:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CARETRUTH_SERVICE_CATALOG.map((svc) => {
                      const active = newFac.serviceCodes.includes(svc.serviceCode);
                      return (
                        <button
                          key={svc.serviceCode}
                          type="button"
                          onClick={() =>
                            setNewFac((p) => ({
                              ...p,
                              serviceCodes: active
                                ? p.serviceCodes.filter((c) => c !== svc.serviceCode)
                                : [...p.serviceCodes, svc.serviceCode],
                            }))
                          }
                          className={`px-2 py-1 rounded border ${
                            active
                              ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          {svc.serviceName}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-teal-700 text-white font-semibold rounded-lg"
                >
                  Save Facility (As UNVERIFIED)
                </button>
              </form>
            )}

            {/* Import Real Directory Hospitals (Strict UNVERIFIED initialization) */}
            {isAdmin && (
              <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                <form onSubmit={handleDirectoryLookup} className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-700">
                    Import Live Public Directory Facility:
                  </span>
                  <input
                    type="text"
                    value={dirQuery}
                    onChange={(e) => setDirQuery(e.target.value)}
                    placeholder="District or city (e.g. Bhatkal, Karwar)"
                    className="h-8 px-2.5 border border-slate-300 rounded bg-white w-56"
                  />
                  <button
                    type="submit"
                    disabled={dirSearching}
                    className="h-8 px-3 bg-slate-800 text-white rounded font-medium"
                  >
                    {dirSearching ? 'Searching...' : 'Search Directory'}
                  </button>
                </form>
                {dirResults.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {dirResults.map((r) => (
                      <div
                        key={r.id}
                        className="border border-slate-200 rounded p-2.5 flex items-center justify-between gap-2 bg-slate-50"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0B1F3A] truncate">{r.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">{r.address}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleImportDirectoryFacility(r)}
                          className="px-2.5 py-1 bg-teal-700 text-white rounded font-semibold whitespace-nowrap"
                        >
                          Import UNVERIFIED
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Staff Assignment Control */}
            {isAdmin && gov.facilities.length > 0 && profilesList.length > 0 && (
              <form
                onSubmit={handleAssignStaff}
                className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-2 text-xs"
              >
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Facility</label>
                  <select
                    value={assignForm.facilityId}
                    onChange={(e) =>
                      setAssignForm((f) => ({ ...f, facilityId: Number(e.target.value) }))
                    }
                    className="h-8 px-2 border border-slate-300 rounded bg-white"
                  >
                    {gov.facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Staff Account</label>
                  <select
                    value={assignForm.profileId}
                    onChange={(e) =>
                      setAssignForm((f) => ({ ...f, profileId: Number(e.target.value) }))
                    }
                    className="h-8 px-2 border border-slate-300 rounded bg-white"
                  >
                    {profilesList.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.email} ({u.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Shift</label>
                  <select
                    value={assignForm.assignedShift}
                    onChange={(e) =>
                      setAssignForm((f) => ({
                        ...f,
                        assignedShift: e.target.value as typeof f.assignedShift,
                      }))
                    }
                    className="h-8 px-2 border border-slate-300 rounded bg-white"
                  >
                    <option value="All Shifts">All Shifts</option>
                    {CARETRUTH_SHIFTS.map((sh) => (
                      <option key={sh} value={sh}>
                        {sh}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="h-8 px-3 bg-[#0B1F3A] text-white font-semibold rounded inline-flex items-center gap-1"
                >
                  <Users className="w-3.5 h-3.5" />
                  Assign Officer
                </button>
              </form>
            )}
          </section>

          {/* Verification Expiry Policies */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0B1F3A]">
              Configurable Verification Expiry Policies ({gov.policies.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2 px-3">Category</th>
                    <th className="py-2 px-3">Max Valid (Minutes)</th>
                    <th className="py-2 px-3">Shift Expiry</th>
                    <th className="py-2 px-3">Evidence If Unavailable</th>
                    {isAdmin && <th className="py-2 px-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gov.policies.map((pol) => (
                    <tr key={pol.id}>
                      <td className="py-2 px-3 font-semibold text-slate-900">{pol.displayName}</td>
                      <td className="py-2 px-3">
                        <input
                          type="number"
                          min={15}
                          max={10080}
                          disabled={!isAdmin}
                          value={pol.maxValidMinutes}
                          onChange={(e) => {
                            const val = Number.parseInt(e.target.value || '480', 10);
                            setGov((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    policies: prev.policies.map((p) =>
                                      p.id === pol.id ? { ...p, maxValidMinutes: val } : p,
                                    ),
                                  }
                                : prev,
                            );
                          }}
                          className="w-24 h-7 px-2 border border-slate-300 rounded bg-white tabular-nums"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          disabled={!isAdmin}
                          checked={pol.expireOnShiftChange}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setGov((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    policies: prev.policies.map((p) =>
                                      p.id === pol.id ? { ...p, expireOnShiftChange: checked } : p,
                                    ),
                                  }
                                : prev,
                            );
                          }}
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          disabled={!isAdmin}
                          checked={pol.requiresEvidenceForUnavailable}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setGov((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    policies: prev.policies.map((p) =>
                                      p.id === pol.id
                                        ? { ...p, requiresEvidenceForUnavailable: checked }
                                        : p,
                                    ),
                                  }
                                : prev,
                            );
                          }}
                        />
                      </td>
                      {isAdmin && (
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleUpdatePolicy(pol)}
                            className="px-2.5 py-1 bg-[#0B1F3A] text-white rounded font-medium"
                          >
                            Save Policy
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Disputed Services & Citizen Reports Investigation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            <section className="bg-white border border-orange-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-orange-950 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-orange-700" />
                Conflicting Staff Disputes ({gov.disputes.length})
              </h3>
              {gov.disputes.length === 0 ? (
                <p className="text-slate-500">No conflicting staff status disputes recorded.</p>
              ) : (
                <div className="space-y-3">
                  {gov.disputes.map((d) => (
                    <div key={d.id} className="border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#0B1F3A]">
                          {d.facilityName} · {d.serviceName}
                        </span>
                        <span className="font-semibold uppercase text-orange-800">{d.status}</span>
                      </div>
                      <div>Reported statuses: {d.disputedStatuses.join(' vs ')}</div>
                      {d.status === 'pending' && isAdmin ? (
                        <div className="space-y-2 pt-1">
                          <input
                            type="text"
                            placeholder="Authorised resolution justification..."
                            value={resolutionNotes[d.id] || ''}
                            onChange={(e) =>
                              setResolutionNotes((m) => ({ ...m, [d.id]: e.target.value }))
                            }
                            className="w-full h-8 px-2.5 border border-slate-300 rounded"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {(['AVAILABLE', 'LIMITED', 'UNAVAILABLE', 'UNVERIFIED'] as const).map(
                              (st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => void handleResolveDispute(d.id, st)}
                                  className="px-2.5 py-1 bg-[#0B1F3A] text-white rounded font-semibold"
                                >
                                  Resolve: {st}
                                </button>
                              ),
                            )}
                          </div>
                        </div>
                      ) : (
                        d.resolutionNote && (
                          <div className="text-teal-800">Resolution: {d.resolutionNote}</div>
                        )
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#0B1F3A]">
                Citizen Service Mismatch Reports ({gov.reports.length})
              </h3>
              {gov.reports.length === 0 ? (
                <p className="text-slate-500">No citizen mismatch reports submitted.</p>
              ) : (
                <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                  {gov.reports.map((r) => (
                    <div key={r.id} className="border border-slate-200 rounded-lg p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#0B1F3A]">
                          {r.reportCode} · {r.facilityName}
                        </span>
                        <span className="font-semibold text-amber-800">{r.status}</span>
                      </div>
                      <div className="text-slate-700">{r.description}</div>
                      {isAdmin && (r.status === 'pending_review' || r.status === 'under_investigation') && (
                        <div className="space-y-1.5 pt-1">
                          <input
                            type="text"
                            placeholder="Investigation finding..."
                            value={reportNotes[r.id] || ''}
                            onChange={(e) =>
                              setReportNotes((m) => ({ ...m, [r.id]: e.target.value }))
                            }
                            className="w-full h-7 px-2 border border-slate-300 rounded"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleReviewReport(r.id, 'confirmed_discrepancy')}
                              className="px-2 py-1 bg-amber-700 text-white rounded font-semibold"
                            >
                              Confirm Discrepancy
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewReport(r.id, 'resolved')}
                              className="px-2 py-1 bg-teal-700 text-white rounded font-semibold"
                            >
                              Mark Resolved
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewReport(r.id, 'dismissed')}
                              className="px-2 py-1 border border-slate-300 rounded"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* CareTruth Verification Audit Trail */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-1.5">
                <ScrollText className="w-4 h-4 text-teal-700" />
                CareTruth Verification Audit Trail ({gov.auditLogs.length})
              </h3>
            </div>
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2 px-3">Timestamp</th>
                    <th className="py-2 px-3">Facility</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Transition</th>
                    <th className="py-2 px-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gov.auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap text-slate-500">
                        {new Date(l.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2 px-3 font-medium text-slate-800">{l.facilityName}</td>
                      <td className="py-2 px-3 font-mono font-semibold text-[#0B1F3A]">{l.action}</td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {l.previousStatus ? `${l.previousStatus} → ` : ''}
                        <CareTruthStatusBadge status={l.newStatus || 'UNVERIFIED'} compact />
                      </td>
                      <td className="py-2 px-3 text-slate-600">{l.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
