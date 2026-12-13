import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  ShieldAlert,
  X,
} from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase';
import type {
  AuditLogRecord,
  HealthcareRequestRecord,
  NotificationRecordItem,
  PriorityLevel,
  RequestStatus,
  RequestUpdateRecord,
} from '../types';

interface CaseDetailModalProps {
  requestId: number;
  onClose: () => void;
  onUpdated: () => void;
}

interface CasePayload {
  request: HealthcareRequestRecord;
  updates: RequestUpdateRecord[];
  notifications: NotificationRecordItem[];
  auditLogs: AuditLogRecord[];
  notificationProviders: {
    in_app: { configured: boolean; provider: string };
    sms: { configured: boolean; provider: string; missingEnvVars: string[] };
    email: { configured: boolean; provider: string; missingEnvVars: string[] };
    voice: { configured: boolean; provider: string; missingEnvVars: string[] };
  };
}

const STATUS_OPTIONS: RequestStatus[] = [
  'New',
  'Under Review',
  'Assistance Coordinated',
  'Follow-up Required',
  'Resolved',
];

export function CaseDetailModal({ requestId, onClose, onUpdated }: CaseDetailModalProps) {
  const [data, setData] = useState<CasePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [status, setStatus] = useState<RequestStatus>('New');
  const [reviewedPriority, setReviewedPriority] = useState<PriorityLevel>('NORMAL');
  const [overrideReason, setOverrideReason] = useState('');
  const [assignedWorkerName, setAssignedWorkerName] = useState('');
  const [note, setNote] = useState('');
  const [channels, setChannels] = useState<Array<'in_app' | 'sms' | 'email' | 'voice'>>(['in_app']);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function loadCase() {
    setLoading(true);
    setError(null);
    try {
      const resp = await optionalAuthFetch(`/api/requests/${requestId}`);
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Unable to load case details.');
      setData(json);
      setStatus(json.request.status);
      setReviewedPriority(json.request.reviewedPriority || json.request.suggestedPriority);
      setOverrideReason(json.request.overrideReason || '');
      setAssignedWorkerName(json.request.assignedWorkerName || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch case details.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCase();
  }, [requestId]);

  function toggleChannel(ch: 'in_app' | 'sms' | 'email' | 'voice') {
    setChannels((prev) => (prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch]));
  }

  async function handleSaveUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    setSaveError(null);
    setSaveMessage(null);

    if (note.trim().length < 2) {
      setSaveError('Please record a coordination note or explanation for the audit trail.');
      return;
    }

    const isPriorityChanged = reviewedPriority !== data.request.suggestedPriority;
    if (isPriorityChanged && overrideReason.trim().length < 3) {
      setSaveError(
        'Please enter a human override justification when changing priority from the deterministic suggestion.',
      );
      return;
    }

    setSaving(true);
    try {
      const resp = await optionalAuthFetch(`/api/requests/${requestId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          reviewedPriority,
          overrideReason: overrideReason.trim() || undefined,
          assignedWorkerName: assignedWorkerName.trim() || undefined,
          note: note.trim(),
          notifyChannels: channels.length > 0 ? channels : ['in_app'],
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Could not update case.');

      setNote('');
      setSaveMessage('Case updated and logged in the audit trail.');
      await loadCase();
      onUpdated();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save update.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#061325]/60 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Healthcare Request Case Record"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[90vh] overflow-y-auto shadow-2xl">
        {/* Top Modal Bar */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <span className="font-mono font-semibold text-slate-800">
                {data?.request.referenceCode || `Case #${requestId}`}
              </span>
              {data?.request.isDemo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold text-amber-800">DEMO DATA</span>
                </>
              )}
              {data && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Status: {data.request.status}</span>
                </>
              )}
            </div>
            <h2 className="text-xl font-bold text-[#0B1F3A] mt-0.5">
              Case Review &amp; Coordination Record
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close case details"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading case record...</div>
          ) : error || !data ? (
            <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-800">
              {error || 'Case not found.'}
            </div>
          ) : (
            <>
              {/* Priority Classification & Transparency Banner */}
              <div
                className={`rounded-xl border p-5 space-y-2 ${
                  (data.request.reviewedPriority || data.request.suggestedPriority) === 'CRITICAL'
                    ? 'bg-red-50 border-red-200'
                    : (data.request.reviewedPriority || data.request.suggestedPriority) === 'HIGH'
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    {(data.request.reviewedPriority || data.request.suggestedPriority) === 'CRITICAL' ? (
                      <AlertTriangle className="w-4 h-4 text-red-700" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-[#0B1F3A]" aria-hidden="true" />
                    )}
                    <span>
                      Effective Priority:{' '}
                      {data.request.reviewedPriority || data.request.suggestedPriority}
                    </span>
                    <span className="text-xs font-normal text-slate-600">
                      (Deterministic suggestion: {data.request.suggestedPriority}
                      {data.request.reviewedPriority
                        ? ` · Human reviewed: ${data.request.reviewedPriority}`
                        : ' · Awaiting human review'}
                      )
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {data.request.priorityExplanation}
                </p>
                {data.request.overrideReason && (
                  <p className="text-xs text-slate-800 font-medium">
                    Human Override Justification: {data.request.overrideReason}
                  </p>
                )}
              </div>

              {/* Extracted Details Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm border-b border-slate-200 pb-6">
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-[#0B1F3A]">Reported Healthcare Information</h3>
                  <dl className="space-y-2 text-xs">
                    <div>
                      <dt className="text-slate-500">Reported Concern</dt>
                      <dd className="text-slate-900 font-medium mt-0.5 leading-relaxed">
                        {data.request.reportedConcern}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Reported Warning Signs</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {data.request.warningSigns.length > 0
                          ? data.request.warningSigns.join(', ')
                          : 'None explicitly flagged'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Vulnerability Factors</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {data.request.vulnerabilities.length > 0
                          ? data.request.vulnerabilities.join(', ')
                          : 'None reported'}
                      </dd>
                    </div>
                    {data.request.voiceConsent && data.request.voiceTranscript && (
                      <div>
                        <dt className="text-slate-500">Consented Voice/Chat Transcript ({data.request.voiceProvider})</dt>
                        <dd className="mt-1 p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 whitespace-pre-line font-mono text-[11px]">
                          {data.request.voiceTranscript}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-[#0B1F3A]">Citizen &amp; Location Details</h3>
                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <dt className="text-slate-500">Name</dt>
                      <dd className="text-slate-900 font-medium mt-0.5">{data.request.personName}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Age Group</dt>
                      <dd className="text-slate-900 font-medium mt-0.5">{data.request.ageGroup}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Affected Individuals</dt>
                      <dd className="text-slate-900 font-medium tabular-nums mt-0.5">
                        {data.request.affectedCount}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Preferred Language</dt>
                      <dd className="text-slate-900 font-medium uppercase mt-0.5">
                        {data.request.preferredLanguage}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-500">Location &amp; District</dt>
                      <dd className="text-slate-900 font-medium mt-0.5">
                        {data.request.district} — {data.request.locationText}
                        <span className="block text-[11px] text-slate-500 font-normal mt-0.5">
                          {data.request.locationVerified
                            ? `Device GPS: ${data.request.latitude}, ${data.request.longitude}`
                            : 'Approximate / unverified coordinates'}
                        </span>
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-500">Shelter Information</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {data.request.shelterInfo || 'Not specified'}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-500">Contact (Consent Checked)</dt>
                      <dd className="text-slate-900 font-mono mt-0.5">
                        {data.request.contactConsent && data.request.contactDetails
                          ? data.request.contactDetails
                          : 'No consented contact provided'}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Human Review, Status Update & Notification Form */}
              <form
                onSubmit={handleSaveUpdate}
                className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-teal-700" aria-hidden="true" />
                    Human Review, Status Update &amp; Coordination Action
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Requests are never marked Resolved automatically.
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="case-status" className="block text-xs font-semibold text-slate-700 mb-1">
                      Case Status
                    </label>
                    <select
                      id="case-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as RequestStatus)}
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="case-priority" className="block text-xs font-semibold text-slate-700 mb-1">
                      Human-Reviewed Priority
                    </label>
                    <select
                      id="case-priority"
                      value={reviewedPriority}
                      onChange={(e) => setReviewedPriority(e.target.value as PriorityLevel)}
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="CRITICAL">CRITICAL</option>
                      <option value="HIGH">HIGH</option>
                      <option value="NORMAL">NORMAL</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="case-worker" className="block text-xs font-semibold text-slate-700 mb-1">
                      Assigned Relief Coordinator
                    </label>
                    <input
                      id="case-worker"
                      type="text"
                      value={assignedWorkerName}
                      onChange={(e) => setAssignedWorkerName(e.target.value)}
                      placeholder="Coordinator name or team"
                      className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>

                {reviewedPriority !== data.request.suggestedPriority && (
                  <div>
                    <label htmlFor="override-reason" className="block text-xs font-semibold text-amber-900 mb-1">
                      Priority Override Justification (Required — Logged in Audit Trail) *
                    </label>
                    <input
                      id="override-reason"
                      type="text"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Explain why human review overrides the deterministic suggestion..."
                      className="w-full h-10 px-3 text-sm border border-amber-300 rounded-lg bg-white"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="case-note" className="block text-xs font-semibold text-slate-700 mb-1">
                    Coordination Action / Follow-up Note *
                  </label>
                  <textarea
                    id="case-note"
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder='Describe exact action taken (e.g., "Called district PHC duty officer; follow-up scheduled in 30 mins"). Note: "Assistance Coordinated" records an action taken, not confirmed delivery.'
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  />
                </div>

                {/* Multi-channel Notification Selector */}
                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-semibold text-slate-700">
                    Citizen Status Notification Channels (Unconfigured channels report exact status honestly)
                  </legend>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {(['in_app', 'sms', 'email', 'voice'] as const).map((ch) => {
                      const info = data.notificationProviders[ch];
                      return (
                        <label
                          key={ch}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-200 rounded-md cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={channels.includes(ch)}
                            onChange={() => toggleChannel(ch)}
                            className="rounded border-slate-300 text-teal-700"
                          />
                          <span className="font-medium uppercase">{ch.replace('_', '-')}</span>
                          <span className={info.configured ? 'text-teal-700' : 'text-slate-400'}>
                            ({info.configured ? 'Ready' : 'Unconfigured'})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                {saveError && (
                  <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                    {saveError}
                  </div>
                )}
                {saveMessage && (
                  <div className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-3 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {saveMessage}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 bg-[#0B1F3A] text-white text-sm font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50"
                  >
                    {saving ? 'Recording Update...' : 'Save Coordination Update'}
                  </button>
                </div>
              </form>

              {/* Bottom 3 Columns: Follow-up History, Notifications, Audit Trail */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
                <div className="space-y-2.5">
                  <h4 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-slate-500" aria-hidden="true" />
                    Follow-up History ({data.updates.length})
                  </h4>
                  <ul className="space-y-2.5">
                    {data.updates.map((u) => (
                      <li key={u.id} className="border-b border-slate-100 pb-2">
                        <div className="text-slate-500 tabular-nums">
                          {new Date(u.createdAt).toLocaleString()} · {u.authorName}
                        </div>
                        <div className="text-slate-800 mt-0.5">{u.note}</div>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">
                    Notifications ({data.notifications.length})
                  </h4>
                  <ul className="space-y-2.5">
                    {data.notifications.map((n) => (
                      <li key={n.id} className="border-b border-slate-100 pb-2">
                        <div className="text-slate-500 tabular-nums">
                          {n.channel.toUpperCase()} ·{' '}
                          <strong
                            className={
                              n.deliveryStatus === 'delivered'
                                ? 'text-teal-700'
                                : n.deliveryStatus === 'sent'
                                  ? 'text-[#0B1F3A]'
                                  : 'text-red-700'
                            }
                          >
                            {n.deliveryStatus.toUpperCase()}
                          </strong>{' '}
                          · {n.recipientMasked}
                        </div>
                        <div className="text-slate-800 mt-0.5">{n.message}</div>
                        {n.providerError && (
                          <div className="text-red-700 mt-0.5">{n.providerError}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-sm font-bold text-[#0B1F3A]">
                    Audit Trail ({data.auditLogs.length})
                  </h4>
                  <ul className="space-y-2.5">
                    {data.auditLogs.map((a) => (
                      <li key={a.id} className="border-b border-slate-100 pb-2">
                        <div className="font-mono text-[11px] font-semibold text-slate-800">
                          {a.action}
                        </div>
                        <div className="text-slate-500 tabular-nums">
                          {new Date(a.createdAt).toLocaleString()} · {a.actorEmail || a.actorUid} (
                          {a.actorRole})
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
