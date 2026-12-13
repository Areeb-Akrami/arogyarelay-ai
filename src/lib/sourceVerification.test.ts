import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAuthoritativeSourceUrl,
  canPublishGuidance,
  computeFreshnessStatus,
  maskContactInfo,
  generateReferenceCode,
} from './sourceVerification';
import { deterministicExtractFromTranscript } from './requestExtraction';

test('accepts approved Indian government and international health authorities', () => {
  const who = validateAuthoritativeSourceUrl('https://www.who.int/health-topics/floods');
  assert.equal(who.valid, true);
  assert.equal(who.matchedAuthority?.domain, 'who.int');

  const ndma = validateAuthoritativeSourceUrl('https://ndma.gov.in/Natural-Hazards/Floods');
  assert.equal(ndma.valid, true);
  assert.equal(ndma.matchedAuthority?.domain, 'ndma.gov.in');

  const ncdc = validateAuthoritativeSourceUrl('https://ncdc.mohfw.gov.in/');
  assert.equal(ncdc.valid, true);
});

test('rejects unapproved blogs, social media, and unsafe URL schemes', () => {
  const blog = validateAuthoritativeSourceUrl('https://random-health-blog.example.com/flood-tips');
  assert.equal(blog.valid, false);

  const xss = validateAuthoritativeSourceUrl('javascript:alert(1)');
  assert.equal(xss.valid, false);

  const unverifiedPublish = canPublishGuidance({
    sourceUrl: 'https://www.who.int/health-topics/floods',
    verificationStatus: 'unverified',
  });
  assert.equal(unverifiedPublish.allowed, false);
});

test('computes freshness status accurately', () => {
  const now = new Date('2026-12-12T00:00:00Z');
  assert.equal(computeFreshnessStatus('2026-11-15T00:00:00Z', now), 'fresh');
  assert.equal(computeFreshnessStatus('2026-07-15T00:00:00Z', now), 'review_due');
  assert.equal(computeFreshnessStatus('2025-01-01T00:00:00Z', now), 'outdated');
});

test('masks contact phone numbers and emails for privacy', () => {
  assert.equal(maskContactInfo('9876543210'), '******3210');
  assert.equal(maskContactInfo('citizen@example.com'), 'ci***@example.com');
  assert.equal(maskContactInfo(''), 'Not provided');
});

test('generates distinct live and demo reference codes', () => {
  const liveCode = generateReferenceCode(false, new Date('2026-12-12T00:00:00Z'));
  const demoCode = generateReferenceCode(true, new Date('2026-12-12T00:00:00Z'));
  assert.match(liveCode, /^AR-20261212-[A-Z2-9]{4}$/);
  assert.match(demoCode, /^AR-DEMO-20261212-[A-Z2-9]{4}$/);
});

test('extracts explicitly mentioned details from transcript without fabricating missing fields', () => {
  const draft = deterministicExtractFromTranscript(
    [
      { role: 'assistant', text: 'Namaskara. Do you need medical assistance?' },
      {
        role: 'user',
        text: 'My elderly mother in Kodagu relief camp is having difficulty breathing. 4 family members are with us.',
      },
    ],
    'en',
  );

  assert.equal(draft.district, 'Kodagu');
  assert.equal(draft.affectedCount, 4);
  assert.ok(draft.warningSigns.includes('Severe difficulty breathing'));
  assert.ok(draft.vulnerabilities.includes('Elderly person (65+)'));
  assert.equal(draft.personName, '');
  assert.equal(draft.contactDetails, '');
});
