import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Bell,
  Download,
  Lock,
  Pill,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase';
import { ReliefMap } from './ReliefMap';
import { CaseDetailModal } from './CaseDetailModal';
import { ReliefCareTruthPanel } from './ReliefCareTruthPanel';
import type {
  AppMode,
  DashboardSummary,
  HealthcareRequestRecord,
  UserProfile,
} from '../types';

interface ReliefDashboardProps {
  mode: AppMode;
  profile: UserProfile | null;
  onSignIn: () => void;
  onSwitchToDemo: () => void;
  quotaExceeded: boolean;
}

export function ReliefDashboard({
  mode,
  profile,
  onSignIn,
  onSwitchToDemo,
  quotaExceeded,
}: ReliefDashboardProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [requests, setRequests] = useState<HealthcareRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [authBlockedMessage, setAuthBlockedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Filters & Command Center tools
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | 'CRITICAL' | 'HIGH' | 'NORMAL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [districtFilter, setDistrictFilter] = useState<string>('ALL');
  const [medicinesOnly, setMedicinesOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [newCriticalAlert, setNewCriticalAlert] = useState<HealthcareRequestRecord | null>(null);

  const [selectedCaseId, setSelectedCaseId] = useState<number | null>(null);
  const [workspaceView, setWorkspaceView] = useState<'coordination' | 'caretruth'>('coordination');
  const knownCriticalIdsRef = useRef<Set<number> | null>(null);

  function playAlertTone() {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(780, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {
      // Ignore browser audio autoplay restrictions
    }
  }

  function hasMedicineNeed(req: HealthcareRequestRecord): boolean {
    const text = [req.reportedConcern, ...req.vulnerabilities].join(' ').toLowerCase();
    return /(insulin|inhaler|blood pressure|bp |medicine|medication|prescription|ors|tablet|dialysis|essential medicines)/i.test(
      text,
    );
  }

  async function loadDashboard(options?: { silent?: boolean }) {
    if (!options?.silent) {
      setLoading(true);
    }
    setError(null);
    setAuthBlockedMessage(null);
    try {
      const qs = new URLSearchParams({ mode });
      if (priorityFilter !== 'ALL') qs.set('priority', priorityFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (districtFilter !== 'ALL') qs.set('district', districtFilter);
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());

      const [sumResp, reqResp] = await Promise.all([
        optionalAuthFetch(`/api/dashboard/summary?mode=${mode}`),
        optionalAuthFetch(`/api/requests?${qs.toString()}`),
      ]);

      if (sumResp.status === 401 || sumResp.status === 403) {
        const body = await sumResp.json();
        setAuthBlockedMessage(body.error || 'Authorised Relief Worker access required for Live Operations.');
        setSummary(null);
        setRequests([]);
        return;
      }

      if (!sumResp.ok || !reqResp.ok) {
        throw new Error('Unable to load coordination dashboard data.');
      }

      const [sumData, reqData] = await Promise.all([sumResp.json(), reqResp.json()]);
      const loadedRequests: HealthcareRequestRecord[] = reqData.requests || [];

      // Detect newly arrived CRITICAL requests on background refreshes
      const currentCritical = loadedRequests.filter(
        (r) => (r.reviewedPriority || r.suggestedPriority) === 'CRITICAL' && r.status !== 'Resolved',
      );
      if (knownCriticalIdsRef.current === null) {
        knownCriticalIdsRef.current = new Set(currentCritical.map((r) => r.id));
      } else if (options?.silent) {
        const freshCritical = currentCritical.find((r) => !knownCriticalIdsRef.current!.has(r.id));
        currentCritical.forEach((r) => knownCriticalIdsRef.current!.add(r.id));
        if (freshCritical) {
          setNewCriticalAlert(freshCritical);
          playAlertTone();
        }
      } else {
        knownCriticalIdsRef.current = new Set(currentCritical.map((r) => r.id));
      }

      setSummary(sumData);
      setRequests(loadedRequests);
    } catch (err) {
      if (!options?.silent) {
        setError(err instanceof Error ? err.message : 'Dashboard failed to load.');
      }
    } finally {
      if (!options?.silent) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    knownCriticalIdsRef.current = null;
    setNewCriticalAlert(null);
    void loadDashboard();
  }, [mode, profile?.uid, profile?.role, priorityFilter, statusFilter, districtFilter]);

  // 15s background polling for command center live awareness
  useEffect(() => {
    if (!autoRefresh || authBlockedMessage || selectedCaseId !== null) return;
    const timer = setInterval(() => {
      void loadDashboard({ silent: true });
    }, 15000);
    return () => clearInterval(timer);
  }, [autoRefresh, authBlockedMessage, selectedCaseId, mode, priorityFilter, statusFilter, districtFilter, searchQuery]);

  const visibleRequests = useMemo(() => {
    if (!medicinesOnly) return requests;
    return requests.filter(hasMedicineNeed);
  }, [requests, medicinesOnly]);

  function handleExportCsv() {
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    const headers = [
      'Reference',
      'Priority',
      'ReviewType',
      'Status',
      'District',
      'Location',
      'Shelter',
      'AffectedCount',
      'AssignedWorker',
      'ReportedConcern',
      'CreatedAt',
    ];
    const lines = [
      headers.join(','),
      ...visibleRequests.map((r) =>
        [
          r.referenceCode,
          r.reviewedPriority || r.suggestedPriority,
          r.reviewedPriority ? 'Human-Reviewed' : 'Suggested',
          r.status,
          r.district,
          r.locationText,
          r.shelterInfo,
          r.affectedCount,
          r.assignedWorkerName || 'Unassigned',
          r.reportedConcern,
          r.createdAt,
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `arogyarelay-${mode}-queue-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handlePrintHandover() {
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const win = window.open('', '_blank', 'width=980,height=740');
    if (!win) {
      window.print();
      return;
    }
    const rowsHtml = visibleRequests
      .map((r) => {
        const pri = r.reviewedPriority || r.suggestedPriority;
        return `<tr>
          <td><strong>${esc(r.referenceCode)}</strong><br/><small>${esc(new Date(r.createdAt).toLocaleString())}</small></td>
          <td><strong>${esc(pri)}</strong></td>
          <td>${esc(r.status)}<br/><small>${esc(r.assignedWorkerName || 'Unassigned')}</small></td>
          <td>${esc(r.district)}<br/><small>${esc(r.locationText)}</small></td>
          <td>${esc(r.reportedConcern)}</td>
        </tr>`;
      })
      .join('');
    win.document.write(`<!doctype html><html><head><title>ArogyaRelay AI Shift Handover</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;vertical-align:top}th{background:#f1f5f9}</style>
      </head><body>
      <h2>ArogyaRelay AI — Relief Shift Handover (${mode.toUpperCase()})</h2>
      <p>Generated: ${esc(new Date().toLocaleString())} | Visible Cases: ${visibleRequests.length} | Critical: ${summary?.critical ?? 0} | High: ${summary?.high ?? 0}</p>
      <table><thead><tr><th>Reference</th><th>Priority</th><th>Status &amp; Assignee</th><th>Location</th><th>Concern</th></tr></thead>
      <tbody>${rowsHtml}</tbody></table></body></html>`);
    win.document.close();
    win.focus();
    win.print();
  }

  const priorityChartData = summary
    ? [
        { name: 'CRITICAL', count: summary.critical, fill: '#B91C1C' },
        { name: 'HIGH', count: summary.high, fill: '#B45309' },
        { name: 'NORMAL', count: summary.normal, fill: '#0F766E' },
      ]
    : [];

  const availableDistricts = summary
    ? ['ALL', ...summary.byDistrict.map((d) => d.district)]
    : ['ALL'];

  return (
    <div className="space-y-8">
      {/* Workspace View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setWorkspaceView('coordination')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              workspaceView === 'coordination'
                ? 'bg-[#0B1F3A] text-white'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            Coordination Queue &amp; Map
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceView('caretruth')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 ${
              workspaceView === 'caretruth'
                ? 'bg-teal-700 text-white'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            CareTruth Readiness &amp; Staff Portal
          </button>
        </div>
      </div>

      {workspaceView === 'caretruth' ? (
        <ReliefCareTruthPanel
          mode={mode}
          profile={profile}
          quotaExceeded={quotaExceeded}
          onSignIn={onSignIn}
        />
      ) : authBlockedMessage ? (
        <section className="bg-white border border-slate-200 rounded-xl p-8 max-w-2xl mx-auto text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-[#F3F7FC] text-[#0B1F3A] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-[#0B1F3A]">
              Authorised Relief Coordinator Access Required
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">{authBlockedMessage}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {!profile && (
              <button
                type="button"
                onClick={onSignIn}
                className="px-5 py-2.5 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg hover:bg-[#132d52]"
              >
                Sign In with Google
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchToDemo}
              className="px-5 py-2.5 border border-slate-300 text-slate-800 text-sm font-semibold rounded-lg hover:bg-slate-50"
            >
              Explore Demo Mode (Synthetic Data)
            </button>
          </div>
        </section>
      ) : (
        <>
      {/* Header Row */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-teal-700">
            Relief Worker Coordination Command
            <span aria-hidden="true"> · </span>
            {mode === 'demo' ? (
              <span className="font-bold text-amber-800">DEMO DATA (Isolated Synthetic Records)</span>
            ) : (
              <span>Live Operational Database</span>
            )}
          </div>
          <h1 className="text-3xl font-bold text-[#0B1F3A] tracking-tight mt-1">
            Disaster Healthcare Coordination Dashboard
          </h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {summary
              ? `Database snapshot updated: ${new Date(summary.generatedAt).toLocaleString()} · Every figure is computed live from PostgreSQL.`
              : 'Loading live database counts...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`px-3 py-2 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 whitespace-nowrap ${
              autoRefresh
                ? 'border-teal-300 bg-teal-50 text-teal-900'
                : 'border-slate-300 bg-white text-slate-600'
            }`}
          >
            <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            Live Poll (15s) {autoRefresh ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={visibleRequests.length === 0}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handlePrintHandover}
            disabled={visibleRequests.length === 0}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            Handover Sheet
          </button>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Queue
          </button>
        </div>
      </section>

      {newCriticalAlert && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-sm text-red-900">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong>New CRITICAL Request Arrived:</strong>{' '}
              <span className="font-mono">{newCriticalAlert.referenceCode}</span> ({newCriticalAlert.district}) —{' '}
              {newCriticalAlert.reportedConcern.slice(0, 120)}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSelectedCaseId(newCriticalAlert.id);
                setNewCriticalAlert(null);
              }}
              className="px-3 py-1.5 bg-red-700 text-white text-xs font-semibold rounded-lg hover:bg-red-800"
            >
              Inspect Case
            </button>
            <button
              type="button"
              onClick={() => setNewCriticalAlert(null)}
              className="px-2.5 py-1.5 text-xs font-medium text-red-800 hover:underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* 8 Database-Backed KPI Counters (Flat single-elevation strip, tabular-nums) */}
      <section aria-label="Operational KPI Summary" className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Total Requests', value: summary?.total ?? 0, tone: 'text-[#0B1F3A]' },
          { label: 'Critical Priority', value: summary?.critical ?? 0, tone: 'text-red-700' },
          { label: 'High Priority', value: summary?.high ?? 0, tone: 'text-amber-700' },
          { label: 'Normal Priority', value: summary?.normal ?? 0, tone: 'text-teal-700' },
          { label: 'Awaiting Review', value: summary?.awaitingReview ?? 0, tone: 'text-[#0B1F3A]' },
          {
            label: 'Assistance Coordinated',
            value: summary?.assistanceCoordinated ?? 0,
            tone: 'text-teal-700',
          },
          {
            label: 'Follow-up Required',
            value: summary?.followUpRequired ?? 0,
            tone: 'text-amber-700',
          },
          { label: 'Resolved Cases', value: summary?.resolved ?? 0, tone: 'text-slate-700' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
            <div className={`text-2xl sm:text-3xl font-bold font-mono tabular-nums mt-1.5 ${kpi.tone}`}>
              {loading ? '—' : kpi.value}
            </div>
          </div>
        ))}
      </section>

      {/* Interactive Geospatial Map */}
      <ReliefMap
        requests={requests}
        byDistrict={summary?.byDistrict ?? []}
        onSelectCase={(id) => setSelectedCaseId(id)}
        quotaExceeded={quotaExceeded}
      />

      {/* Real Database Analytics Charts (Recharts) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A]">Priority Distribution</h2>
            <p className="text-xs text-slate-500">
              Effective case priority (incorporating human coordinator overrides)
            </p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={priorityChartData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={56}>
                  {priorityChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A]">Case Workflow Status Breakdown</h2>
            <p className="text-xs text-slate-500">
              Live database distribution across all five coordination states
            </p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary?.byStatus ?? []}
                margin={{ top: 8, right: 16, left: -16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#475569' }} interval={0} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip />
                <Bar dataKey="count" fill="#0B1F3A" radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Filterable Healthcare Request Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#0B1F3A]">Incoming Healthcare Request Queue</h2>
              <p className="text-xs text-slate-500">
                Sorted by severity (CRITICAL → HIGH → NORMAL), then newest submission.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadDashboard();
              }}
              className="flex items-center gap-2"
            >
              <label htmlFor="queue-search" className="sr-only">
                Search cases by reference number, location, or symptoms
              </label>
              <input
                id="queue-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search reference, district, symptom..."
                className="h-9 px-3 text-sm border border-slate-300 rounded-lg w-60 sm:w-72"
              />
              <button
                type="submit"
                className="h-9 px-3.5 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52] inline-flex items-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                Filter
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Priority Segmented Filter */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'CRITICAL', 'HIGH', 'NORMAL'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriorityFilter(p)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    priorityFilter === p
                      ? 'bg-white text-[#0B1F3A] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p === 'ALL' ? 'All Priorities' : p}
                </button>
              ))}
            </div>

            <label htmlFor="status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="New">New</option>
              <option value="Under Review">Under Review</option>
              <option value="Assistance Coordinated">Assistance Coordinated</option>
              <option value="Follow-up Required">Follow-up Required</option>
              <option value="Resolved">Resolved</option>
            </select>

            <label htmlFor="district-filter" className="sr-only">
              Filter by district
            </label>
            <select
              id="district-filter"
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="h-8 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {availableDistricts.map((d) => (
                <option key={d} value={d}>
                  {d === 'ALL' ? 'All Districts' : d}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setMedicinesOnly((v) => !v)}
              className={`h-8 px-3 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors ${
                medicinesOnly
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Pill className="w-3.5 h-3.5" aria-hidden="true" />
              Medicines Needed
            </button>
          </div>
        </div>

        {/* High-Density Data Table */}
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading healthcare requests...</div>
          ) : visibleRequests.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <ShieldAlert className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-900">No requests match your filters</div>
              <p className="text-xs text-slate-500">
                {mode === 'live'
                  ? 'No live operational requests have been submitted yet matching these filters.'
                  : 'Clear filters to inspect the demonstration scenarios.'}
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Location &amp; Shelter</th>
                  <th className="py-3 px-4">Reported Need &amp; Vulnerabilities</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRequests.map((req) => {
                  const priority = req.reviewedPriority || req.suggestedPriority;
                  const medFlag = hasMedicineNeed(req);
                  return (
                    <tr key={req.id} className="hover:bg-slate-50/80 transition-colors align-top">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-[#0B1F3A]">
                          {req.referenceCode}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          {new Date(req.createdAt).toLocaleString()}
                        </div>
                        {req.isDemo && (
                          <div className="text-[10px] font-bold text-amber-800 mt-0.5">DEMO DATA</div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div
                          className={`text-xs font-bold ${
                            priority === 'CRITICAL'
                              ? 'text-red-700'
                              : priority === 'HIGH'
                                ? 'text-amber-700'
                                : 'text-teal-700'
                          }`}
                        >
                          {priority}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {req.reviewedPriority ? 'Human reviewed' : 'Suggested'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 max-w-[220px]">
                        <div className="font-medium text-slate-900 text-xs">{req.district}</div>
                        <div className="text-xs text-slate-600 line-clamp-2 mt-0.5">
                          {req.locationText}
                        </div>
                        {req.shelterInfo && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{req.shelterInfo}</div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 max-w-md">
                        <div className="text-xs text-slate-900 leading-relaxed line-clamp-2">
                          {req.reportedConcern}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 tabular-nums flex flex-wrap items-center gap-1.5">
                          <span>
                            {req.affectedCount} affected
                            {req.vulnerabilities.length > 0
                              ? ` · ${req.vulnerabilities.join(', ')}`
                              : ''}
                          </span>
                          {medFlag && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-800 font-semibold text-[10px]">
                              <Pill className="w-2.5 h-2.5" aria-hidden="true" />
                              Medicines Needed
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="text-xs font-semibold text-slate-900">{req.status}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {req.assignedWorkerName || 'Unassigned'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedCaseId(req.id)}
                          aria-label={`Review case ${req.referenceCode}`}
                          className="px-3 py-1.5 bg-[#0B1F3A] text-white text-xs font-medium rounded-md hover:bg-[#132d52]"
                        >
                          Review Case
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Recent Coordination Audit Activity */}
      {summary && summary.recentActivity.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-base font-bold text-[#0B1F3A]">Recent Accountability Log</h2>
          <ul className="divide-y divide-slate-100 text-xs">
            {summary.recentActivity.slice(0, 6).map((log) => (
              <li key={log.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-[#0B1F3A]">{log.action}</span>
                  <span className="text-slate-400"> · </span>
                  <span className="font-mono text-slate-700">{log.entityId}</span>
                  <span className="text-slate-400"> · </span>
                  <span className="text-slate-600">{log.actorEmail || log.actorUid}</span>
                </div>
                <div className="text-slate-500 tabular-nums">
                  {new Date(log.createdAt).toLocaleString()}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {selectedCaseId !== null && (
        <CaseDetailModal
          requestId={selectedCaseId}
          onClose={() => setSelectedCaseId(null)}
          onUpdated={() => void loadDashboard()}
        />
      )}
        </>
      )}
    </div>
  );
}
