import test from 'node:test';
import assert from 'node:assert/strict';
import { detectFacilitySearchIntent } from '../lib/agentIntents.ts';
import { haversineKm, searchNearbyFacilities } from './facilitySearchService.ts';
import { runConversationalIntakeTurn } from './geminiService.ts';

test('detects hospital, clinic, and pharmacy search intents across languages', () => {
  const hosp = detectFacilitySearchIntent('Where is the nearest hospital? I am in Madikeri, Kodagu.');
  assert.equal(hosp.shouldSearchFacilities, true);
  assert.equal(hosp.facilityType, 'hospital');
  assert.match(hosp.locationQuery, /Madikeri/i);

  const pharm = detectFacilitySearchIntent('Find a nearby pharmacy in Belagavi for insulin');
  assert.equal(pharm.shouldSearchFacilities, true);
  assert.equal(pharm.facilityType, 'pharmacy');
  assert.match(pharm.locationQuery, /Belagavi/i);

  const hindi = detectFacilitySearchIntent('पास का अस्पताल कहाँ है');
  assert.equal(hindi.shouldSearchFacilities, true);
  assert.equal(hindi.facilityType, 'hospital');

  const normalSymptom = detectFacilitySearchIntent('My mother has high fever since yesterday');
  assert.equal(normalSymptom.shouldSearchFacilities, false);
});

test('computes Haversine distance accurately', () => {
  const same = haversineKm(12.4244, 75.7382, 12.4244, 75.7382);
  assert.equal(same, 0);
  const approx = haversineKm(12.9716, 77.5946, 12.2958, 76.6394); // Bengaluru -> Mysuru ~128 km
  assert.ok(approx > 120 && approx < 140);
});

test('falls back to OpenStreetMap Nominatim/Overpass when Google Maps key is unavailable', async () => {
  const origFetch = globalThis.fetch;
  const prevKey = process.env['VITE_GOOGLE_MAPS_API_KEY'];
  delete process.env['VITE_GOOGLE_MAPS_API_KEY'];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('nominatim.openstreetmap.org')) {
      return new Response(
        JSON.stringify([{ lat: '12.4215', lon: '75.7388', display_name: 'Madikeri, Kodagu, India' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('overpass-api.de')) {
      return new Response(
        JSON.stringify({
          elements: [
            {
              id: 101,
              lat: 12.425,
              lon: 75.741,
              tags: { amenity: 'hospital', name: 'Kodagu District Hospital', 'addr:city': 'Madikeri' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  try {
    const res = await searchNearbyFacilities({ query: 'Madikeri', facilityType: 'hospital', limit: 3 });
    assert.equal(res.providerUsed, 'openstreetmap');
    assert.equal(res.facilities.length, 1);
    assert.equal(res.facilities[0].name, 'Kodagu District Hospital');
    assert.ok(res.facilities[0].directionsUrl.includes('12.425,75.741'));
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey !== undefined) process.env['VITE_GOOGLE_MAPS_API_KEY'] = prevKey;
  }
});

test('agentic intake asks for location when citizen asks for nearest hospital without location, then searches once given', async () => {
  const origFetch = globalThis.fetch;
  const prevGemini = process.env['GEMINI_API_KEY'];
  const prevLocal = process.env['LOCAL_LLM_ENABLED'];
  const prevMaps = process.env['VITE_GOOGLE_MAPS_API_KEY'];
  delete process.env['GEMINI_API_KEY'];
  process.env['LOCAL_LLM_ENABLED'] = 'false';
  process.env['VITE_GOOGLE_MAPS_API_KEY'] = 'TEST_MAPS_KEY';

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('maps.googleapis.com/maps/api/geocode')) {
      return new Response(
        JSON.stringify({
          status: 'OK',
          results: [
            {
              formatted_address: 'Madikeri, Karnataka, India',
              geometry: { location: { lat: 12.4215, lng: 75.7388 } },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('maps.googleapis.com/maps/api/place/nearbysearch')) {
      return new Response(
        JSON.stringify({
          status: 'OK',
          results: [
            {
              place_id: 'gp-1',
              name: 'District Government Hospital Madikeri',
              vicinity: 'Stuart Hill, Madikeri',
              business_status: 'OPERATIONAL',
              opening_hours: { open_now: true },
              geometry: { location: { lat: 12.424, lng: 75.739 } },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  try {
    const step1 = await runConversationalIntakeTurn({
      language: 'en',
      messages: [{ role: 'user', text: 'Where is the nearest hospital?' }],
    });
    assert.ok(step1.agentSteps?.some((s) => s.tool === 'search_nearby_facilities' && s.status === 'needs_location'));
    assert.match(step1.reply, /Attach GPS|city/i);

    const step2 = await runConversationalIntakeTurn({
      language: 'en',
      messages: [
        { role: 'user', text: 'Where is the nearest hospital?' },
        { role: 'assistant', text: step1.reply },
        { role: 'user', text: 'I am in Madikeri' },
      ],
    });
    assert.ok(step2.agentSteps?.some((s) => s.tool === 'search_nearby_facilities' && s.status === 'completed'));
    assert.equal(step2.facilities?.length, 1);
    assert.equal(step2.facilities?.[0].name, 'District Government Hospital Madikeri');
    assert.match(step2.reply, /District Government Hospital Madikeri/);
  } finally {
    globalThis.fetch = origFetch;
    if (prevGemini !== undefined) process.env['GEMINI_API_KEY'] = prevGemini;
    if (prevLocal !== undefined) process.env['LOCAL_LLM_ENABLED'] = prevLocal;
    else delete process.env['LOCAL_LLM_ENABLED'];
    if (prevMaps !== undefined) process.env['VITE_GOOGLE_MAPS_API_KEY'] = prevMaps;
    else delete process.env['VITE_GOOGLE_MAPS_API_KEY'];
  }
});
