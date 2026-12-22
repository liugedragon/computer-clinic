'use strict';

// Run offline with: node --test tests/restart-summary.test.cjs
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {analyze, demo, InputError, WindowSpanError, MAX_CONTEXT} = require('../freeze/freeze-core.js');

const system = (reported_at) => ({
  reported_at, channel: 'System', provider: 'Microsoft-Windows-Kernel-Power', event_id: 41,
});
const hang = (reported_at) => ({
  reported_at, channel: 'Application', provider: 'Application Hang', event_id: 1002,
});
const envelope = (events, channels = {System: 'complete', Application: 'complete'}) => ({
  schema_version: 2, source: 'synthetic_fixture', window_days: 7, channels, events,
});
const inspect = (events, channels) => analyze(new TextEncoder().encode(JSON.stringify(envelope(events, channels))));

test('accepts exactly seven days, normalizes offsets, and sorts reversed input', () => {
  const report = inspect([
    hang('2026-12-08T20:30:00.000001+08:00'),
    system('2026-12-01T07:30:00.000001-05:00'),
  ]);
  assert.deepEqual(report.timeline.map(row => row.at), [
    '2026-12-01T12:30:00.000001Z', '2026-12-08T12:30:00.000001Z',
  ]);
  assert.deepEqual(report.rebootIndexes, [0]);
  assert.deepEqual(report.timeline[0].nearby, []);
});

test('rejects a window one microsecond over seven days across time zones', () => {
  assert.throws(() => inspect([
    system('2026-12-01T07:30:00.000001-05:00'),
    hang('2026-12-08T20:30:00.000002+08:00'),
  ]), WindowSpanError);
});

test('accepts a seven-day range that crosses a year boundary', () => {
  assert.equal(inspect([
    system('2026-12-29T23:00:00Z'),
    hang('2027-01-05T18:00:00-05:00'),
  ]).timeline.length, 2);
});

test('includes the five-minute boundary but not one microsecond beyond', () => {
  const report = inspect([
    hang('2026-12-01T11:54:59.999999Z'),
    hang('2026-12-01T11:55:00Z'),
    system('2026-12-01T12:00:00Z'),
    hang('2026-12-01T20:00:00+08:00'),
    hang('2026-12-01T12:05:00Z'),
    hang('2026-12-01T12:05:00.000001Z'),
  ]);
  const nearby = report.timeline[2].nearby;
  assert.deepEqual(nearby.map(({offsetSeconds, relation}) => [offsetSeconds, relation]), [
    [0, 'same_time'], [-300, 'before'], [300, 'after'],
  ]);
});

test('limits nearby context to eight events and counts omitted records', () => {
  const nearby = Array.from({length: 11}, (_, i) =>
    hang('2026-12-01T12:00:' + String(i + 1).padStart(2, '0') + 'Z'));
  const report = inspect([system('2026-12-01T12:00:00Z'), ...nearby.reverse()]);
  assert.equal(MAX_CONTEXT, 8);
  assert.deepEqual(report.timeline[0].nearby.map(row => row.offsetSeconds), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(report.timeline[0].nearbyOmitted, 3);
});

test('an empty or limited summary is not evidence that the PC is fault-free', () => {
  const report = inspect([], {System: 'limited', Application: 'unavailable'});
  assert.equal(report.rebootEvidence, 'unknown');
  assert.equal(report.bugcheckEvidence, 'unknown');
  assert.deepEqual(report.timeline, []);
});

test('rejects any event from a channel declared unavailable', () => {
  assert.throws(() => inspect([system('2026-12-01T12:00:00Z')],
    {System: 'unavailable', Application: 'complete'}), InputError);
});

test('built-in demo remains synthetic and shows both types of evidence', () => {
  const report = demo();
  assert.equal(report.source, 'synthetic_fixture');
  assert.equal(report.rebootEvidence, 'observed');
  assert.equal(report.bugcheckEvidence, 'observed');
});
