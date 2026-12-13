import React, { useEffect, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
} from '@vis.gl/react-google-maps';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Lock,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/firebase';
import { CARETRUTH_SERVICE_CATALOG, CARETRUTH_SHIFTS, getActiveShiftWindow } from '../lib/careTruthConstants';
import { CareTruthStatusBadge, formatCareTruthAge } from './CareTruthBadge';
import type {
  AppMode,
  CareTruthCitizenReportRecord,
  CareTruthDiscrepancyRecord,
  CareTruthDisputeRecord,
  CareTruthFacilityView,
  CareTruthReadinessAnalytics,
  CareTruthVerificationHistoryItem,
  UserProfile,
} from '../types';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

interface ReliefCareTruthPanelProps {
  mode: AppMode;
  profile: UserProfile | null;
  quotaExceeded: boolean;
  onSignIn: () => void;
}

export function ReliefCareTruthPanel({
  mode,
  profile,
  quotaExceeded,
  onSignIn,
}: ReliefCareTruthPanelProps) {
  const [subTab, setSubTab] = useState<'readiness' | 'verify'>('readiness');

  // Filters
  const [districtFilter, setDistrictFilter] = useState('ALL');
  const [talukFilter, setTalukFilter] = useState('ALL');
  const [facilityFilter, setFacilityFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [updatedHours, setUpdatedHours] = useState('ALL');

  const [analytics, setAnalytics] = useState<CareTruthReadinessAnalytics | null>(null);
  const [facilities, setFacilities] = useState<CareTruthFacilityView[]>([]);
  const [discrepancies, setDiscrepancies] = useState<CareTruthDiscrepancyRecord[]>([]);
  const [pendingDisputes, setPendingDisputes] = useState<CareTruthDisputeRecord[]>([]);
  const [pendingReports, setPendingReports] = useState<CareTruthCitizenReportRecord[]>([]);
  const [selectedMapFac, setSelectedMapFac] = useState<CareTruthFacilityView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Staff Verification Portal state
  const [staffFacilities, setStaffFacilities] = useState<CareTruthFacilityView[]>([]);
  const [staffHistory, setStaffHistory] = useState<CareTruthVerificationHistoryItem[]>([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState<number | ''>('');
  const [selectedShift, setSelectedShift] = useState<string>(getActiveShiftWindow());
  const [serviceCode, setServiceCode] = useState<string>('maternity_delivery');
  const [reportedStatus, setReportedStatus] = useState<'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE'>('AVAILABLE');
  const [capacityNote, setCapacityNote] = useState('');
  const [restrictionNote, setRestrictionNote] = useState('');
  const [unavailableReason, setUnavailableReason] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [submittingVerif, setSubmittingVerif] = useState(false);
  const [verifFeedback, setVerifFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const isStaff = profile?.role === 'relief_worker' || profile?.role === 'admin';

  async function loadReadiness() {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ mode });
      if (districtFilter !== 'ALL') qs.set('district', districtFilter);
      if (talukFilter !== 'ALL') qs.set('taluk', talukFilter);
      if (serviceFilter !== 'ALL') qs.set('serviceCode', serviceFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (updatedHours !== 'ALL') qs.set('updatedWithinHours', updatedHours);

      const resp = await optionalAuthFetch(`/api/caretruth/readiness?${qs.toString()}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Unable to load CareTruth readiness.');
      setAnalytics(data.analytics);
      setFacilities(data.facilities || []);
      setDiscrepancies(data.discrepancies || []);
      setPendingDisputes(data.pendingDisputes || []);
      setPendingReports(data.pendingReports || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load service readiness data.');
    } finally {
      setLoading(false);
    }
  }

  async function loadStaffWorkspace() {
    if (!isStaff) {
      setStaffFacilities([]);
      setStaffHistory([]);
      return;
    }
    try {
      const resp = await authFetch(`/api/caretruth/staff/workspace?mode=${mode}`);
      const data = await resp.json();
      if (resp.ok) {
        const list: CareTruthFacilityView[] = data.facilities || [];
        setStaffFacilities(list);
        setStaffHistory(data.recentVerifications || []);
        if (list.length > 0 && (!selectedFacilityId || !list.some((f) => f.id === selectedFacilityId))) {
          setSelectedFacilityId(list[0].id);
          if (list[0].services.length > 0) {
            setServiceCode(list[0].services[0].serviceCode);
          }
        }
      }
    } catch {
      // handled cleanly via UI permission banner
    }
  }

  useEffect(() => {
    void loadReadiness();
  }, [mode, profile?.uid, districtFilter, talukFilter, serviceFilter, statusFilter, updatedHours]);

  useEffect(() => {
    void loadStaffWorkspace();
  }, [mode, profile?.uid, profile?.role]);

  const visibleFacilities =
    facilityFilter === 'ALL'
      ? facilities
      : facilities.filter((f) => String(f.id) === facilityFilter);

  async function handleVerificationSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFacilityId) return;
    setSubmittingVerif(true);
    setVerifFeedback(null);
    try {
      const resp = await authFetch('/api/caretruth/verifications', {
        method: 'POST',
        body: JSON.stringify({
          facilityId: Number(selectedFacilityId),
          serviceCode,
          reportedStatus,
          shift: selectedShift,
          capacityNote,
          restrictionNote,
          unavailableReason,
          evidenceRef,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Verification submission failed.');

      const extra = data.disputeMessage || data.discrepancyAlert || '';
      setVerifFeedback({
        ok: !data.triggeredDispute,
        text: data.triggeredDispute
          ? data.disputeMessage
          : `Confirmed ${data.service.serviceName} as ${data.service.effectiveStatus} (${selectedShift} shift).${extra ? ` Alert: ${extra}` : ''}`,
      });
      setCapacityNote('');
      setRestrictionNote('');
      setUnavailableReason('');
      setEvidenceRef('');
      await Promise.all([loadStaffWorkspace(), loadReadiness()]);
    } catch (err) {
      setVerifFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to submit verification.',
      });
    } finally {
      setSubmittingVerif(false);
    }
  }

  function handleExportCareTruthCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    const headers = [
      'FacilityCode',
      'FacilityName',
      'District',
      'Taluk',
      'ServiceCode',
      'ServiceName',
      'EffectiveStatus',
      'RecordedStatus',
      'FreshnessState',
      'Shift',
      'CapacityNote',
      'RestrictionNote',
      'UnavailableReason',
      'LastVerifiedAt',
    ];
    const rows: string[] = [headers.join(',')];
    for (const fac of visibleFacilities) {
      for (const s of fac.services) {
        rows.push(
          [
            fac.facilityCode,
            fac.name,
            fac.district,
            fac.taluk,
            s.serviceCode,
            s.serviceName,
            s.effectiveStatus,
            s.recordedStatus,
            s.freshnessState,
            s.currentShift,
            s.capacityNote,
            s.restrictionNote,
            s.unavailableReason,
            s.lastVerifiedAt || 'Never',
          ]
            .map(esc)
            .join(','),
        );
      }
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `caretruth-readiness-${mode}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handlePrintReadinessPdf() {
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const win = window.open('', '_blank', 'width=980,height=740');
    if (!win) {
      window.print();
      return;
    }
    const trHtml = visibleFacilities
      .flatMap((fac) =>
        fac.services.map(
          (s) =>
            `<tr><td><strong>${esc(fac.name)}</strong><br/><small>${esc(fac.district)}</small></td><td>${esc(s.serviceName)}</td><td><strong>${esc(s.effectiveStatus)}</strong></td><td>${esc(s.freshnessReason)}</td><td>${esc(s.restrictionNote || s.unavailableReason || s.capacityNote || '—')}</td></tr>`,
        ),
      )
      .join('');
    win.document.write(`<!doctype html><html><head><title>CareTruth Healthcare Readiness Report</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;vertical-align:top}th{background:#f1f5f9}</style>
      </head><body>
      <h2>CareTruth AI — Healthcare Service Readiness (${mode.toUpperCase()})</h2>
      <p>Generated: ${esc(new Date().toLocaleString())} | Facilities: ${analytics?.totalFacilities ?? 0} | Expiry Rate: ${analytics?.verificationExpiryRatePct ?? 0}% | Disputed: ${analytics?.disputedServices ?? 0}</p>
      <p><small>${esc(analytics?.dataCompletenessNote || '')}</small></p>
      <table><thead><tr><th>Facility</th><th>Service</th><th>Effective Status</th><th>Verification Freshness</th><th>Notes / Restrictions</th></tr></thead>
      <tbody>${trHtml}</tbody></table></body></html>`);
    win.document.close();
    win.focus();
    win.print();
  }

  function markerPinColor(fac: CareTruthFacilityView): string {
    if (fac.readinessSummary.disputedCount > 0) return '#EA580C';
    if (fac.readinessSummary.unavailableCount > 0 && fac.readinessSummary.availableCount === 0) {
      return '#B91C1C';
    }
    if (fac.readinessSummary.availableCount > 0) return '#0F766E';
    if (fac.readinessSummary.limitedCount > 0) return '#B45309';
    return '#64748B';
  }

  const allDistricts = ['ALL', ...Array.from(new Set(facilities.map((f) => f.district)))];
  const allTaluks = [
    'ALL',
    ...Array.from(new Set(facilities.map((f) => f.taluk).filter(Boolean))),
  ];
  const selectedStaffFacility = staffFacilities.find((f) => f.id === selectedFacilityId);

  return (
    <div className="space-y-6">
      {/* CareTruth Operations Header & Sub-Tabs */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-teal-700 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            CareTruth AI · Healthcare Service Readiness &amp; Staff Verification
            <span>·</span>
            <span className={mode === 'demo' ? 'text-amber-800 font-bold' : ''}>
              {mode === 'demo' ? 'DEMO DATA Sandbox' : 'Live Operational Registry'}
            </span>
          </div>
          <h2 className="text-2xl font-bold text-[#0B1F3A] mt-0.5">
            Healthcare Service Readiness
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Track live verified hospital capabilities, detect expired confirmations or night-shift
            discrepancies, and submit rapid shift updates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('readiness')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                subTab === 'readiness'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Service Readiness Map &amp; Reports
            </button>
            <button
              type="button"
              onClick={() => setSubTab('verify')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
                subTab === 'verify'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Staff Verification Portal
            </button>
          </div>
          <button
            type="button"
            onClick={handleExportCareTruthCsv}
            disabled={visibleFacilities.length === 0}
            className="px-3 py-2 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            CSV
          </button>
          <button
            type="button"
            onClick={handlePrintReadinessPdf}
            disabled={visibleFacilities.length === 0}
            className="px-3 py-2 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            PDF / Print
          </button>
          <button
            type="button"
            onClick={() => void loadReadiness()}
            className="px-3 py-2 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </section>

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* SUBTAB 1: SERVICE READINESS ANALYTICS + MAP + LISTS */}
      {subTab === 'readiness' && (
        <>
          {/* 8 CareTruth Readiness KPIs */}
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Registered Facilities', value: analytics?.totalFacilities ?? 0, tone: 'text-[#0B1F3A]' },
              {
                label: 'Recently Verified',
                value: analytics?.facilitiesWithRecentVerification ?? 0,
                tone: 'text-teal-700',
              },
              {
                label: 'Requiring Verification',
                value: analytics?.facilitiesRequiringVerification ?? 0,
                tone: 'text-amber-700',
              },
              {
                label: 'Unavailable Services',
                value: analytics?.temporarilyUnavailableServices ?? 0,
                tone: 'text-red-700',
              },
              {
                label: 'Disputed Records',
                value: analytics?.disputedServices ?? 0,
                tone: 'text-orange-700',
              },
              {
                label: 'Critical Service Gaps',
                value: analytics?.criticalServiceGaps ?? 0,
                tone: 'text-red-700',
              },
              {
                label: 'Pending Citizen Reports',
                value: analytics?.pendingCitizenReports ?? 0,
                tone: 'text-amber-700',
              },
              {
                label: 'Repeated Mismatch Fac.',
                value: analytics?.repeatedMismatchFacilities ?? 0,
                tone: 'text-[#0B1F3A]',
              },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
                <div className={`text-2xl font-bold font-mono tabular-nums mt-1 ${kpi.tone}`}>
                  {loading ? '—' : kpi.value}
                </div>
              </div>
            ))}
          </section>

          {/* Operational Analytics Metrics + Data Completeness Warning */}
          {analytics && (
            <section className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-4 tabular-nums">
                <span>
                  Expiry Rate: <strong>{analytics.verificationExpiryRatePct}%</strong>
                </span>
                <span>
                  Median Verification Age:{' '}
                  <strong>
                    {analytics.medianVerificationAgeMinutes !== null
                      ? `${analytics.medianVerificationAgeMinutes} min`
                      : 'Insufficient verified data'}
                  </strong>
                </span>
                <span>
                  Median Dispute Resolution:{' '}
                  <strong>
                    {analytics.medianDisputeResolutionHours !== null
                      ? `${analytics.medianDisputeResolutionHours} hrs`
                      : 'No resolved disputes yet'}
                  </strong>
                </span>
              </div>
              <span className="text-slate-600">{analytics.dataCompletenessNote}</span>
            </section>
          )}

          {/* Filters Toolbar */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <select
              aria-label="Filter readiness by district"
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              {allDistricts.map((d) => (
                <option key={d} value={d}>
                  {d === 'ALL' ? 'All Districts' : d}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter readiness by taluk"
              value={talukFilter}
              onChange={(e) => setTalukFilter(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              {allTaluks.map((t) => (
                <option key={t} value={t}>
                  {t === 'ALL' ? 'All Taluks' : t}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter readiness by facility"
              value={facilityFilter}
              onChange={(e) => setFacilityFilter(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Facilities</option>
              {facilities.map((f) => (
                <option key={f.id} value={String(f.id)}>
                  {f.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter readiness by service category"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Services</option>
              {CARETRUTH_SERVICE_CATALOG.map((s) => (
                <option key={s.serviceCode} value={s.serviceCode}>
                  {s.serviceName}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter readiness by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Verification Statuses</option>
              <option value="AVAILABLE">AVAILABLE</option>
              <option value="LIMITED">LIMITED</option>
              <option value="UNAVAILABLE">UNAVAILABLE</option>
              <option value="UNVERIFIED">UNVERIFIED</option>
              <option value="DISPUTED">DISPUTED</option>
            </select>
            <select
              aria-label="Filter readiness by updated period"
              value={updatedHours}
              onChange={(e) => setUpdatedHours(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">Any Update Time</option>
              <option value="2">Updated Last 2h</option>
              <option value="6">Updated Last 6h</option>
              <option value="24">Updated Last 24h</option>
            </select>
          </section>

          {/* Interactive CareTruth Readiness Map + District Breakdown Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0B1F3A]">
                  Facility Service Readiness Map (No Patient PII Exposed)
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-teal-700" /> Verified
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-600" /> Limited/Disputed
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-700" /> Unavailable
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-500" /> Unverified
                  </span>
                </div>
              </div>

              <div className="h-[340px] bg-slate-100 relative">
                {!MAPS_API_KEY || quotaExceeded ? (
                  <div className="p-5 h-full overflow-y-auto space-y-2 text-xs">
                    <div className="font-semibold text-slate-700">
                      Directory Coordinate List (Interactive Google Map unavailable)
                    </div>
                    {visibleFacilities.map((f) => (
                      <div key={f.id} className="bg-white border border-slate-200 rounded-lg p-3 flex justify-between">
                        <div>
                          <div className="font-bold text-[#0B1F3A]">{f.name}</div>
                          <div className="text-slate-500">{f.district}</div>
                        </div>
                        <div className="text-right tabular-nums">
                          <span className="text-teal-700 font-semibold">{f.readinessSummary.availableCount} Avail</span> ·{' '}
                          <span className="text-slate-600">{f.readinessSummary.unverifiedCount} Unverif</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <APIProvider apiKey={MAPS_API_KEY}>
                    <GoogleMap
                      defaultCenter={{ lat: 13.8, lng: 75.1 }}
                      defaultZoom={6}
                      mapId="caretruth-readiness-map"
                      className="w-full h-full"
                      gestureHandling="greedy"
                    >
                      {visibleFacilities
                        .filter((f) => f.latitude && f.longitude)
                        .map((fac) => (
                          <AdvancedMarker
                            key={fac.id}
                            position={{ lat: fac.latitude!, lng: fac.longitude! }}
                            onClick={() => setSelectedMapFac(fac)}
                            title={fac.name}
                          >
                            <Pin
                              background={markerPinColor(fac)}
                              borderColor="#FFFFFF"
                              glyphColor="#FFFFFF"
                            />
                          </AdvancedMarker>
                        ))}
                      {selectedMapFac && selectedMapFac.latitude && selectedMapFac.longitude && (
                        <InfoWindow
                          position={{ lat: selectedMapFac.latitude, lng: selectedMapFac.longitude }}
                          onCloseClick={() => setSelectedMapFac(null)}
                        >
                          <div className="max-w-xs p-1 space-y-1 text-xs text-slate-900">
                            <div className="font-bold text-[#0B1F3A]">{selectedMapFac.name}</div>
                            <div>
                              {selectedMapFac.district} · Available:{' '}
                              <strong>{selectedMapFac.readinessSummary.availableCount}</strong> · Unverified:{' '}
                              <strong>{selectedMapFac.readinessSummary.unverifiedCount}</strong>
                            </div>
                          </div>
                        </InfoWindow>
                      )}
                    </GoogleMap>
                  </APIProvider>
                )}
              </div>
            </section>

            {/* District-Wise Service Readiness Chart */}
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-[#0B1F3A]">District-Wise Service Status</h3>
                <p className="text-xs text-slate-500">Confirmed available vs unverified/unavailable counts</p>
              </div>
              <div className="h-[280px] w-full">
                {analytics && analytics.byDistrict.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analytics.byDistrict} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="district" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                      <Tooltip />
                      <Bar dataKey="available" name="Available" fill="#0F766E" stackId="a" />
                      <Bar dataKey="limited" name="Limited" fill="#D97706" stackId="a" />
                      <Bar dataKey="unavailable" name="Unavailable" fill="#B91C1C" stackId="a" />
                      <Bar dataKey="unverified" name="Unverified" fill="#94A3B8" stackId="a" />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    No facility verification data in this mode yet.
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Alerts Strip: Open Disputes, Discrepancies & Pending Citizen Reports */}
          {(pendingDisputes.length > 0 || discrepancies.length > 0 || pendingReports.length > 0) && (
            <section className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="bg-white border border-orange-200 rounded-xl p-4 space-y-2">
                <div className="font-bold text-orange-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                  Conflicting Staff Disputes ({pendingDisputes.length})
                </div>
                {pendingDisputes.length === 0 ? (
                  <p className="text-slate-500">No pending disputes.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {pendingDisputes.map((d) => (
                      <li key={d.id} className="bg-orange-50 rounded p-2">
                        <div className="font-semibold text-[#0B1F3A]">{d.facilityName}</div>
                        <div>
                          {d.serviceName}: {d.disputedStatuses.join(' vs ')} (Admin resolution required)
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="bg-white border border-amber-200 rounded-xl p-4 space-y-2">
                <div className="font-bold text-amber-900 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                  Service Mismatch Alerts ({discrepancies.length})
                </div>
                {discrepancies.length === 0 ? (
                  <p className="text-slate-500">No discrepancy alerts.</p>
                ) : (
                  <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                    {discrepancies.slice(0, 5).map((disc) => (
                      <li key={disc.id} className="bg-amber-50 rounded p-2">
                        <div className="font-semibold text-[#0B1F3A]">{disc.facilityName}</div>
                        <div>{disc.summary}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="font-bold text-[#0B1F3A]">
                  Pending Citizen Mismatch Reports ({pendingReports.length})
                </div>
                {pendingReports.length === 0 ? (
                  <p className="text-slate-500">No pending citizen reports.</p>
                ) : (
                  <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                    {pendingReports.slice(0, 5).map((r) => (
                      <li key={r.id} className="bg-slate-50 rounded p-2">
                        <div className="font-mono font-semibold text-[#0B1F3A]">
                          {r.reportCode} · {r.facilityName}
                        </div>
                        <div className="truncate">{r.description}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          {/* Facility Matrix Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Facility &amp; Location</th>
                  <th className="py-3 px-4">Service Breakdown (Live Freshness)</th>
                  <th className="py-3 px-4">Latest Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleFacilities.map((fac) => (
                  <tr key={fac.id} className="align-top hover:bg-slate-50/60">
                    <td className="py-3 px-4 max-w-xs">
                      <div className="font-bold text-[#0B1F3A] flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                        {fac.name}
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {fac.district} {fac.taluk ? `· ${fac.taluk}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {fac.services.map((s) => (
                          <span
                            key={s.id}
                            className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200 rounded px-2 py-1"
                            title={s.freshnessReason}
                          >
                            <span className="font-medium text-slate-800">{s.serviceName}:</span>
                            <CareTruthStatusBadge status={s.effectiveStatus} compact />
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-600 tabular-nums">
                      {fac.readinessSummary.latestVerifiedAt
                        ? new Date(fac.readinessSummary.latestVerifiedAt).toLocaleString()
                        : 'Never confirmed'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      {/* SUBTAB 2: AUTHORISED STAFF VERIFICATION PORTAL (MOBILE-FRIENDLY, RBAC PROTECTED) */}
      {subTab === 'verify' && (
        <section className="space-y-6">
          {!isStaff ? (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 max-w-2xl mx-auto text-center space-y-4">
              <Lock className="w-8 h-8 text-amber-700 mx-auto" aria-hidden="true" />
              <div>
                <h3 className="text-lg font-bold text-[#0B1F3A]">
                  Authorised Facility Staff Authentication Required
                </h3>
                <p className="text-xs text-amber-950 mt-1 leading-relaxed">
                  To protect citizens against unauthorised edits, only signed-in{' '}
                  <strong>Relief Workers</strong> or <strong>Administrators</strong> assigned to a
                  healthcare facility may submit CareTruth service verifications. Citizens cannot modify
                  verified hospital readiness records.
                </p>
              </div>
              {!profile && (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="px-5 py-2.5 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52]"
                >
                  Sign In with Staff Account
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Mobile-First Rapid Verification Form */}
              <form
                onSubmit={handleVerificationSubmit}
                className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 text-sm"
              >
                <div className="border-b border-slate-200 pb-3">
                  <h3 className="text-base font-bold text-[#0B1F3A]">
                    Submit Rapid Service Verification
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Low-bandwidth mobile workflow · All submissions append immutable verification history.
                  </p>
                </div>

                {verifFeedback && (
                  <div
                    role="status"
                    className={`rounded-lg p-3 text-xs border flex items-start gap-2 ${
                      verifFeedback.ok
                        ? 'bg-teal-50 border-teal-200 text-teal-900'
                        : 'bg-orange-50 border-orange-300 text-orange-950'
                    }`}
                  >
                    {verifFeedback.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{verifFeedback.text}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      1. Select Healthcare Facility *
                    </label>
                    <select
                      value={selectedFacilityId}
                      onChange={(e) => setSelectedFacilityId(Number(e.target.value))}
                      required
                      className="w-full h-11 px-3 border border-slate-300 rounded-lg bg-white text-xs font-medium"
                    >
                      {staffFacilities.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.district})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      2. Current Shift *
                    </label>
                    <select
                      value={selectedShift}
                      onChange={(e) => setSelectedShift(e.target.value)}
                      className="w-full h-11 px-3 border border-slate-300 rounded-lg bg-white text-xs font-medium"
                    >
                      {CARETRUTH_SHIFTS.map((sh) => (
                        <option key={sh} value={sh}>
                          {sh} Shift
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Select Service to Confirm *
                  </label>
                  <select
                    value={serviceCode}
                    onChange={(e) => setServiceCode(e.target.value)}
                    className="w-full h-11 px-3 border border-slate-300 rounded-lg bg-white text-xs font-medium"
                  >
                    {(selectedStaffFacility?.services.length
                      ? selectedStaffFacility.services.map((s) => ({
                          code: s.serviceCode,
                          name: `${s.serviceName} (Currently: ${s.effectiveStatus})`,
                        }))
                      : CARETRUTH_SERVICE_CATALOG.map((s) => ({
                          code: s.serviceCode,
                          name: s.serviceName,
                        }))
                    ).map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                    4. Confirmed Availability Status *
                  </span>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    {(['AVAILABLE', 'LIMITED', 'UNAVAILABLE'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setReportedStatus(st)}
                        className={`h-11 font-bold rounded-lg border transition-colors ${
                          reportedStatus === st
                            ? st === 'AVAILABLE'
                              ? 'bg-teal-700 text-white border-teal-700'
                              : st === 'LIMITED'
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-red-700 text-white border-red-700'
                            : 'bg-slate-50 text-slate-700 border-slate-300'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Capacity / Stock Detail
                    </label>
                    <input
                      type="text"
                      value={capacityNote}
                      onChange={(e) => setCapacityNote(e.target.value)}
                      placeholder="e.g., 4 maternity beds ready / 12h O2"
                      className="w-full h-10 px-3 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Evidence / Shift Log Ref
                    </label>
                    <input
                      type="text"
                      value={evidenceRef}
                      onChange={(e) => setEvidenceRef(e.target.value)}
                      placeholder="e.g., Shift Roster #42 / Logbook ID"
                      className="w-full h-10 px-3 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {reportedStatus === 'LIMITED' && (
                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Operational Restrictions / Reduced Capacity Explanation
                    </label>
                    <input
                      type="text"
                      value={restrictionNote}
                      onChange={(e) => setRestrictionNote(e.target.value)}
                      placeholder="e.g., Normal delivery only; emergency C-section referred"
                      className="w-full h-10 px-3 border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                {reportedStatus === 'UNAVAILABLE' && (
                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Reason for Temporary Unavailability *
                    </label>
                    <input
                      type="text"
                      value={unavailableReason}
                      onChange={(e) => setUnavailableReason(e.target.value)}
                      required
                      placeholder="e.g., Duty specialist absent / Oxygen manifold servicing"
                      className="w-full h-10 px-3 border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submittingVerif || !selectedFacilityId}
                  className="w-full h-11 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50"
                >
                  {submittingVerif ? 'Recording Verification...' : 'Submit Verification Update'}
                </button>
              </form>

              {/* Staff Recent History */}
              <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0B1F3A]">
                  Your Recent Verification Submissions ({staffHistory.length})
                </h3>
                {staffHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No submissions recorded under your staff profile yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs max-h-[420px] overflow-y-auto">
                    {staffHistory.map((h) => (
                      <li key={h.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[#0B1F3A]">
                            Facility #{h.facilityId} · {h.shift}
                          </span>
                          <CareTruthStatusBadge status={h.reportedStatus} compact />
                        </div>
                        <div className="text-slate-600">
                          {h.previousStatus} → {h.reportedStatus}
                          {h.triggeredDispute ? ' (Flagged DISPUTED)' : ''}
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {new Date(h.createdAt).toLocaleString()}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </aside>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
