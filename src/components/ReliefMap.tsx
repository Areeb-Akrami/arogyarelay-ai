import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Building2,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  RotateCcw,
  Search,
  Star,
} from 'lucide-react';
import type { FacilitySearchResult, HealthcareRequestRecord, NearbyFacility } from '../types';

interface ReliefMapProps {
  requests: HealthcareRequestRecord[];
  byDistrict: Array<{ district: string; count: number; critical: number; high: number }>;
  onSelectCase: (id: number) => void;
  quotaExceeded: boolean;
}

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

const QUICK_AREAS = ['Madikeri', 'Belagavi', 'Mangaluru', 'Karwar', 'Bengaluru'] as const;

function effectivePriority(req: HealthcareRequestRecord): 'CRITICAL' | 'HIGH' | 'NORMAL' {
  return req.reviewedPriority || req.suggestedPriority;
}

function MapCameraController({
  target,
}: {
  target: { lat: number; lng: number; zoom: number; seq: number } | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map || !target) return;
    map.panTo({ lat: target.lat, lng: target.lng });
    map.setZoom(target.zoom);
  }, [map, target]);

  return null;
}

export function ReliefMap({
  requests,
  byDistrict,
  onSelectCase,
  quotaExceeded,
}: ReliefMapProps) {
  const [selectedMarker, setSelectedMarker] = useState<HealthcareRequestRecord | null>(null);
  const [selectedFacility, setSelectedFacility] = useState<NearbyFacility | null>(null);
  const [mapExpanded, setMapExpanded] = useState(false);

  // Live Medical Facilities Finder layer
  const [showFacilities, setShowFacilities] = useState(false);
  const [facilityType, setFacilityType] = useState<'all' | 'hospital' | 'clinic' | 'pharmacy'>('hospital');
  const [facilityQuery, setFacilityQuery] = useState('');
  const [facilityResult, setFacilityResult] = useState<FacilitySearchResult | null>(null);
  const [facilityLoading, setFacilityLoading] = useState(false);
  const [facilityError, setFacilityError] = useState<string | null>(null);
  const [cameraTarget, setCameraTarget] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    seq: number;
  } | null>(null);

  const mapSectionRef = useRef<HTMLDivElement | null>(null);

  const mappableRequests = useMemo(
    () => requests.filter((r) => typeof r.latitude === 'number' && typeof r.longitude === 'number'),
    [requests],
  );

  const defaultCenter = useMemo(() => {
    if (mappableRequests.length > 0) {
      const avgLat =
        mappableRequests.reduce((sum, r) => sum + (r.latitude ?? 0), 0) / mappableRequests.length;
      const avgLng =
        mappableRequests.reduce((sum, r) => sum + (r.longitude ?? 0), 0) / mappableRequests.length;
      return { lat: avgLat, lng: avgLng };
    }
    return { lat: 13.8, lng: 75.1 };
  }, [mappableRequests]);

  async function loadNearbyFacilities(
    overrideShow?: boolean,
    queryOverride?: string,
    typeOverride?: 'all' | 'hospital' | 'clinic' | 'pharmacy',
    coordsOverride?: { lat: number; lng: number } | null,
  ) {
    const shouldLoad = overrideShow ?? showFacilities;
    if (!shouldLoad) return;
    const activeQuery = coordsOverride ? '' : (queryOverride ?? facilityQuery).trim();
    const activeType = typeOverride ?? facilityType;

    setFacilityLoading(true);
    setFacilityError(null);
    setSelectedFacility(null);
    try {
      const params = new URLSearchParams({ type: activeType, limit: '9' });
      if (coordsOverride) {
        params.set('lat', String(coordsOverride.lat));
        params.set('lng', String(coordsOverride.lng));
      } else if (activeQuery) {
        params.set('q', activeQuery);
      } else {
        params.set('lat', String(defaultCenter.lat));
        params.set('lng', String(defaultCenter.lng));
      }
      const resp = await fetch(`/api/facilities/nearby?${params.toString()}`);
      const data = (await resp.json()) as FacilitySearchResult & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to load nearby facilities.');
      }
      setFacilityResult(data);
      if (data.resolvedCenter) {
        setCameraTarget({
          lat: data.resolvedCenter.lat,
          lng: data.resolvedCenter.lng,
          zoom: 13,
          seq: Date.now(),
        });
      }
    } catch (err) {
      setFacilityError(err instanceof Error ? err.message : 'Unable to search nearby facilities.');
    } finally {
      setFacilityLoading(false);
    }
  }

  function focusFacilityOnMap(fac: NearbyFacility) {
    setSelectedMarker(null);
    setSelectedFacility(fac);
    setCameraTarget({
      lat: fac.latitude,
      lng: fac.longitude,
      zoom: 15,
      seq: Date.now(),
    });
    mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function locateAndSearchFacilities() {
    if (!navigator.geolocation) {
      setFacilityError('Location Services are unavailable in this browser.');
      return;
    }
    setFacilityLoading(true);
    setFacilityError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        };
        setShowFacilities(true);
        setFacilityQuery('');
        void loadNearbyFacilities(true, '', facilityType, coords);
      },
      () => {
        setFacilityLoading(false);
        setFacilityError('Location permission declined; enter a city or district above instead.');
      },
      { enableHighAccuracy: false, timeout: 6500, maximumAge: 120000 },
    );
  }

  function resetMapOverview() {
    setSelectedFacility(null);
    setSelectedMarker(null);
    setCameraTarget({
      lat: defaultCenter.lat,
      lng: defaultCenter.lng,
      zoom: 6,
      seq: Date.now(),
    });
  }

  return (
    <section
      ref={mapSectionRef}
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0B1F3A] flex items-center gap-2">
            <MapPin className="w-5 h-5 text-teal-700" aria-hidden="true" />
            Geospatial Healthcare Demand Map (Authorised Relief View)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Displays reported request areas for authorised coordinators only. Unverified locations
            are explicitly labelled; hospitals, shelters, and road-safety statuses are never
            invented.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-sm bg-red-700 inline-block" aria-hidden="true" />
            CRITICAL
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-600 inline-block" aria-hidden="true" />
            HIGH
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-sm bg-teal-700 inline-block" aria-hidden="true" />
            NORMAL
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-700 inline-block" aria-hidden="true" />
            HOSPITAL / CLINIC
          </span>
        </div>
      </div>

      {/* Live Medical Facilities Layer Controls */}
      <div className="px-5 py-3 bg-[#F3F7FC] border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              const next = !showFacilities;
              setShowFacilities(next);
              if (next) {
                void loadNearbyFacilities(true);
              } else {
                setSelectedFacility(null);
                resetMapOverview();
              }
            }}
            className={`px-3 py-1.5 rounded-md font-semibold inline-flex items-center gap-1.5 transition-colors ${
              showFacilities
                ? 'bg-blue-700 text-white hover:bg-blue-800'
                : 'bg-white border border-slate-300 text-[#0B1F3A] hover:bg-slate-50'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
            {showFacilities ? 'Hide Medical Facilities Layer' : 'Show Nearby Hospitals & Clinics'}
          </button>

          {showFacilities && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadNearbyFacilities(true);
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <select
                aria-label="Facility type"
                value={facilityType}
                onChange={(e) => {
                  const nextType = e.target.value as 'all' | 'hospital' | 'clinic' | 'pharmacy';
                  setFacilityType(nextType);
                  void loadNearbyFacilities(true, facilityQuery, nextType);
                }}
                className="h-8 px-2 border border-slate-300 rounded bg-white text-slate-800"
              >
                <option value="hospital">Hospitals</option>
                <option value="clinic">Clinics / PHCs</option>
                <option value="pharmacy">Pharmacies</option>
                <option value="all">All Medical</option>
              </select>
              <input
                type="text"
                value={facilityQuery}
                onChange={(e) => setFacilityQuery(e.target.value)}
                placeholder="City / district (blank = map center)"
                className="h-8 px-2.5 border border-slate-300 rounded bg-white text-slate-800 w-52"
              />
              <button
                type="submit"
                disabled={facilityLoading}
                className="h-8 px-3 bg-[#0B1F3A] text-white font-semibold rounded hover:bg-[#132d52] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Search className="w-3 h-3" aria-hidden="true" />
                {facilityLoading ? 'Searching...' : 'Search Live'}
              </button>
              <button
                type="button"
                onClick={locateAndSearchFacilities}
                disabled={facilityLoading}
                className="h-8 px-2.5 bg-teal-700 text-white font-semibold rounded hover:bg-teal-800 inline-flex items-center gap-1 disabled:opacity-50"
              >
                <LocateFixed className="w-3 h-3" aria-hidden="true" />
                My Location
              </button>
            </form>
          )}
        </div>

        <div className="flex items-center gap-2">
          {showFacilities && (
            <button
              type="button"
              onClick={resetMapOverview}
              className="px-2.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 inline-flex items-center gap-1 font-medium"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Reset Zoom
            </button>
          )}
          <button
            type="button"
            onClick={() => setMapExpanded((v) => !v)}
            className="px-2.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 inline-flex items-center gap-1 font-medium"
          >
            {mapExpanded ? (
              <>
                <Minimize2 className="w-3 h-3" aria-hidden="true" />
                Standard Map
              </>
            ) : (
              <>
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
                Expand Map
              </>
            )}
          </button>
        </div>
      </div>

      {facilityError && (
        <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
          {facilityError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Interactive Google Map Viewport */}
        <div
          className={`lg:col-span-8 relative bg-slate-100 ${
            mapExpanded ? 'h-[560px] lg:h-[620px]' : 'h-[440px] lg:h-[480px]'
          }`}
          data-testid="relief-map-canvas"
        >
          {!MAPS_API_KEY || quotaExceeded ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
              <AlertCircle className="w-8 h-8 text-amber-700" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-900">
                {quotaExceeded
                  ? 'Google Maps tile quota temporarily reached'
                  : 'Google Maps API key not configured'}
              </div>
              <p className="text-xs text-slate-600 max-w-md">
                {quotaExceeded
                  ? 'Map tiles cannot render right now due to API quota limits. Use the Aggregated Demand panel, Live Medical Facilities directory below, and Case Queue to continue coordination.'
                  : 'Set VITE_GOOGLE_MAPS_API_KEY in environment settings to enable interactive map rendering.'}
              </p>
            </div>
          ) : (
            <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']} language="en" region="IN">
              <GoogleMap
                mapId="DEMO_MAP_ID"
                defaultCenter={defaultCenter}
                defaultZoom={6}
                gestureHandling="greedy"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                className="w-full h-full"
              >
                <MapCameraController target={cameraTarget} />

                {mappableRequests.map((req) => {
                  const priority = effectivePriority(req);
                  const bg =
                    priority === 'CRITICAL'
                      ? '#B91C1C'
                      : priority === 'HIGH'
                        ? '#B45309'
                        : '#0F766E';
                  const border =
                    priority === 'CRITICAL'
                      ? '#7F1D1D'
                      : priority === 'HIGH'
                        ? '#78350F'
                        : '#115E59';

                  return (
                    <AdvancedMarker
                      key={req.id}
                      position={{ lat: req.latitude!, lng: req.longitude! }}
                      title={`${req.referenceCode} (${priority})`}
                      onClick={() => {
                        setSelectedFacility(null);
                        setSelectedMarker(req);
                      }}
                    >
                      <Pin background={bg} borderColor={border} glyphColor="#FFFFFF" />
                    </AdvancedMarker>
                  );
                })}

                {showFacilities &&
                  (facilityResult?.facilities ?? []).map((fac) => (
                    <AdvancedMarker
                      key={fac.id}
                      position={{ lat: fac.latitude, lng: fac.longitude }}
                      title={`${fac.name} (${fac.category})`}
                      onClick={() => {
                        setSelectedMarker(null);
                        setSelectedFacility(fac);
                      }}
                    >
                      <Pin background="#1D4ED8" borderColor="#1E3A8A" glyphColor="#FFFFFF" glyph="+" />
                    </AdvancedMarker>
                  ))}

                {selectedFacility && (
                  <InfoWindow
                    position={{ lat: selectedFacility.latitude, lng: selectedFacility.longitude }}
                    onCloseClick={() => setSelectedFacility(null)}
                  >
                    <div className="p-1 max-w-xs space-y-1.5 text-slate-900">
                      <div className="text-[11px] font-semibold uppercase text-blue-700">
                        {selectedFacility.category} · {selectedFacility.distanceKm} km away
                      </div>
                      <div className="text-xs font-bold">{selectedFacility.name}</div>
                      <p className="text-xs text-slate-700">{selectedFacility.address}</p>
                      {selectedFacility.openNow !== null && (
                        <div
                          className={`text-[11px] font-semibold ${
                            selectedFacility.openNow ? 'text-teal-700' : 'text-amber-700'
                          }`}
                        >
                          {selectedFacility.openNow ? 'Listed Open' : 'Listed Closed'}
                        </div>
                      )}
                      <a
                        href={selectedFacility.directionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 mt-1 px-2.5 py-1 bg-[#0B1F3A] text-white text-xs font-medium rounded hover:bg-[#132d52]"
                      >
                        <Navigation className="w-3 h-3" aria-hidden="true" />
                        Open Directions
                      </a>
                    </div>
                  </InfoWindow>
                )}

                {selectedMarker &&
                  selectedMarker.latitude !== null &&
                  selectedMarker.longitude !== null && (
                    <InfoWindow
                      position={{ lat: selectedMarker.latitude, lng: selectedMarker.longitude }}
                      onCloseClick={() => setSelectedMarker(null)}
                    >
                      <div className="p-1 max-w-xs space-y-1.5 text-slate-900">
                        <div className="text-[11px] font-mono text-slate-500">
                          {selectedMarker.referenceCode} ·{' '}
                          <strong
                            className={
                              effectivePriority(selectedMarker) === 'CRITICAL'
                                ? 'text-red-700'
                                : effectivePriority(selectedMarker) === 'HIGH'
                                  ? 'text-amber-700'
                                  : 'text-teal-700'
                            }
                          >
                            {effectivePriority(selectedMarker)}
                          </strong>
                          {selectedMarker.isDemo ? ' · DEMO DATA' : ''}
                        </div>
                        <div className="text-xs font-semibold">{selectedMarker.district}</div>
                        <p className="text-xs text-slate-700 line-clamp-3">
                          {selectedMarker.reportedConcern}
                        </p>
                        <div className="text-[11px] text-slate-500">
                          Location status:{' '}
                          {selectedMarker.locationVerified
                            ? 'Device GPS verified'
                            : 'Unverified approximate district area'}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectCase(selectedMarker.id)}
                          className="mt-1 px-2.5 py-1 bg-[#0B1F3A] text-white text-xs font-medium rounded hover:bg-[#132d52]"
                        >
                          Open Case Record
                        </button>
                      </div>
                    </InfoWindow>
                  )}
              </GoogleMap>
            </APIProvider>
          )}
        </div>

        {/* Aggregated Demand & Official Layer Honesty Panel */}
        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-200 p-5 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#0B1F3A]">Aggregated Demand by Area</h3>
            {byDistrict.length === 0 ? (
              <p className="text-xs text-slate-500">No geographic requests recorded yet in this mode.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {byDistrict.map((d) => (
                  <li key={d.district} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-900">{d.district}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {d.critical} critical · {d.high} high
                      </div>
                    </div>
                    <div className="font-mono font-bold text-[#0B1F3A] tabular-nums">
                      {d.count} {d.count === 1 ? 'case' : 'cases'}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-600">
            <div className="font-semibold text-slate-800">Official Infrastructure Layers</div>
            <div>
              Live medical directory:{' '}
              <span className="text-slate-700">
                {showFacilities && facilityResult
                  ? `${facilityResult.facilities.length} facilities loaded below (${facilityResult.providerUsed === 'google_places' ? 'Google Places' : 'OpenStreetMap'})`
                  : 'Click "Show Nearby Hospitals & Clinics" above'}
              </span>
            </div>
            <div>
              Officially confirmed shelters:{' '}
              <span className="text-slate-500">
                Data currently unavailable (citizen-reported shelter text only)
              </span>
            </div>
            <div>
              Road / evacuation access status:{' '}
              <span className="text-slate-500">
                Not verified — never assume routes are safe without official local confirmation.
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Full-Width Spacious Live Medical Facilities Section */}
      {showFacilities && (
        <div className="border-t border-slate-200 bg-slate-50/70 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
                <Building2 className="w-5 h-5 text-blue-700" aria-hidden="true" />
                Live Medical Facilities Directory
                {facilityResult && (
                  <span className="text-xs font-medium text-slate-500">
                    ({facilityResult.facilities.length} results near {facilityResult.resolvedCenter.label})
                  </span>
                )}
              </h3>
              {facilityResult && (
                <p className="text-xs text-slate-500 mt-0.5">
                  Source:{' '}
                  {facilityResult.providerUsed === 'google_places' ? 'Google Places' : 'OpenStreetMap'} ·{' '}
                  {facilityResult.operationalCaveat}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 mr-1">Quick area:</span>
              {QUICK_AREAS.map((area) => (
                <button
                  key={area}
                  type="button"
                  onClick={() => {
                    setFacilityQuery(area);
                    void loadNearbyFacilities(true, area);
                  }}
                  className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    facilityQuery.toLowerCase() === area.toLowerCase()
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {area}
                </button>
              ))}
            </div>
          </div>

          {facilityLoading ? (
            <div className="py-8 text-center text-sm text-slate-500">
              Searching live medical facilities...
            </div>
          ) : !facilityResult || facilityResult.facilities.length === 0 ? (
            <div className="py-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-lg">
              No listed facilities found in this search area. Try entering a town or district name above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {facilityResult.facilities.map((fac) => {
                const isSelected = selectedFacility?.id === fac.id;
                return (
                  <article
                    key={fac.id}
                    className={`bg-white rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                      isSelected ? 'border-blue-600 ring-2 ring-blue-100' : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold uppercase">
                            {fac.category}
                          </span>
                          {fac.openNow !== null && (
                            <span
                              className={`px-2 py-0.5 rounded font-semibold ${
                                fac.openNow
                                  ? 'bg-teal-50 text-teal-800'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {fac.openNow ? 'Listed Open' : 'Listed Closed'}
                            </span>
                          )}
                          {fac.rating !== null && (
                            <span className="inline-flex items-center gap-0.5 text-slate-600 font-medium tabular-nums">
                              <Star className="w-3 h-3 text-amber-500 fill-amber-400" aria-hidden="true" />
                              {fac.rating}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded tabular-nums shrink-0">
                          {fac.distanceKm} km
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-[#0B1F3A] leading-snug">{fac.name}</h4>
                      <p className="text-xs text-slate-600 leading-relaxed">{fac.address}</p>
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => focusFacilityOnMap(fac)}
                        className="flex-1 h-9 px-3 text-xs font-semibold border border-slate-300 text-[#0B1F3A] rounded-lg hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
                      >
                        <MapPin className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                        Show on Map
                      </button>
                      <a
                        href={fac.directionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 h-9 px-3 text-xs font-semibold bg-[#0B1F3A] text-white rounded-lg hover:bg-[#132d52] inline-flex items-center justify-center gap-1.5"
                      >
                        <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                        Directions
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
