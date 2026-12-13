import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTextForSpeech, parseVoiceCommand } from './voiceCommands';
import { detectFacilitySearchIntent, detectStatusCheckIntent } from './agentIntents';
import {
  deterministicExtractFromTranscript,
  detectLanguageFromScript,
  detectLanguageFromText,
  isHeadacheWithoutChestSymptoms,
} from './requestExtraction';
import { evaluateRequestPriority } from './priorityEngine';
import { getSafeInterimCareTips } from './firstAidSupport';

test('parses spoken send, submit, repeat, and end_call voice commands cleanly', () => {
  const trailingSend = parseVoiceCommand('My mother has high fever in Kodagu send');
  assert.equal(trailingSend.action, 'send');
  assert.equal(trailingSend.cleanText, 'My mother has high fever in Kodagu');

  const hindiSend = parseVoiceCommand('मुझे बुखार है भेजो');
  assert.equal(hindiSend.action, 'send');
  assert.equal(hindiSend.cleanText, 'मुझे बुखार है');

  const standaloneSend = parseVoiceCommand('send');
  assert.equal(standaloneSend.action, 'send');
  assert.equal(standaloneSend.cleanText, '');

  const submitCmd = parseVoiceCommand('submit request');
  assert.equal(submitCmd.action, 'submit');

  const endCmd = parseVoiceCommand('end call');
  assert.equal(endCmd.action, 'end_call');

  const repeatCmd = parseVoiceCommand('repeat that');
  assert.equal(repeatCmd.action, 'repeat');

  const normalPhrase = parseVoiceCommand('Please send a relief team to Kodagu camp');
  assert.equal(normalPhrase.action, 'none');
});

test('does not misclassify Hinglish symptom phrases like "dil Mein daura" as location', () => {
  const draft = deterministicExtractFromTranscript(
    [{ role: 'user', text: 'Mujhe dil Mein daura pad raha hai.' }],
    'hi',
  );
  assert.equal(draft.locationText, '');
  assert.ok(draft.warningSigns.includes('Acute chest pain'));

  const evalRes = evaluateRequestPriority({
    reportedConcern: draft.reportedConcern,
    warningSigns: draft.warningSigns,
  });
  assert.equal(evalRes.suggestedPriority, 'CRITICAL');
  assert.equal(evalRes.immediateEmergencyWarning, true);
});

test('detects language script and extracts medication needs accurately', () => {
  assert.equal(detectLanguageFromScript('मुझे बुखार है'), 'hi');
  assert.equal(detectLanguageFromScript('ನನಗೆ ಜ್ವರ ಬಂದಿದೆ'), 'kn');
  assert.equal(detectLanguageFromScript('I have fever'), null);

  const draft = deterministicExtractFromTranscript(
    [{ role: 'user', text: 'Grandfather in Kodagu shelter ran out of insulin and asthma inhaler.' }],
    'en',
  );
  assert.equal(draft.district, 'Kodagu');
  assert.ok(draft.medicationNeeds.includes('Insulin (diabetes supply)'));
  assert.ok(draft.medicationNeeds.includes('Asthma inhaler / nebuliser'));

  const tips = getSafeInterimCareTips({
    reportedConcern: draft.reportedConcern,
    warningSigns: draft.warningSigns,
    medicationNeeds: draft.medicationNeeds,
    language: 'en',
  });
  assert.ok(tips.some((t) => t.id === 'chronic-med-continuity'));
});

test('does not classify "Sir Mein dard" headache as chest pain and auto-detects Hinglish/Kannada', () => {
  assert.equal(isHeadacheWithoutChestSymptoms('Mujhe thoda Sir Mein dard hai.'), true);
  assert.equal(isHeadacheWithoutChestSymptoms('Mujhe thoda Sir Mein darad hai.'), true);
  assert.equal(isHeadacheWithoutChestSymptoms('Mujhe dil Mein daura pad raha hai.'), false);

  const headacheDraft = deterministicExtractFromTranscript(
    [{ role: 'user', text: 'Mujhe thoda Sir Mein dard hai.' }],
    'hi',
  );
  assert.equal(headacheDraft.locationText, '');
  assert.equal(headacheDraft.warningSigns.includes('Acute chest pain'), false);

  const evalHeadache = evaluateRequestPriority({
    reportedConcern: headacheDraft.reportedConcern,
    warningSigns: headacheDraft.warningSigns,
  });
  assert.equal(evalHeadache.suggestedPriority, 'NORMAL');
  assert.equal(evalHeadache.immediateEmergencyWarning, false);

  assert.equal(detectLanguageFromText('Mujhe thoda Sir Mein dard hai.'), 'hi');
  assert.equal(detectLanguageFromText('Nanage jvara ide aspatre ellide'), 'kn');
  assert.equal(detectLanguageFromText('I need a hospital near Madikeri'), null);

  assert.equal(parseVoiceCommand('yes').action, 'confirm_yes');
  assert.equal(parseVoiceCommand('haan kar do').action, 'confirm_yes');
  assert.equal(parseVoiceCommand('report request').action, 'submit');

  const cleanedSpeech = cleanTextForSpeech(
    'Please check **Kodagu District Hospital** at [Maps](https://maps.google.com/?q=12.4,75.7) #urgent',
  );
  assert.equal(cleanedSpeech, 'Please check Kodagu District Hospital at Maps urgent');

  const hindiDevanagariSearch = detectFacilitySearchIntent('मडिकेरी में अस्पताल कहां है');
  assert.equal(hindiDevanagariSearch.shouldSearchFacilities, true);
  assert.equal(hindiDevanagariSearch.facilityType, 'hospital');
  assert.equal(hindiDevanagariSearch.locationQuery, 'मडिकेरी');

  // Latest district statement & Uttar Kannada / Bhatkal aliases must override older districts
  const correctedDistrictDraft = deterministicExtractFromTranscript(
    [
      { role: 'user', text: 'I was in Kodagu yesterday and now I have severe headache.' },
      { role: 'user', text: 'My district is Uttar Kannada. In district area you put Uttar Kannada.' },
    ],
    'en',
  );
  assert.equal(correctedDistrictDraft.district, 'Uttara Kannada');
  assert.equal(correctedDistrictDraft.reportedConcern.includes('In district area'), false);

  const bhatkalDraft = deterministicExtractFromTranscript(
    [{ role: 'user', text: 'High fever in Bhatkal, Karnataka' }],
    'en',
  );
  assert.equal(bhatkalDraft.district, 'Uttara Kannada');

  // Natural submit phrases & live status check intents
  assert.equal(parseVoiceCommand('please submit my request').action, 'submit');
  assert.equal(parseVoiceCommand('yes submit it').action, 'submit');
  assert.equal(parseVoiceCommand('submit').action, 'confirm_yes');

  const statusQ1 = detectStatusCheckIntent(
    'What is my status? Is it been reviewed by anyone or is it still pending?',
    'AR-DEMO-20261213-ABCD',
  );
  assert.equal(statusQ1.shouldCheckStatus, true);
  assert.equal(statusQ1.referenceCode, 'AR-DEMO-20261213-ABCD');

  const statusQ2 = detectStatusCheckIntent('Check status of AR-DEMO-20261213-XY12');
  assert.equal(statusQ2.shouldCheckStatus, true);
  assert.equal(statusQ2.referenceCode, 'AR-DEMO-20261213-XY12');

  const nonStatus = detectStatusCheckIntent('I have a headache in Bhatkal');
  assert.equal(nonStatus.shouldCheckStatus, false);

  // "Near my location" must clear textual locationQuery so GPS coordinates are used directly
  const gpsNearbyIntent = detectFacilitySearchIntent('Find nearby hospitals near my current location.');
  assert.equal(gpsNearbyIntent.shouldSearchFacilities, true);
  assert.equal(gpsNearbyIntent.facilityType, 'hospital');
  assert.equal(gpsNearbyIntent.locationQuery, '');
});
