import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mediaErrorMessage} from '../media-errors.js';

test('refused, missing and busy devices are explained in plain words', () => {
  assert.match(mediaErrorMessage({name: 'NotAllowedError', message: 'Permission denied'}), /^Accès au micro refusé/);
  assert.match(mediaErrorMessage({name: 'SecurityError'}, 'caméra'), /^Accès à la caméra refusé/);
  assert.match(mediaErrorMessage({name: 'NotFoundError'}, 'caméra'), /^Aucune caméra détectée/);
  assert.match(mediaErrorMessage({name: 'OverconstrainedError'}, 'both'), /^Micro ou caméra introuvable/);
  assert.match(mediaErrorMessage({name: 'NotReadableError'}, 'both'), /^Le micro ou la caméra ne répond pas/);
});

test('unknown errors keep their own message, and nothing is ever empty', () => {
  assert.equal(mediaErrorMessage({name: 'Weird', message: 'détail'}), 'détail');
  assert.equal(mediaErrorMessage(null), 'Accès au micro impossible.');
  assert.equal(mediaErrorMessage({}, 'unknown-device'), 'Accès au micro impossible.');
});
