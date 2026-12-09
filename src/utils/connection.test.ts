/**
 * The connection flag must never block an edit the server would have accepted.
 * navigator.onLine reports the device's network, not whether the API answers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionSignalFor, nextOnlineState } from './connection.ts';
import { ApiRequestError } from '../api-error.ts';

test('an offline hint alone never turns the connection off', () => {
  assert.equal(nextOnlineState(true, 'hint_offline'), true);
  assert.equal(nextOnlineState(false, 'hint_offline'), false);
});

test('an online hint turns it back on', () => {
  assert.equal(nextOnlineState(false, 'hint_online'), true);
});

test('any answer from the server proves the line is up', () => {
  assert.equal(nextOnlineState(false, 'request_answered'), true);
});

test('only a request with no answer turns it off', () => {
  assert.equal(nextOnlineState(true, 'request_failed'), false);
});

test('a failed request is the only signal that reports a broken connection', () => {
  // A device on factory Wi-Fi with no route out: the hint says online, the request fails.
  assert.equal(nextOnlineState(nextOnlineState(true, 'hint_online'), 'request_failed'), false);
  // The same device comes back: the next answered request clears the banner.
  assert.equal(nextOnlineState(false, 'request_answered'), true);
});

test('an error answer still counts as an answer, a thrown fetch does not', () => {
  assert.equal(connectionSignalFor(new ApiRequestError(402, 'plan_line_limit', 'plan', { plan: 'trial', limit: 3 })), 'request_answered');
  assert.equal(connectionSignalFor(new ApiRequestError(401, 'not_authenticated', 'auth', null)), 'request_answered');
  assert.equal(connectionSignalFor(new ApiRequestError(0, 'network_unreachable', 'offline', null)), 'request_failed');
  assert.equal(connectionSignalFor(new TypeError('Failed to fetch')), 'request_failed');
  assert.equal(connectionSignalFor(undefined), 'request_failed');
});

test('a 402 from the server leaves the app online, so the next save is still attempted', () => {
  const afterPlanLimit = nextOnlineState(true, connectionSignalFor(new ApiRequestError(402, 'plan_line_limit', 'plan', { plan: 'trial', limit: 3 })));
  assert.equal(afterPlanLimit, true);
});
