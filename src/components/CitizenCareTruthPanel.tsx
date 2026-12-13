import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Flag,
  History,
  LocateFixed,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CARETRUTH_SERVICE_CATALOG,
  CITIZEN_REPORT_CATEGORIES,
} from '../lib/careTruthConstants';
import { EMERGENCY_HELPLINES } from '../lib/firstAidSupport';
import { CareTruthStatusBadge, formatCareTruthAge } from './CareTruthBadge';
import type {
  AppMode,
  CareTruthFacilityView,
  CareTruthFallbackResponse,
  CareTruthVerificationHistoryItem,
} from '../types';

interface CitizenCareTruthPanelProps {
  mode: AppMode;
  gpsCoords: { lat: number; lng: number } | null;
  onRequestLocation: () => void;
}

export function CitizenCareTruthPanel({
  mode,
  gpsCoords,
  onRequestLocation,
}: CitizenCareTruthPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedService, setSelectedService] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [facilities, setFacilities] = useState<CareTruthFacilityView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected facility detail & timeline modal/drawer
  const [detailFacility, setDetailFacility] = useState<{
    facility: CareTruthFacilityView;
    history: CareTruthVerificationHistoryItem[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // AccessFallbackEngine alternatives panel
  const [fallbackState, setFallbackState] = useState<{
    sourceFacilityName: string;
    result: CareTruthFallbackResponse;
  } | null>(null);
  const [fallbackLoading, setFallbackLoading] = useState(false);

  // Citizen Report Incorrect Availability modal/drawer
  const [reportTarget, setReportTarget] = useState<{
    facility: CareTruthFacilityView;
    serviceCode: string;
  } | null>(null);
  const [reportCategory, setReportCategory] = useState<string>('listed_available_inaccessible');
  const [incidentTime, setIncidentTime] = useState('');
  const [reportDesc, setReportDesc] = useState('');
  const [reportEvidence, setReportEvidence] = useState('');
  const [reportContact, setReportContact] = useState('');
  const [reportConsent, setReportConsent] = useState(false);
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportNotice, setReportNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function loadFacilities() {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ mode });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      if (selectedService !== 'ALL') qs.set('serviceCode', selectedService);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (gpsCoords) {
        qs.set('lat', String(gpsCoords.lat));
        qs.set('lng', String(gpsCoords.lng));
      }
      const resp = await fetch(`/api/caretruth/facilities?${qs.toString()}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not load facility readiness directory.');
      setFacilities(data.facilities || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load verified facilities.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadFacilities();
  }, [mode, selectedService, statusFilter, gpsCoords?.lat, gpsCoords?.lng]);

  async function openFacilityDetail(facilityId: number) {
    setDetailLoading(true);
    try {
      const resp = await fetch(`/api/caretruth/facilities/${facilityId}`);
      const data = await resp.json();
      if (resp.ok && data.facility) {
        setDetailFacility({ facility: data.facility, history: data.history || [] });
      }
    } finally {
      setDetailLoading(false);
    }
  }

  async function findAlternativesFor(
    facility: CareTruthFacilityView,
    serviceCode: string,
  ) {
    setFallbackLoading(true);
    setFallbackState(null);
    try {
      const qs = new URLSearchParams({
        mode,
        serviceCode,
        excludeFacilityId: String(facility.id),
        district: facility.district,
      });
      if (gpsCoords) {
        qs.set('lat', String(gpsCoords.lat));
        qs.set('lng', String(gpsCoords.lng));
      }
      const resp = await fetch(`/api/caretruth/alternatives?${qs.toString()}`);
      const data = await resp.json();
      if (resp.ok) {
        setFallbackState({
          sourceFacilityName: facility.name,
          result: data,
        });
      }
    } finally {
      setFallbackLoading(false);
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget) return;
    setSubmittingReport(true);
    setReportNotice(null);
    try {
      const resp = await fetch('/api/caretruth/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          facilityId: reportTarget.facility.id,
          serviceCode: reportTarget.serviceCode,
          reportCategory,
          incidentTimeApprox: incidentTime,
          description: reportDesc,
          evidenceUrlOrNote: reportEvidence,
          reporterContact: reportContact,
          contactConsent: reportConsent,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not submit service report.');
      setReportNotice({
        ok: true,
        text: `Report ${data.report.reportCode} recorded for coordinator review. Citizen reports never overwrite verified availability until staff verify.`,
      });
      setReportDesc('');
      setReportEvidence('');
      setIncidentTime('');
    } catch (err) {
      setReportNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to submit report.',
      });
    } finally {
      setSubmittingReport(false);
    }
  }

  const quickServiceButtons = [
    { code: 'ALL', label: 'All Services' },
    { code: 'maternity_delivery', label: 'Maternity & Delivery' },
    { code: 'general_emergency', label: 'General Emergency' },
    { code: 'oxygen_availability', label: 'Oxygen' },
    { code: 'doctor_availability', label: 'Doctor On Duty' },
    { code: 'blood_availability', label: 'Blood Bank' },
    { code: 'essential_medicines', label: 'Essential Medicines' },
  ];

  return (
    <div className="space-y-6">
      {/* Section Header & Search Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-semibold text-teal-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              CareTruth AI · Service-Level Readiness Intelligence
              <span>·</span>
              {mode === 'demo' ? (
                <span className="text-amber-800 font-bold">DEMO DATA Sandbox</span>
              ) : (
                <span>Live Operational Facilities</span>
              )}
            </div>
            <h2 className="text-2xl font-bold text-[#0B1F3A] mt-1">
              Find Verified Healthcare Services
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-3xl leading-relaxed">
              A hospital marked &ldquo;OPEN&rdquo; does not guarantee every doctor, maternity, or oxygen
              unit is active. CareTruth clearly separates recent staff confirmations from expired or{' '}
              <strong>UNVERIFIED</strong> directory listings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRequestLocation}
              className="px-3 py-2 text-xs font-semibold bg-teal-50 border border-teal-300 text-teal-900 rounded-lg hover:bg-teal-100 inline-flex items-center gap-1.5"
            >
              <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
              {gpsCoords ? 'GPS Active' : 'Use My Location'}
            </button>
            <button
              type="button"
              onClick={() => void loadFacilities()}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        {/* Search & Dropdown Filters */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadFacilities();
          }}
          className="grid grid-cols-1 md:grid-cols-12 gap-3"
        >
          <div className="md:col-span-5 relative">
            <label htmlFor="caretruth-search" className="sr-only">
              Search facilities by name, city, taluk, or district
            </label>
            <input
              id="caretruth-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search hospital name, district, or taluk..."
              className="w-full h-10 pl-3 pr-9 text-sm border border-slate-300 rounded-lg bg-white"
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3" aria-hidden="true" />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="caretruth-service-select" className="sr-only">
              Required medical service
            </label>
            <select
              id="caretruth-service-select"
              value={selectedService}
              onChange={(e) => setSelectedService(e.target.value)}
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Configured Services</option>
              {CARETRUTH_SERVICE_CATALOG.map((svc) => (
                <option key={svc.serviceCode} value={svc.serviceCode}>
                  {svc.serviceName}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="caretruth-status-select" className="sr-only">
              Filter by verification status
            </label>
            <select
              id="caretruth-status-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="AVAILABLE">AVAILABLE</option>
              <option value="LIMITED">LIMITED</option>
              <option value="UNAVAILABLE">UNAVAILABLE</option>
              <option value="UNVERIFIED">UNVERIFIED</option>
              <option value="DISPUTED">DISPUTED</option>
            </select>
          </div>

          <button
            type="submit"
            className="md:col-span-1 h-10 px-3 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52]"
          >
            Find
          </button>
        </form>

        {/* Quick Service Pills */}
        <div className="flex flex-wrap gap-1.5">
          {quickServiceButtons.map((btn) => (
            <button
              key={btn.code}
              type="button"
              onClick={() => setSelectedService(btn.code)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                selectedService === btn.code
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </section>

      {/* Emergency Recall Notice */}
      <div className="bg-[#F3F7FC] border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="text-slate-700">
          <strong>Safety notice:</strong> CareTruth displays staff verification timestamps and never
          recommends urgent medical care solely by distance. In acute emergencies, do not wait for app
          updates:
        </span>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {EMERGENCY_HELPLINES.map((hl) => (
            <a
              key={hl.number}
              href={`tel:${hl.number}`}
              className="px-2.5 py-1 rounded bg-white border border-red-200 text-red-700 font-bold hover:bg-red-50 tabular-nums"
            >
              {hl.number} · {hl.label}
            </a>
          ))}
        </div>
      </div>

      {/* Alternative Verified Facilities Result Panel (AccessFallbackEngine) */}
      {(fallbackLoading || fallbackState) && (
        <section className="bg-white border border-blue-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <div className="text-xs font-semibold text-blue-800">
                CareTruth AccessFallbackEngine · Alternative Facility Search
              </div>
              <h3 className="text-lg font-bold text-[#0B1F3A]">
                {fallbackLoading
                  ? 'Checking verified alternatives...'
                  : `Alternatives for ${fallbackState?.result.requiredServiceName} (from ${fallbackState?.sourceFacilityName})`}
              </h3>
            </div>
            {!fallbackLoading && (
              <button
                type="button"
                onClick={() => setFallbackState(null)}
                className="p-1 text-slate-500 hover:text-slate-800"
                aria-label="Close alternatives panel"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {!fallbackLoading && fallbackState && (
            <div className="space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed">
                {fallbackState.result.emergencyGuidance.message}
              </p>

              {fallbackState.result.hasVerifiedAlternative ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {fallbackState.result.verifiedAlternatives.map((alt) => (
                    <div
                      key={`${alt.facility.id}-${alt.service.id}`}
                      className="border border-teal-200 bg-teal-50/40 rounded-xl p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-[#0B1F3A]">{alt.facility.name}</div>
                          <div className="text-xs text-slate-600">
                            {alt.facility.district} · {alt.facility.address}
                          </div>
                        </div>
                        <CareTruthStatusBadge status={alt.service.effectiveStatus} />
                      </div>
                      <div className="text-xs text-slate-700">{alt.priorityReason}</div>
                      {alt.service.capacityNote && (
                        <div className="text-xs text-slate-600">Capacity: {alt.service.capacityNote}</div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {alt.facility.contactPhone && (
                          <a
                            href={`tel:${alt.facility.contactPhone}`}
                            className="px-3 py-1.5 bg-teal-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1"
                          >
                            <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                            Call Desk ({alt.facility.contactPhone})
                          </a>
                        )}
                        {alt.facility.latitude && alt.facility.longitude && (
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${alt.facility.latitude},${alt.facility.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1"
                          >
                            <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                            Directions
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4 space-y-2">
                  <div className="text-sm font-bold text-red-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                    No Confirmed Verified Alternative Currently Available
                  </div>
                  <p className="text-xs text-red-900">
                    Unverified facilities are never promoted as confirmed care. Call emergency ambulance
                    <strong> 108</strong> or national emergency <strong>112</strong> immediately, or phone
                    a directory facility desk below before travelling.
                  </p>
                </div>
              )}

              {fallbackState.result.unverifiedCallAheadFacilities.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Unverified Facilities (Call Desk Ahead — Status NOT Confirmed):
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {fallbackState.result.unverifiedCallAheadFacilities.map((u) => (
                      <div
                        key={u.facilityId}
                        className="bg-white border border-slate-200 rounded px-2.5 py-1.5 flex items-center gap-2"
                      >
                        <span className="font-medium text-slate-800">{u.name}</span>
                        <CareTruthStatusBadge status={u.effectiveStatus} compact />
                        {u.contactPhone && (
                          <a
                            href={`tel:${u.contactPhone}`}
                            className="text-teal-700 font-semibold hover:underline"
                          >
                            {u.contactPhone}
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Facility Readiness Grid */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading verified facility service status...
        </div>
      ) : facilities.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
          <div className="text-base font-bold text-[#0B1F3A]">
            No Facilities Found for Selected Filters
          </div>
          <p className="text-xs text-slate-600 max-w-lg mx-auto">
            {mode === 'live'
              ? 'No live healthcare facilities have been registered in the CareTruth live database yet. Authorised Administrators can register official facilities in Admin Console, or explore DEMO DATA mode.'
              : 'Clear search filters or select All Services to inspect the CareTruth facility registry.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {facilities.map((fac) => {
            const highlightedServices =
              selectedService !== 'ALL'
                ? fac.services.filter((s) => s.serviceCode === selectedService)
                : fac.services.slice(0, 4);
            const focusSvc = highlightedServices[0] || fac.services[0];
            const needsAlternative =
              focusSvc &&
              (focusSvc.effectiveStatus === 'UNAVAILABLE' ||
                focusSvc.effectiveStatus === 'LIMITED' ||
                focusSvc.effectiveStatus === 'UNVERIFIED' ||
                focusSvc.effectiveStatus === 'DISPUTED');

            return (
              <article
                key={fac.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-teal-800 bg-teal-50 px-2 py-0.5 rounded">
                          {fac.facilityType}
                        </span>
                        {fac.isDemo && (
                          <span className="font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded">
                            DEMO DATA
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-[#0B1F3A] mt-1.5 flex items-center gap-1.5">
                        <Building2 className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                        <span>{fac.name}</span>
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {fac.district}
                        {fac.taluk ? ` · ${fac.taluk}` : ''} · {fac.address}
                      </p>
                    </div>
                    {typeof fac.distanceKm === 'number' && (
                      <span className="font-mono text-xs font-bold text-[#0B1F3A] bg-slate-100 px-2.5 py-1 rounded tabular-nums shrink-0">
                        ~{fac.distanceKm} km
                      </span>
                    )}
                  </div>

                  {/* Distinction: Directory vs Verified */}
                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Directory: {fac.officialDirectorySource}</span>
                    <span>
                      Confirmed: <strong>{fac.readinessSummary.availableCount}</strong> · Limited:{' '}
                      <strong>{fac.readinessSummary.limitedCount}</strong> · Unverified:{' '}
                      <strong>{fac.readinessSummary.unverifiedCount}</strong>
                    </span>
                  </div>

                  {/* Highlighted Service Readiness Cards */}
                  <div className="space-y-2">
                    {highlightedServices.map((svc) => (
                      <div
                        key={svc.id}
                        className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-bold text-slate-900">{svc.serviceName}</div>
                          <div className="flex items-center gap-2">
                            <CareTruthStatusBadge status={svc.effectiveStatus} />
                            <span className="text-[11px] text-slate-600 inline-flex items-center gap-1 tabular-nums">
                              <Clock className="w-3 h-3" aria-hidden="true" />
                              {formatCareTruthAge(
                                svc.minutesSinceVerification,
                                svc.lastVerifiedAt,
                                svc.isExpired,
                              )}
                            </span>
                          </div>
                        </div>

                        {svc.capacityNote && (
                          <div className="text-slate-700">Capacity: {svc.capacityNote}</div>
                        )}
                        {svc.restrictionNote && (
                          <div className="text-amber-900 font-medium">
                            Restriction: {svc.restrictionNote}
                          </div>
                        )}
                        {svc.unavailableReason && (
                          <div className="text-red-800 font-medium">
                            Reason: {svc.unavailableReason}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500">{svc.freshnessReason}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Action Strip */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200 text-xs">
                  {fac.contactPhone ? (
                    <a
                      href={`tel:${fac.contactPhone}`}
                      className="px-3 py-1.5 bg-[#0B1F3A] text-white font-semibold rounded-lg hover:bg-[#132d52] inline-flex items-center gap-1"
                    >
                      <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                      Call Desk
                    </a>
                  ) : (
                    <a
                      href={`tel:${fac.emergencyPhone || '108'}`}
                      className="px-3 py-1.5 bg-red-700 text-white font-semibold rounded-lg hover:bg-red-800 inline-flex items-center gap-1"
                    >
                      <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                      Emergency {fac.emergencyPhone || '108'}
                    </a>
                  )}

                  {fac.latitude && fac.longitude && (
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${fac.latitude},${fac.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 border border-slate-300 text-slate-800 font-medium rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
                    >
                      <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                      Directions
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => void openFacilityDetail(fac.id)}
                    className="px-3 py-1.5 border border-slate-300 text-slate-800 font-medium rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <History className="w-3.5 h-3.5" aria-hidden="true" />
                    All Services &amp; History
                  </button>

                  {needsAlternative && focusSvc && (
                    <button
                      type="button"
                      onClick={() => void findAlternativesFor(fac, focusSvc.serviceCode)}
                      className="px-3 py-1.5 bg-teal-700 text-white font-semibold rounded-lg hover:bg-teal-800"
                    >
                      Find Verified Alternative
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setReportNotice(null);
                      setReportTarget({
                        facility: fac,
                        serviceCode: focusSvc?.serviceCode || 'general_emergency',
                      });
                    }}
                    className="ml-auto px-2.5 py-1.5 text-amber-900 hover:bg-amber-50 rounded-lg font-medium inline-flex items-center gap-1"
                  >
                    <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                    Report Issue
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Facility Detail & History Modal */}
      {(detailLoading || detailFacility) && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl border border-slate-200 max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <div className="text-xs font-semibold text-teal-700">
                  {detailFacility?.facility.facilityCode} · Verified Facility Readiness Detail
                </div>
                <h3 className="text-xl font-bold text-[#0B1F3A] mt-0.5">
                  {detailLoading ? 'Loading...' : detailFacility?.facility.name}
                </h3>
                {detailFacility && (
                  <p className="text-xs text-slate-600 mt-0.5">
                    {detailFacility.facility.address} · Desk: {detailFacility.facility.contactPhone || 'Not listed'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailFacility(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
                aria-label="Close facility details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailFacility && (
              <>
                <div className="space-y-2.5">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">
                    Configured Healthcare Services ({detailFacility.facility.services.length})
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {detailFacility.facility.services.map((svc) => (
                      <div key={svc.id} className="border border-slate-200 rounded-lg p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{svc.serviceName}</span>
                          <CareTruthStatusBadge status={svc.effectiveStatus} compact />
                        </div>
                        <div className="text-slate-500">
                          {formatCareTruthAge(
                            svc.minutesSinceVerification,
                            svc.lastVerifiedAt,
                            svc.isExpired,
                          )}{' '}
                          {svc.currentShift ? `· ${svc.currentShift} shift` : ''}
                        </div>
                        {svc.capacityNote && <div>Capacity: {svc.capacityNote}</div>}
                        {svc.restrictionNote && (
                          <div className="text-amber-900">Restriction: {svc.restrictionNote}</div>
                        )}
                        {svc.unavailableReason && (
                          <div className="text-red-800">Reason: {svc.unavailableReason}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">
                    Verification History Timeline (Staff Privacy Protected)
                  </h4>
                  {detailFacility.history.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No staff verification entries have been submitted for this facility yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                      {detailFacility.history.map((h) => (
                        <li key={h.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-slate-900">{h.serviceName || h.serviceCode}</span>
                            {' · '}
                            <span className="font-mono">{h.previousStatus}</span> →{' '}
                            <CareTruthStatusBadge status={h.reportedStatus} compact />
                            {h.triggeredDispute && (
                              <span className="ml-2 text-orange-800 font-semibold">[Dispute Triggered]</span>
                            )}
                            <div className="text-slate-600 mt-0.5">
                              Role: {h.submittedByRole} · Shift: {h.shift}
                              {h.restrictionNote || h.unavailableReason
                                ? ` · ${h.restrictionNote || h.unavailableReason}`
                                : ''}
                            </div>
                          </div>
                          <span className="text-slate-500 tabular-nums">
                            {new Date(h.createdAt).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Citizen Report Incorrect Availability Modal */}
      {reportTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl border border-slate-200 max-w-xl w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <div className="text-xs font-semibold text-amber-800">
                  CareTruth Community Feedback Queue
                </div>
                <h3 className="text-lg font-bold text-[#0B1F3A]">
                  Report Incorrect Availability
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">{reportTarget.facility.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
                aria-label="Close report form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {reportNotice && (
              <div
                className={`rounded-lg p-3 text-xs border flex items-start gap-2 ${
                  reportNotice.ok
                    ? 'bg-teal-50 border-teal-200 text-teal-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {reportNotice.ok && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                <span>{reportNotice.text}</span>
              </div>
            )}

            <form onSubmit={handleSubmitReport} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Service Concerned</label>
                <select
                  value={reportTarget.serviceCode}
                  onChange={(e) =>
                    setReportTarget((prev) =>
                      prev ? { ...prev, serviceCode: e.target.value } : prev,
                    )
                  }
                  className="w-full h-9 px-3 border border-slate-300 rounded-lg bg-white"
                >
                  {CARETRUTH_SERVICE_CATALOG.map((svc) => (
                    <option key={svc.serviceCode} value={svc.serviceCode}>
                      {svc.serviceName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Report Category</label>
                <select
                  value={reportCategory}
                  onChange={(e) => setReportCategory(e.target.value)}
                  className="w-full h-9 px-3 border border-slate-300 rounded-lg bg-white"
                >
                  {CITIZEN_REPORT_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Approximate Visit / Incident Time
                </label>
                <input
                  type="text"
                  value={incidentTime}
                  onChange={(e) => setIncidentTime(e.target.value)}
                  placeholder="e.g., Today 11:30 AM"
                  className="w-full h-9 px-3 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  What Happened (Required) *
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={reportDesc}
                  onChange={(e) => setReportDesc(e.target.value)}
                  placeholder="Describe the access issue without entering private medical diagnoses..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Optional Supporting Note / Slip Reference
                </label>
                <input
                  type="text"
                  value={reportEvidence}
                  onChange={(e) => setReportEvidence(e.target.value)}
                  placeholder="Optional counter notice or time detail"
                  className="w-full h-9 px-3 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="border-t border-slate-200 pt-2 space-y-2">
                <input
                  type="text"
                  value={reportContact}
                  onChange={(e) => setReportContact(e.target.value)}
                  placeholder="Optional phone/email (only stored if consent checked)"
                  className="w-full h-9 px-3 border border-slate-300 rounded-lg"
                />
                <label className="flex items-start gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reportConsent}
                    onChange={(e) => setReportConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-700"
                  />
                  <span>
                    I consent to coordinator follow-up if needed. Citizen reports go into a review queue
                    and do not directly modify verified facility status.
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReportTarget(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingReport}
                  className="px-4 py-2 bg-[#0B1F3A] text-white font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50"
                >
                  {submittingReport ? 'Submitting...' : 'Submit Report for Review'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
