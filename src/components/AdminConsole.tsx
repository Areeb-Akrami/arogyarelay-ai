import React, { useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ScrollText,
  Server,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/firebase';
import { AdminCareTruthPanel } from './AdminCareTruthPanel';
import type {
  AuditLogRecord,
  HealthGuidanceRecord,
  TrustedSourceRecord,
  UserProfile,
  UserRole,
} from '../types';

interface AdminConsoleProps {
  profile: UserProfile | null;
  onSignIn: () => void;
}

interface AdminOverviewData {
  isAdmin: boolean;
  sources: TrustedSourceRecord[];
  guidance: HealthGuidanceRecord[];
  auditLogs: AuditLogRecord[];
  profiles: UserProfile[];
  integrationHealth: {
    database: { name: string; status: string; detail: string };
    gemini: { name: string; status: string; detail: string };
    localModel?: { name: string; status: string; detail: string };
    gnani: { name: string; status: string; detail: string; missingEnvVars?: string[] };
    googleMaps: { name: string; status: string; detail: string };
    notifications: {
      in_app: { configured: boolean; provider: string; notes: string };
      sms: { configured: boolean; provider: string; missingEnvVars: string[] };
      email: { configured: boolean; provider: string; missingEnvVars: string[] };
      voice: { configured: boolean; provider: string; missingEnvVars: string[] };
    };
  };
}

export function AdminConsole({ profile, onSignIn }: AdminConsoleProps) {
  const [tab, setTab] = useState<'sources' | 'guidance' | 'caretruth' | 'users' | 'integrations' | 'audit'>('sources');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add verified guidance form
  const [showAddGuidance, setShowAddGuidance] = useState(false);
  const [newGuidance, setNewGuidance] = useState({
    topic: 'Safe drinking water',
    title: '',
    summary: '',
    body: '',
    sourceOrganization: '',
    sourceUrl: '',
    originalPublishedDate: '',
  });
  const [submittingGuidance, setSubmittingGuidance] = useState(false);

  async function loadOverview() {
    setLoading(true);
    setError(null);
    try {
      const resp = await optionalAuthFetch('/api/admin/overview');
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Failed to load administrator overview.');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, [profile?.uid, profile?.role]);

  async function handleUpdateSourceStatus(
    id: number,
    verificationStatus: 'verified' | 'review_required' | 'unavailable',
  ) {
    setFeedback(null);
    setError(null);
    try {
      const resp = await authFetch(`/api/admin/sources/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Update failed.');
      setFeedback(`Updated source verification status to "${verificationStatus}".`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Source update failed.');
    }
  }

  async function handleCreateGuidance(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setError(null);
    setSubmittingGuidance(true);
    try {
      const resp = await authFetch('/api/admin/guidance', {
        method: 'POST',
        body: JSON.stringify({
          ...newGuidance,
          originalPublishedDate: newGuidance.originalPublishedDate || 'Not stated on source',
          verificationStatus: 'verified',
          isPublished: true,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Could not publish guidance.');
      setFeedback('Verified health guidance published and recorded in audit log.');
      setShowAddGuidance(false);
      setNewGuidance({
        topic: 'Safe drinking water',
        title: '',
        summary: '',
        body: '',
        sourceOrganization: '',
        sourceUrl: '',
        originalPublishedDate: '',
      });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create verified guidance.');
    } finally {
      setSubmittingGuidance(false);
    }
  }

  async function handleToggleGuidanceVerification(
    item: HealthGuidanceRecord,
    verificationStatus: 'verified' | 'outdated' | 'unverified',
    isPublished: boolean,
  ) {
    setFeedback(null);
    setError(null);
    try {
      const resp = await authFetch(`/api/admin/guidance/${item.id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus, isPublished }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Failed to update guidance status.');
      setFeedback(`Updated "${item.title}" to ${verificationStatus} (${isPublished ? 'published' : 'unpublished'}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function handleRoleChange(userId: number, role: UserRole, assignedArea: string) {
    setFeedback(null);
    setError(null);
    try {
      const resp = await authFetch(`/api/admin/profiles/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role, assignedArea }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Role update failed.');
      setFeedback(`Updated user access to ${role} (${assignedArea}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    }
  }

  async function handleToggleSuspend(user: UserProfile) {
    setFeedback(null);
    setError(null);
    const nextSuspended = !Boolean(user.isSuspended);
    try {
      const resp = await authFetch(`/api/admin/profiles/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: user.role,
          assignedArea: user.assignedArea,
          isSuspended: nextSuspended,
        }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'Account status update failed.');
      setFeedback(
        `${nextSuspended ? 'Suspended' : 'Reactivated'} account ${user.email}.`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account status update failed.');
    }
  }

  const isAdmin = Boolean(data?.isAdmin);

  return (
    <div className="space-y-6">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-teal-700">
            Platform Governance · Source Verification · Role Access
          </div>
          <h1 className="text-3xl font-bold text-[#0B1F3A] tracking-tight mt-1">
            Administrator Console
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage approved primary health authorities, verified guidance curation, relief worker
            permissions, integration health, and accountability logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOverview()}
          className="px-4 py-2 text-sm font-medium bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 inline-flex items-center gap-2 self-start sm:self-auto"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          Refresh
        </button>
      </section>

      {!isAdmin && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 text-sm text-amber-950">
            <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-bold">Read-Only Governance Preview</div>
              <p className="text-xs text-amber-900 mt-0.5">
                Only authenticated Administrators may modify trusted sources, publish health
                guidance, or assign relief worker roles. Sign in with an Administrator account to
                unlock write controls.
              </p>
            </div>
          </div>
          {!profile && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-4 py-2 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52] whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              Admin Sign In
            </button>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
          {error}
        </div>
      )}
      {feedback && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 text-sm text-teal-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          {feedback}
        </div>
      )}

      {/* Segmented Console Navigation */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'sources', label: 'Trusted Sources', icon: ShieldCheck },
          { id: 'guidance', label: 'Verified Guidance', icon: FileCheck2 },
          { id: 'caretruth', label: 'Facilities & CareTruth', icon: Building2 },
          { id: 'users', label: 'Users & Roles', icon: Users },
          { id: 'integrations', label: 'Integration Health', icon: Server },
          { id: 'audit', label: 'Audit Logs', icon: ScrollText },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[#0B1F3A] text-white'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'caretruth' ? (
        <AdminCareTruthPanel profile={profile} onSignIn={onSignIn} />
      ) : loading || !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading governance records...
        </div>
      ) : (
        <>
          {/* TAB: TRUSTED SOURCES */}
          {tab === 'sources' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200">
                <h2 className="text-base font-bold text-[#0B1F3A]">
                  Authoritative Government &amp; International Health Sources ({data.sources.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Strict domain allowlist enforced server-side. Content from blogs, social media,
                  or unapproved domains is automatically rejected.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Authority &amp; Domain</th>
                      <th className="py-3 px-4">Jurisdiction</th>
                      <th className="py-3 px-4">Retrieval Method</th>
                      <th className="py-3 px-4">Last Checked</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {data.sources.map((src) => (
                      <tr key={src.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{src.organization}</div>
                          <a
                            href={src.baseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-teal-700 hover:underline inline-flex items-center gap-1 mt-0.5 font-mono"
                          >
                            {src.domain}
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        </td>
                        <td className="py-3 px-4 text-slate-700">{src.jurisdiction}</td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs">{src.retrievalMethod}</td>
                        <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                          {new Date(src.lastCheckedAt).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {isAdmin ? (
                            <select
                              aria-label={`Verification status for ${src.domain}`}
                              value={src.verificationStatus}
                              onChange={(e) =>
                                void handleUpdateSourceStatus(
                                  src.id,
                                  e.target.value as 'verified' | 'review_required' | 'unavailable',
                                )
                              }
                              className="h-8 px-2 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="verified">verified</option>
                              <option value="review_required">review_required</option>
                              <option value="unavailable">unavailable</option>
                            </select>
                          ) : (
                            <span
                              className={`font-semibold ${
                                src.verificationStatus === 'verified'
                                  ? 'text-teal-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {src.verificationStatus}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TAB: VERIFIED GUIDANCE */}
          {tab === 'guidance' && (
            <section className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-[#0B1F3A]">
                    Curated Health Guidance Records ({data.guidance.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Only verified records referencing approved primary URLs may remain published.
                  </p>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowAddGuidance((v) => !v)}
                    className="px-4 py-2 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52] inline-flex items-center gap-1.5 self-start sm:self-auto"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    {showAddGuidance ? 'Cancel' : 'Add Verified Guidance'}
                  </button>
                )}
              </div>

              {isAdmin && showAddGuidance && (
                <form
                  onSubmit={handleCreateGuidance}
                  className="bg-white border border-teal-200 rounded-xl p-6 space-y-4"
                >
                  <h3 className="text-sm font-bold text-[#0B1F3A]">
                    Ingest New Verified Official Health Guidance
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <label htmlFor="ng-topic" className="block text-xs font-semibold text-slate-700 mb-1">
                        Topic
                      </label>
                      <input
                        id="ng-topic"
                        type="text"
                        required
                        value={newGuidance.topic}
                        onChange={(e) => setNewGuidance((g) => ({ ...g, topic: e.target.value }))}
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="ng-org" className="block text-xs font-semibold text-slate-700 mb-1">
                        Source Organisation *
                      </label>
                      <input
                        id="ng-org"
                        type="text"
                        required
                        placeholder="e.g., World Health Organization (WHO)"
                        value={newGuidance.sourceOrganization}
                        onChange={(e) =>
                          setNewGuidance((g) => ({ ...g, sourceOrganization: e.target.value }))
                        }
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="ng-url" className="block text-xs font-semibold text-slate-700 mb-1">
                        Approved Official Source URL *
                      </label>
                      <input
                        id="ng-url"
                        type="url"
                        required
                        placeholder="https://www.who.int/..."
                        value={newGuidance.sourceUrl}
                        onChange={(e) => setNewGuidance((g) => ({ ...g, sourceUrl: e.target.value }))}
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="ng-date" className="block text-xs font-semibold text-slate-700 mb-1">
                        Original Publication / Update Date
                      </label>
                      <input
                        id="ng-date"
                        type="text"
                        placeholder="e.g., 2026-08-15"
                        value={newGuidance.originalPublishedDate}
                        onChange={(e) =>
                          setNewGuidance((g) => ({ ...g, originalPublishedDate: e.target.value }))
                        }
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ng-title" className="block text-xs font-semibold text-slate-700 mb-1">
                        Title *
                      </label>
                      <input
                        id="ng-title"
                        type="text"
                        required
                        value={newGuidance.title}
                        onChange={(e) => setNewGuidance((g) => ({ ...g, title: e.target.value }))}
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ng-summary" className="block text-xs font-semibold text-slate-700 mb-1">
                        Short Verified Summary *
                      </label>
                      <textarea
                        id="ng-summary"
                        rows={2}
                        required
                        value={newGuidance.summary}
                        onChange={(e) => setNewGuidance((g) => ({ ...g, summary: e.target.value }))}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ng-body" className="block text-xs font-semibold text-slate-700 mb-1">
                        Verified Guidance Body *
                      </label>
                      <textarea
                        id="ng-body"
                        rows={4}
                        required
                        value={newGuidance.body}
                        onChange={(e) => setNewGuidance((g) => ({ ...g, body: e.target.value }))}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={submittingGuidance}
                      className="px-5 py-2.5 bg-[#0B1F3A] text-white text-xs font-semibold rounded-lg hover:bg-[#132d52] disabled:opacity-50"
                    >
                      {submittingGuidance ? 'Validating & Saving...' : 'Validate Domain & Publish'}
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                      <th className="py-3 px-4">Article &amp; Topic</th>
                      <th className="py-3 px-4">Primary Authority</th>
                      <th className="py-3 px-4">Last Checked</th>
                      <th className="py-3 px-4">Status</th>
                      {isAdmin && <th className="py-3 px-4 text-right">Governance Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.guidance.map((g) => (
                      <tr key={g.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{g.title}</div>
                          <div className="text-slate-500 mt-0.5">{g.topic}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-slate-800">{g.sourceOrganization}</div>
                          <a
                            href={g.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-teal-700 hover:underline font-mono"
                          >
                            {g.sourceUrl}
                          </a>
                        </td>
                        <td className="py-3 px-4 tabular-nums whitespace-nowrap">
                          {new Date(g.lastCheckedAt).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              g.verificationStatus === 'verified' && g.isPublished
                                ? 'text-teal-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {g.verificationStatus} · {g.isPublished ? 'Published' : 'Hidden'}
                          </span>
                        </td>
                        {isAdmin && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {g.isPublished ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleToggleGuidanceVerification(g, 'outdated', false)
                                }
                                className="px-2.5 py-1 border border-amber-300 text-amber-800 rounded hover:bg-amber-50 font-medium"
                              >
                                Flag Outdated &amp; Unpublish
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleToggleGuidanceVerification(g, 'verified', true)
                                }
                                className="px-2.5 py-1 bg-teal-700 text-white rounded hover:bg-teal-800 font-medium"
                              >
                                Mark Verified &amp; Publish
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TAB: USERS & ROLES */}
          {tab === 'users' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200">
                <h2 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-teal-700" aria-hidden="true" />
                  Role-Based Access Control (RBAC)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Citizens can only submit and track their own requests. Relief Workers access
                  assigned operational areas. Administrators manage sources, guidance, and roles.
                </p>
              </div>
              {!isAdmin ? (
                <div className="p-8 text-center text-sm text-slate-600">
                  Sign in with an Administrator account to inspect and assign user roles.
                </div>
              ) : data.profiles.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No user profiles recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                        <th className="py-3 px-4">User</th>
                        <th className="py-3 px-4">Email</th>
                        <th className="py-3 px-4">Operational Area</th>
                        <th className="py-3 px-4">Role</th>
                        <th className="py-3 px-4">Account Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.profiles.map((u) => (
                        <tr key={u.id} className={u.isSuspended ? 'bg-red-50/40' : ''}>
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            {u.fullName || 'Unnamed User'}
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-700">{u.email}</td>
                          <td className="py-3 px-4 text-slate-700">{u.assignedArea}</td>
                          <td className="py-3 px-4">
                            <select
                              aria-label={`Role for ${u.email}`}
                              value={u.role}
                              onChange={(e) =>
                                void handleRoleChange(u.id, e.target.value as UserRole, u.assignedArea)
                              }
                              className="h-8 px-2 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="citizen">citizen</option>
                              <option value="relief_worker">relief_worker</option>
                              <option value="admin">admin</option>
                            </select>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              {u.isSuspended ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-800 border border-red-200">
                                  Suspended
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                                  Active
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={u.uid === profile?.uid}
                                onClick={() => void handleToggleSuspend(u)}
                                className={`h-7 px-2.5 rounded text-[11px] font-semibold border transition-colors disabled:opacity-40 ${
                                  u.isSuspended
                                    ? 'border-teal-300 text-teal-800 hover:bg-teal-50'
                                    : 'border-red-300 text-red-700 hover:bg-red-50'
                                }`}
                              >
                                {u.isSuspended ? 'Reactivate' : 'Suspend'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* TAB: INTEGRATION HEALTH */}
          {tab === 'integrations' && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                data.integrationHealth.database,
                data.integrationHealth.gemini,
                ...(data.integrationHealth.localModel ? [data.integrationHealth.localModel] : []),
                data.integrationHealth.gnani,
                data.integrationHealth.googleMaps,
              ].map((svc) => (
                <div key={svc.name} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#0B1F3A]">{svc.name}</h3>
                    <span
                      className={`text-xs font-semibold ${
                        svc.status === 'connected' ? 'text-teal-700' : 'text-amber-700'
                      }`}
                    >
                      {svc.status === 'connected' ? 'Configured' : 'Not Configured'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{svc.detail}</p>
                </div>
              ))}

              <div className="md:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0B1F3A]">
                  Notification Delivery Channels
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  {(
                    [
                      ['In-App Tracker', data.integrationHealth.notifications.in_app],
                      ['SMS (Twilio)', data.integrationHealth.notifications.sms],
                      ['Email (Resend)', data.integrationHealth.notifications.email],
                      ['Voice (Gnani.ai)', data.integrationHealth.notifications.voice],
                    ] as const
                  ).map(([label, cfg]) => (
                    <div key={label} className="border border-slate-200 rounded-lg p-3.5 space-y-1">
                      <div className="font-semibold text-slate-900">{label}</div>
                      <div className={cfg.configured ? 'text-teal-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {cfg.configured ? 'Ready' : 'Credentials Missing'}
                      </div>
                      <div className="text-slate-500">{cfg.provider}</div>
                      {'missingEnvVars' in cfg && cfg.missingEnvVars.length > 0 && (
                        <div className="font-mono text-[11px] text-slate-500 pt-1">
                          Needs: {cfg.missingEnvVars.join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* TAB: AUDIT LOGS */}
          {tab === 'audit' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200">
                <h2 className="text-base font-bold text-[#0B1F3A]">
                  Accountability &amp; Override Audit Log ({data.auditLogs.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every request creation, priority override, status update, and source governance
                  change is logged permanently.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Entity</th>
                      <th className="py-3 px-4">Actor &amp; Role</th>
                      <th className="py-3 px-4">Scope</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 tabular-nums whitespace-nowrap text-slate-600">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">
                          {log.action}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700">
                          {log.entityType}:{log.entityId}
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {log.actorEmail || log.actorUid} ({log.actorRole})
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-semibold">
                          {log.isDemo ? (
                            <span className="text-amber-800">DEMO DATA</span>
                          ) : (
                            <span className="text-teal-700">LIVE</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
