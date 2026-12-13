export interface WeatherObservation {
  district: string;
  latitude: number;
  longitude: number;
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

export interface OfficialFeedStatus {
  id: string;
  agency: string;
  category: string;
  portalUrl: string;
  status: 'manual_reference' | 'unavailable';
  freshnessLabel: string;
  lastCheckedAt: string;
  summary: string;
}

const MONITORED_DISTRICTS = [
  { district: 'Kodagu (Madikeri)', latitude: 12.4244, longitude: 75.7382 },
  { district: 'Dakshina Kannada (Mangaluru)', latitude: 12.9141, longitude: 74.856 },
  { district: 'Belagavi', latitude: 15.8497, longitude: 74.4977 },
  { district: 'Uttara Kannada (Karwar)', latitude: 14.8136, longitude: 74.1297 },
];

interface CachedAdvisories {
  fetchedAt: number;
  weather: WeatherObservation[];
  officialFeeds: OfficialFeedStatus[];
}

let cache: CachedAdvisories | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

export async function getDisasterAdvisories(): Promise<{
  fetchedAt: string;
  weather: WeatherObservation[];
  officialFeeds: OfficialFeedStatus[];
}> {
  const now = Date.now();
  if (cache && now - cache.fetchedAt < CACHE_TTL_MS) {
    return {
      fetchedAt: new Date(cache.fetchedAt).toISOString(),
      weather: cache.weather,
      officialFeeds: cache.officialFeeds,
    };
  }

  const checkedIso = new Date().toISOString();

  // Attempt live meteorological observation fetch from Open-Meteo (open, real, verifiable API)
  const weather: WeatherObservation[] = await Promise.all(
    MONITORED_DISTRICTS.map(async (d) => {
      try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${d.latitude}&longitude=${d.longitude}&current=temperature_2m,precipitation,rain,wind_speed_10m&timezone=Asia%2FKolkata`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = (await resp.json()) as {
          current?: {
            time?: string;
            temperature_2m?: number;
            precipitation?: number;
            rain?: number;
            wind_speed_10m?: number;
          };
        };
        if (!data.current) throw new Error('Empty payload');
        return {
          district: d.district,
          latitude: d.latitude,
          longitude: d.longitude,
          available: true,
          temperatureC: data.current.temperature_2m ?? null,
          precipitationMm: data.current.precipitation ?? null,
          rainMm: data.current.rain ?? null,
          windSpeedKmh: data.current.wind_speed_10m ?? null,
          observedAt: data.current.time ?? checkedIso,
          source: 'Open-Meteo Meteorological API',
          sourceUrl: 'https://open-meteo.com/',
          freshness: 'live' as const,
          note: 'Live model observation — verify official red/orange warnings directly with IMD.',
        };
      } catch {
        return {
          district: d.district,
          latitude: d.latitude,
          longitude: d.longitude,
          available: false,
          temperatureC: null,
          precipitationMm: null,
          rainMm: null,
          windSpeedKmh: null,
          observedAt: null,
          source: 'Open-Meteo Meteorological API',
          sourceUrl: 'https://open-meteo.com/',
          freshness: 'unavailable' as const,
          note: 'Data currently unavailable.',
        };
      }
    }),
  );

  // Official government portals: honestly disclose that no unauthenticated JSON API is connected
  const officialFeeds: OfficialFeedStatus[] = [
    {
      id: 'imd-warnings',
      agency: 'India Meteorological Department (IMD)',
      category: 'Official Weather & Cyclone Warnings',
      portalUrl: 'https://mausam.imd.gov.in/',
      status: 'manual_reference',
      freshnessLabel: 'Official portal link — live API feed not configured',
      lastCheckedAt: checkedIso,
      summary:
        'Live district colour-coded weather warnings must be verified directly on the official IMD Mausam portal. Data currently unavailable via automated JSON feed.',
    },
    {
      id: 'cwc-rivers',
      agency: 'Central Water Commission (CWC)',
      category: 'River Level & Flood Forecast Bulletin',
      portalUrl: 'https://cwc.gov.in/',
      status: 'unavailable',
      freshnessLabel: 'Data currently unavailable via live API',
      lastCheckedAt: checkedIso,
      summary:
        'Automated river-gauge telemetry is not connected. Verify official flood forecasting bulletins directly on the CWC website.',
    },
    {
      id: 'ndma-alerts',
      agency: 'National Disaster Management Authority (NDMA)',
      category: 'National Disaster Notifications & Guidelines',
      portalUrl: 'https://ndma.gov.in/',
      status: 'manual_reference',
      freshnessLabel: 'Manually verified official portal',
      lastCheckedAt: checkedIso,
      summary:
        'Consult NDMA directly for official national advisories, flood safety protocols, and state disaster management coordination notices.',
    },
    {
      id: 'ncdc-health',
      agency: 'National Centre for Disease Control (NCDC)',
      category: 'Public-Health & Disease Advisories',
      portalUrl: 'https://ncdc.mohfw.gov.in/',
      status: 'manual_reference',
      freshnessLabel: 'Manually verified official portal',
      lastCheckedAt: checkedIso,
      summary:
        'Consult NCDC and MoHFW for verified outbreak alerts and seasonal waterborne/vector-borne public health advisories.',
    },
  ];

  cache = { fetchedAt: now, weather, officialFeeds };
  return {
    fetchedAt: checkedIso,
    weather,
    officialFeeds,
  };
}
