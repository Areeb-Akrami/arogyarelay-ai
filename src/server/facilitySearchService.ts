import type { FacilityCategory } from '../lib/agentIntents.ts';
import { canonicalizeDistrict } from '../lib/requestExtraction.ts';

export interface NearbyFacility {
  id: string;
  name: string;
  category: 'hospital' | 'clinic' | 'pharmacy';
  address: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  openNow: boolean | null;
  businessStatus: string;
  rating: number | null;
  directionsUrl: string;
  source: 'google_places' | 'openstreetmap';
}

export interface FacilitySearchResult {
  query: string;
  resolvedCenter: {
    lat: number;
    lng: number;
    label: string;
  };
  facilityType: FacilityCategory;
  facilities: NearbyFacility[];
  providerUsed: 'google_places' | 'openstreetmap';
  operationalCaveat: string;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

function buildDirectionsUrl(lat: number, lng: number, _name: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

const OPERATIONAL_CAVEAT =
  'Real-time map directory result. During disasters, road access and emergency bed capacity cannot be verified automatically—call 108/112 or verify locally before travelling.';

function getMapsApiKey(): string {
  return process.env['VITE_GOOGLE_MAPS_API_KEY']?.trim() ?? '';
}

interface GoogleGeocodeResp {
  status: string;
  results?: Array<{
    formatted_address?: string;
    geometry?: { location?: { lat: number; lng: number } };
  }>;
}

interface GooglePlacesResp {
  status: string;
  results?: Array<{
    place_id?: string;
    name?: string;
    formatted_address?: string;
    vicinity?: string;
    business_status?: string;
    rating?: number;
    opening_hours?: { open_now?: boolean };
    geometry?: { location?: { lat: number; lng: number } };
  }>;
}

async function geocodeWithGoogle(query: string, apiKey: string): Promise<{ lat: number; lng: number; label: string }> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&region=in&key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!resp.ok) throw new Error(`Google Geocoding HTTP ${resp.status}`);
  const data = (await resp.json()) as GoogleGeocodeResp;
  if (data.status !== 'OK' || !data.results?.[0]?.geometry?.location) {
    throw new Error(`Google Geocoding returned ${data.status}`);
  }
  return {
    lat: data.results[0].geometry.location.lat,
    lng: data.results[0].geometry.location.lng,
    label: data.results[0].formatted_address || query,
  };
}

function categorySearchTerm(category: FacilityCategory): { keyword?: string; googleType?: string } {
  if (category === 'pharmacy') return { googleType: 'pharmacy' };
  if (category === 'clinic') return { keyword: 'clinic', googleType: 'doctor' };
  if (category === 'all') return { keyword: 'hospital OR clinic OR pharmacy' };
  return { googleType: 'hospital' };
}

function inferFacilityCategory(name: string, requested: FacilityCategory): 'hospital' | 'clinic' | 'pharmacy' {
  if (requested === 'pharmacy' || /pharmacy|chemist|medicals?|medplus|apollo pharmacy/i.test(name)) {
    return 'pharmacy';
  }
  if (requested === 'clinic' || /clinic|phc|dispensary|polyclinic|health cent/i.test(name)) {
    return 'clinic';
  }
  return 'hospital';
}

async function searchWithGooglePlaces(params: {
  lat: number;
  lng: number;
  centerLabel: string;
  query: string;
  facilityType: FacilityCategory;
  limit: number;
  apiKey: string;
}): Promise<FacilitySearchResult> {
  const { lat, lng, centerLabel, query, facilityType, limit, apiKey } = params;
  const { keyword, googleType } = categorySearchTerm(facilityType);

  const searchUrl = new URL('https://maps.googleapis.com/maps/api/place/nearbysearch/json');
  searchUrl.searchParams.set('location', `${lat},${lng}`);
  searchUrl.searchParams.set('rankby', 'distance');
  if (keyword) searchUrl.searchParams.set('keyword', keyword);
  if (googleType) searchUrl.searchParams.set('type', googleType);
  searchUrl.searchParams.set('key', apiKey);

  const resp = await fetch(searchUrl.toString(), { signal: AbortSignal.timeout(7000) });
  if (!resp.ok) throw new Error(`Google Places HTTP ${resp.status}`);
  const data = (await resp.json()) as GooglePlacesResp;

  if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
    throw new Error(`Google Places returned ${data.status}`);
  }

  const facilities: NearbyFacility[] = (data.results ?? [])
    .filter((item) => item.geometry?.location && item.name)
    .slice(0, limit)
    .map((item, idx) => {
      const fLat = item.geometry!.location!.lat;
      const fLng = item.geometry!.location!.lng;
      const name = item.name!.trim();
      return {
        id: item.place_id || `gp-${idx}`,
        name,
        category: inferFacilityCategory(name, facilityType),
        address: item.vicinity || item.formatted_address || centerLabel,
        latitude: fLat,
        longitude: fLng,
        distanceKm: haversineKm(lat, lng, fLat, fLng),
        openNow: typeof item.opening_hours?.open_now === 'boolean' ? item.opening_hours.open_now : null,
        businessStatus: item.business_status || 'OPERATIONAL',
        rating: typeof item.rating === 'number' ? item.rating : null,
        directionsUrl: buildDirectionsUrl(fLat, fLng, name),
        source: 'google_places' as const,
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm);

  return {
    query,
    resolvedCenter: { lat, lng, label: centerLabel },
    facilityType,
    facilities,
    providerUsed: 'google_places',
    operationalCaveat: OPERATIONAL_CAVEAT,
  };
}

async function geocodeWithNominatim(query: string): Promise<{ lat: number; lng: number; label: string }> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`;
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'ArogyaRelayAI/1.0 (disaster-healthcare-coordination)' },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) throw new Error(`Nominatim HTTP ${resp.status}`);
  const data = (await resp.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
  if (!data?.[0]?.lat || !data?.[0]?.lon) {
    throw new Error(`Could not resolve location "${query}".`);
  }
  return {
    lat: Number.parseFloat(data[0].lat),
    lng: Number.parseFloat(data[0].lon),
    label: data[0].display_name || query,
  };
}

async function searchWithOpenStreetMap(params: {
  lat: number;
  lng: number;
  centerLabel: string;
  query: string;
  facilityType: FacilityCategory;
  limit: number;
}): Promise<FacilitySearchResult> {
  const { lat, lng, centerLabel, query, facilityType, limit } = params;
  const amenityFilter =
    facilityType === 'pharmacy'
      ? 'pharmacy'
      : facilityType === 'clinic'
        ? 'clinic|doctors'
        : facilityType === 'all'
          ? 'hospital|clinic|doctors|pharmacy'
          : 'hospital|clinic';

  const overpassQuery = `[out:json][timeout:10];(node["amenity"~"${amenityFilter}"](around:15000,${lat},${lng});way["amenity"~"${amenityFilter}"](around:15000,${lat},${lng}););out center 25;`;
  const resp = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(overpassQuery)}`,
    signal: AbortSignal.timeout(9000),
  });
  if (!resp.ok) throw new Error(`Overpass HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    elements?: Array<{
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }>;
  };

  const facilities: NearbyFacility[] = (data.elements ?? [])
    .map((el): NearbyFacility | null => {
      const fLat = el.lat ?? el.center?.lat;
      const fLng = el.lon ?? el.center?.lon;
      const name = el.tags?.['name']?.trim();
      if (!fLat || !fLng || !name) return null;
      const addrParts = [
        el.tags?.['addr:street'],
        el.tags?.['addr:suburb'],
        el.tags?.['addr:city'] || el.tags?.['addr:district'],
      ].filter(Boolean);
      const amenity = el.tags?.['amenity'] || 'hospital';
      const category: 'hospital' | 'clinic' | 'pharmacy' =
        amenity === 'pharmacy'
          ? 'pharmacy'
          : amenity === 'clinic' || amenity === 'doctors'
            ? 'clinic'
            : 'hospital';
      return {
        id: `osm-${el.id}`,
        name,
        category,
        address: addrParts.length > 0 ? addrParts.join(', ') : centerLabel,
        latitude: fLat,
        longitude: fLng,
        distanceKm: haversineKm(lat, lng, fLat, fLng),
        openNow: null,
        businessStatus: 'LISTED_IN_OSM',
        rating: null,
        directionsUrl: buildDirectionsUrl(fLat, fLng, name),
        source: 'openstreetmap' as const,
      };
    })
    .filter((f): f is NearbyFacility => f !== null)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);

  return {
    query,
    resolvedCenter: { lat, lng, label: centerLabel },
    facilityType,
    facilities,
    providerUsed: 'openstreetmap',
    operationalCaveat: OPERATIONAL_CAVEAT,
  };
}

export interface ReverseGeocodeResult {
  latitude: number;
  longitude: number;
  locationText: string;
  district: string;
  fullLabel: string;
  providerUsed: 'google_geocoding' | 'openstreetmap';
}

interface GoogleAddressComponent {
  long_name?: string;
  short_name?: string;
  types?: string[];
}

/**
 * Reverse-geocodes GPS coordinates into a clean town/city label and canonical Karnataka/regional district.
 */
export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeResult> {
  const apiKey = getMapsApiKey();

  if (apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY') {
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (resp.ok) {
        const data = (await resp.json()) as {
          status: string;
          results?: Array<{
            formatted_address?: string;
            address_components?: GoogleAddressComponent[];
          }>;
        };
        if (data.status === 'OK' && data.results && data.results.length > 0) {
          const top = data.results[0];
          const comps = top.address_components ?? [];
          const findComp = (typeName: string) =>
            comps.find((c) => c.types?.includes(typeName))?.long_name?.trim() || '';

          const sublocality = findComp('sublocality_level_1') || findComp('sublocality');
          const locality = findComp('locality');
          const admin3 = findComp('administrative_area_level_3');
          const admin2 = findComp('administrative_area_level_2');
          const city = locality || admin3;
          const state = findComp('administrative_area_level_1');

          const parts = Array.from(new Set([sublocality, city, state].filter(Boolean)));
          const locationText =
            parts.length > 0
              ? parts.join(', ')
              : top.formatted_address || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

          const safeAdmin2 = /\bdivision\b/i.test(admin2) ? '' : admin2;
          const district =
            canonicalizeDistrict(admin3) !== 'Unspecified'
              ? canonicalizeDistrict(admin3)
              : canonicalizeDistrict(locality) !== 'Unspecified'
                ? canonicalizeDistrict(locality)
                : canonicalizeDistrict(safeAdmin2) !== 'Unspecified'
                  ? canonicalizeDistrict(safeAdmin2)
                  : canonicalizeDistrict(top.formatted_address || '');

          return {
            latitude: lat,
            longitude: lng,
            locationText,
            district,
            fullLabel: top.formatted_address || locationText,
            providerUsed: 'google_geocoding',
          };
        }
      }
    } catch (err) {
      console.warn('Google Reverse Geocoding fallback to Nominatim:', err);
    }
  }

  const nomUrl = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&format=json`;
  const resp = await fetch(nomUrl, {
    headers: { 'User-Agent': 'ArogyaRelayAI/1.0 (disaster-healthcare-coordination)' },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) {
    throw new Error(`Reverse geocoding failed (HTTP ${resp.status})`);
  }
  const nom = (await resp.json()) as {
    display_name?: string;
    address?: {
      suburb?: string;
      village?: string;
      town?: string;
      city?: string;
      county?: string;
      state_district?: string;
      state?: string;
    };
  };
  const addr = nom.address ?? {};
  const locality = addr.suburb || addr.village || addr.town || addr.city || '';
  const stateDistrict = addr.state_district || addr.county || '';
  const state = addr.state || '';
  const parts = Array.from(new Set([locality, state].filter(Boolean)));
  const locationText =
    parts.length > 0 ? parts.join(', ') : nom.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

  const district =
    canonicalizeDistrict(stateDistrict) !== 'Unspecified'
      ? canonicalizeDistrict(stateDistrict)
      : canonicalizeDistrict(locality) !== 'Unspecified'
        ? canonicalizeDistrict(locality)
        : canonicalizeDistrict(nom.display_name || '');

  return {
    latitude: lat,
    longitude: lng,
    locationText,
    district,
    fullLabel: nom.display_name || locationText,
    providerUsed: 'openstreetmap',
  };
}

/**
 * Searches real-time hospitals, clinics, or pharmacies near a place name or GPS coordinates.
 * Uses Google Geocoding + Google Places API first, falling back to OpenStreetMap Nominatim + Overpass.
 */
export async function searchNearbyFacilities(params: {
  query?: string;
  lat?: number;
  lng?: number;
  facilityType?: FacilityCategory;
  limit?: number;
}): Promise<FacilitySearchResult> {
  const query = (params.query ?? '').trim();
  const facilityType = params.facilityType ?? 'hospital';
  const limit = Math.min(12, Math.max(1, params.limit ?? 6));
  const apiKey = getMapsApiKey();

  let lat = typeof params.lat === 'number' && Number.isFinite(params.lat) ? params.lat : null;
  let lng = typeof params.lng === 'number' && Number.isFinite(params.lng) ? params.lng : null;
  let centerLabel = query || (lat !== null && lng !== null ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : '');

  if (lat !== null && lng !== null && !query) {
    try {
      const rev = await reverseGeocodeCoordinates(lat, lng);
      centerLabel = rev.locationText;
    } catch {
      // Keep coordinate label if reverse geocode is unavailable
    }
  }

  if (lat === null || lng === null) {
    if (!query) {
      throw new Error('Provide a location name or GPS coordinates to search nearby facilities.');
    }
    if (apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY') {
      try {
        const geo = await geocodeWithGoogle(query, apiKey);
        lat = geo.lat;
        lng = geo.lng;
        centerLabel = geo.label;
      } catch (err) {
        console.warn('Google Geocoding fallback to Nominatim:', err);
      }
    }
    if (lat === null || lng === null) {
      const osmGeo = await geocodeWithNominatim(query);
      lat = osmGeo.lat;
      lng = osmGeo.lng;
      centerLabel = osmGeo.label;
    }
  }

  if (apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY') {
    try {
      const googleRes = await searchWithGooglePlaces({
        lat,
        lng,
        centerLabel,
        query: query || centerLabel,
        facilityType,
        limit,
        apiKey,
      });
      if (googleRes.facilities.length > 0) {
        return googleRes;
      }
    } catch (err) {
      console.warn('Google Places failed, falling back to OpenStreetMap Overpass:', err);
    }
  }

  return searchWithOpenStreetMap({
    lat,
    lng,
    centerLabel,
    query: query || centerLabel,
    facilityType,
    limit,
  });
}
