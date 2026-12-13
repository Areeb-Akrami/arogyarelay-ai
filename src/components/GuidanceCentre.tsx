import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CloudRain,
  ExternalLink,
  Languages,
  RefreshCw,
  Search,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HealthGuidanceRecord, SupportedLanguage } from '../types';

interface GuidanceCentreProps {
  language: SupportedLanguage;
}

interface WeatherObservation {
  district: string;
  available: boolean;
  temperatureC: number | null;
  precipitationMm: number | null;
  rainMm: number | null;
  windSpeedKmh: number | null;
  observedAt: string | null;
  source: string;
  sourceUrl: string;
  freshness: 'live' | 'unavailable';
  note: string;
}

interface OfficialFeedStatus {
  id: string;
  agency: string;
  category: string;
  portalUrl: string;
  status: 'manual_reference' | 'unavailable';
  freshnessLabel: string;
  lastCheckedAt: string;
  summary: string;
}

const TOPICS = [
  'ALL',
  'Safe drinking water',
  'Floodwater contamination',
  'Hygiene and sanitation',
  'Food safety',
  'Waterborne disease prevention',
  'Wound-care information',
  'When to seek medical attention',
  'General disaster-related health precautions',
];

export function GuidanceCentre({ language }: GuidanceCentreProps) {
  const [articles, setArticles] = useState<HealthGuidanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTopic, setSelectedTopic] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Adaptation (source-grounded simplify / translate) state per article ID
  const [adaptations, setAdaptations] = useState<
    Record<number, { loading: boolean; text?: string; disclaimer?: string; error?: string }>
  >({});
  const [speakingId, setSpeakingId] = useState<number | null>(null);

  // Advisories & Live Weather state
  const [advisories, setAdvisories] = useState<{
    fetchedAt: string;
    weather: WeatherObservation[];
    officialFeeds: OfficialFeedStatus[];
  } | null>(null);
  const [advisoriesLoading, setAdvisoriesLoading] = useState(true);

  async function loadGuidance() {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedTopic !== 'ALL') params.set('topic', selectedTopic);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      const resp = await fetch(`/api/guidance?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to load guidance.');
      setArticles(data.articles || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load verified guidance.');
    } finally {
      setLoading(false);
    }
  }

  async function loadAdvisories() {
    setAdvisoriesLoading(true);
    try {
      const resp = await fetch('/api/advisories');
      if (resp.ok) {
        const data = await resp.json();
        setAdvisories(data);
      }
    } catch {
      setAdvisories(null);
    } finally {
      setAdvisoriesLoading(false);
    }
  }

  useEffect(() => {
    void loadGuidance();
  }, [selectedTopic]);

  useEffect(() => {
    void loadAdvisories();
  }, []);

  async function handleAdapt(article: HealthGuidanceRecord, mode: 'simplify' | 'translate') {
    setAdaptations((prev) => ({ ...prev, [article.id]: { loading: true } }));
    try {
      const resp = await fetch(`/api/guidance/${article.id}/adapt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLanguage: language,
          mode,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to process verified guidance.');
      }
      setAdaptations((prev) => ({
        ...prev,
        [article.id]: {
          loading: false,
          text: data.adaptedText,
          disclaimer: data.disclaimer,
        },
      }));
    } catch (err) {
      setAdaptations((prev) => ({
        ...prev,
        [article.id]: {
          loading: false,
          error: err instanceof Error ? err.message : 'Adaptation unavailable.',
        },
      }));
    }
  }

  async function handleSpeak(article: HealthGuidanceRecord) {
    if (speakingId === article.id) {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }

    const adapted = adaptations[article.id]?.text;
    const textToRead = adapted || `${article.title}. ${article.summary}`;
    setSpeakingId(article.id);

    try {
      const resp = await fetch('/api/voice/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToRead, language }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const audio = new Audio(`data:${data.mimeType};base64,${data.audioBase64}`);
        audio.onended = () => setSpeakingId(null);
        audio.onerror = () => setSpeakingId(null);
        await audio.play();
        return;
      }
    } catch {
      // Fallback to browser speechSynthesis
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(textToRead);
      utter.lang = language === 'kn' ? 'kn-IN' : language === 'hi' ? 'hi-IN' : 'en-IN';
      utter.onend = () => setSpeakingId(null);
      utter.onerror = () => setSpeakingId(null);
      window.speechSynthesis.speak(utter);
    } else {
      setSpeakingId(null);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header & Source Verification Pledge */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="text-xs font-medium text-teal-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              Authoritative Primary Sources Only · Zero AI-Invented Medical Advice
            </div>
            <h1 className="text-3xl font-bold text-[#0B1F3A] tracking-tight">
              Verified Health Guidance Centre
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Every guidance record below is curated from primary Indian government or
              international health authorities (WHO, NDMA, MoHFW, NHM, NCDC, UNICEF, IFRC) with
              direct source links and verification dates. AI is used solely to simplify or assist
              translation of verified text while preserving its original meaning.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadGuidance();
            }}
            className="flex items-center gap-2 w-full lg:w-96"
          >
            <label htmlFor="guidance-search" className="sr-only">
              Search verified health guidance
            </label>
            <input
              id="guidance-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search water safety, wound care, fever..."
              className="flex-1 h-10 px-3.5 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="h-10 px-4 bg-[#0B1F3A] text-white text-sm font-medium rounded-lg hover:bg-[#132d52] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              Search
            </button>
          </form>
        </div>

        {/* Interactive Topic Filter Tabs */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
          {TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              onClick={() => setSelectedTopic(topic)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                selectedTopic === topic
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {topic === 'ALL' ? 'All Topics' : topic}
            </button>
          ))}
        </div>
      </section>

      {/* Honest Language Availability Disclosure */}
      {language !== 'en' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-950">
          <strong>Language transparency:</strong> Verified primary guidance documents are currently
          archived in English. Official verified {language === 'kn' ? 'Kannada' : 'Hindi'} editions
          are not yet stored for these records—you may use the{' '}
          <em>AI-Assisted Translation</em> action on any verified card to view a faithful rendering
          grounded strictly in the verified English source text.
        </div>
      )}

      {/* Articles Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="bg-white border border-slate-200 rounded-xl p-6 h-56 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-800">
          {error}
        </div>
      ) : articles.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
          <div className="text-base font-semibold text-slate-900">No verified guidance matches your filter</div>
          <p className="text-sm text-slate-600">
            Try clearing your search query or selecting All Topics. Unverified content is never published.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {articles.map((article) => {
            const adaptState = adaptations[article.id];
            return (
              <article
                key={article.id}
                className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3">
                  {/* Unboxed quiet metadata line (Zero-Pill Discipline) */}
                  <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-teal-700">{article.topic}</span>
                    <span aria-hidden="true">·</span>
                    <span>Verified Source</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      Checked {new Date(article.lastCheckedAt).toLocaleDateString()}
                    </span>
                  </div>

                  <h2 className="text-xl font-bold text-[#0B1F3A] leading-snug">
                    {article.title}
                  </h2>

                  <p className="text-sm font-medium text-slate-700 leading-relaxed">
                    {article.summary}
                  </p>

                  <div className="text-sm text-slate-600 leading-relaxed whitespace-pre-line pt-2 border-t border-slate-100">
                    {article.body}
                  </div>

                  {/* AI-Assisted Grounded Simplification / Translation Panel */}
                  {adaptState && (
                    <div className="bg-[#F3F7FC] border border-slate-200 rounded-lg p-4 space-y-2 mt-3">
                      {adaptState.loading ? (
                        <div className="text-xs text-slate-600">
                          Preparing source-grounded plain-language summary...
                        </div>
                      ) : adaptState.error ? (
                        <div className="text-xs text-red-700">{adaptState.error}</div>
                      ) : (
                        <>
                          <div className="text-xs font-semibold text-[#0B1F3A]">
                            Source-Grounded Adaptation ({language.toUpperCase()})
                          </div>
                          <div className="text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                            {adaptState.text}
                          </div>
                          <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                            {adaptState.disclaimer}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-3 pt-4 border-t border-slate-200">
                  <div className="text-xs text-slate-600 space-y-0.5">
                    <div>
                      <span className="font-semibold text-slate-800">Authority:</span>{' '}
                      {article.sourceOrganization}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800">Source Publication:</span>{' '}
                      {article.originalPublishedDate}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800">Original Source:</span>{' '}
                      <a
                        href={article.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-teal-700 underline hover:text-teal-900 inline-flex items-center gap-1 break-all"
                      >
                        {article.sourceUrl}
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSpeak(article)}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5"
                    >
                      {speakingId === article.id ? (
                        <>
                          <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                          Stop Audio
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Listen Aloud
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleAdapt(article, 'simplify')}
                      className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-800 rounded-md hover:bg-slate-200 inline-flex items-center gap-1.5"
                    >
                      Simplify Plain Language
                    </button>

                    {language !== 'en' && (
                      <button
                        type="button"
                        onClick={() => void handleAdapt(article, 'translate')}
                        className="px-3 py-1.5 text-xs font-medium bg-teal-50 text-teal-800 border border-teal-200 rounded-md hover:bg-teal-100 inline-flex items-center gap-1.5"
                      >
                        <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                        Translate to {language === 'kn' ? 'Kannada' : 'Hindi'} (AI-Assisted)
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Official Disaster & Weather Advisories (Honest Freshness & Availability) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl font-bold text-[#0B1F3A] flex items-center gap-2">
              <CloudRain className="w-5 h-5 text-teal-700" aria-hidden="true" />
              Weather Observations &amp; Official Agency Feed Status
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {advisories
                ? `Last checked: ${new Date(advisories.fetchedAt).toLocaleString()} · Never fabricated — unavailable feeds are disclosed explicitly.`
                : 'Checking meteorological and official portal status...'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAdvisories()}
            className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 self-start"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Status
          </button>
        </div>

        {advisoriesLoading ? (
          <div className="text-sm text-slate-500">Loading meteorological observations...</div>
        ) : !advisories ? (
          <div className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-4">
            Data currently unavailable.
          </div>
        ) : (
          <div className="space-y-6">
            {/* Live Weather Observations Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {advisories.weather.map((w) => (
                <div key={w.district} className="border border-slate-200 rounded-lg p-4 space-y-2">
                  <div className="text-xs font-semibold text-[#0B1F3A]">{w.district}</div>
                  {w.available ? (
                    <div className="space-y-1 text-xs text-slate-700 tabular-nums">
                      <div className="text-lg font-bold text-slate-900">
                        {w.rainMm ?? 0} mm <span className="text-xs font-normal text-slate-500">current rain</span>
                      </div>
                      <div>
                        Temp: {w.temperatureC}°C · Wind: {w.windSpeedKmh} km/h
                      </div>
                      <div className="text-[11px] text-teal-700 font-medium">
                        LIVE · {w.source}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-600 font-medium">
                      Data currently unavailable.
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500 leading-snug">{w.note}</p>
                </div>
              ))}
            </div>

            {/* Official Indian Agency Portals */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {advisories.officialFeeds.map((feed) => (
                <div
                  key={feed.id}
                  className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="text-xs text-slate-500">
                      {feed.category} ·{' '}
                      <span className="font-semibold text-amber-800">{feed.freshnessLabel}</span>
                    </div>
                    <h3 className="text-sm font-bold text-[#0B1F3A] mt-0.5">{feed.agency}</h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">{feed.summary}</p>
                  </div>
                  <a
                    href={feed.portalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-teal-700 hover:underline inline-flex items-center gap-1 mt-1"
                  >
                    Visit Official Portal ({feed.portalUrl})
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
