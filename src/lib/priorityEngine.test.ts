import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRequestPriority } from './priorityEngine';

test('flags severe difficulty breathing as CRITICAL with immediate emergency warning', () => {
  const result = evaluateRequestPriority({
    reportedConcern: 'My elderly mother is having severe difficulty breathing right now.',
    warningSigns: ['Severe difficulty breathing'],
    vulnerabilities: ['Elderly person (65+)'],
    affectedCount: 2,
    ageGroup: 'Elderly (65+)',
  });

  assert.equal(result.suggestedPriority, 'CRITICAL');
  assert.equal(result.immediateEmergencyWarning, true);
  assert.ok(result.matchedRules.includes('Severe difficulty breathing'));
  assert.match(result.disclaimer, /not a medical diagnosis/i);
});

test('flags unconsciousness and severe bleeding as CRITICAL', () => {
  const unconscious = evaluateRequestPriority({
    reportedConcern: 'Neighbor collapsed and is unconscious after floodwater fall',
  });
  assert.equal(unconscious.suggestedPriority, 'CRITICAL');
  assert.equal(unconscious.immediateEmergencyWarning, true);

  const bleeding = evaluateRequestPriority({
    reportedConcern: 'Deep laceration with severe bleeding on leg',
  });
  assert.equal(bleeding.suggestedPriority, 'CRITICAL');
  assert.equal(bleeding.immediateEmergencyWarning, true);
});

test('flags chronic medication depletion or vulnerable high-fever cases as HIGH', () => {
  const insulin = evaluateRequestPriority({
    reportedConcern: 'Elderly grandfather ran out of insulin during flood displacement.',
    vulnerabilities: ['Elderly person (65+)', 'Chronic condition / ongoing medication'],
    affectedCount: 3,
    ageGroup: 'Elderly (65+)',
  });
  assert.equal(insulin.suggestedPriority, 'HIGH');
  assert.equal(insulin.immediateEmergencyWarning, false);
  assert.ok(insulin.explanation.includes('HIGH'));

  const fever = evaluateRequestPriority({
    reportedConcern: 'Two children have high fever and watery diarrhea since yesterday.',
    affectedCount: 2,
  });
  assert.equal(fever.suggestedPriority, 'HIGH');
  assert.equal(fever.immediateEmergencyWarning, false);
});

test('classifies general non-urgent assistance request as NORMAL', () => {
  const normal = evaluateRequestPriority({
    reportedConcern: 'Need verified drinking water purification guidance and hygiene supplies.',
    affectedCount: 3,
    ageGroup: 'Adult (18–64)',
  });
  assert.equal(normal.suggestedPriority, 'NORMAL');
  assert.equal(normal.immediateEmergencyWarning, false);
  assert.match(normal.explanation, /NORMAL/);
});

test('supports Kannada and Hindi critical breathing keywords', () => {
  const kannada = evaluateRequestPriority({
    reportedConcern: 'ನನ್ನ ತಾಯಿಗೆ ಉಸಿರಾಟದ ತೊಂದರೆ ಆಗುತ್ತಿದೆ',
  });
  assert.equal(kannada.suggestedPriority, 'CRITICAL');
  assert.equal(kannada.immediateEmergencyWarning, true);

  const hindi = evaluateRequestPriority({
    reportedConcern: 'मेरी माँ को सांस लेने में तकलीफ हो रही है',
  });
  assert.equal(hindi.suggestedPriority, 'CRITICAL');
  assert.equal(hindi.immediateEmergencyWarning, true);
});
