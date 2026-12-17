import test from 'node:test';
import assert from 'node:assert/strict';
import { iconSvg } from '../js/app-icon.js';
import { ACCENTS } from '../js/theme.js';

test('the icon is drawn in the accent hue', () => {
  assert.match(iconSvg('cyan'), /hsl\(188, 100%, 68%\)/);
  assert.match(iconSvg('amber'), /hsl\(40, 100%, 68%\)/);
  assert.doesNotMatch(iconSvg('amber'), /hsl\(188/);
});

test('the grey accent is colourless and an unknown id falls back to the default', () => {
  assert.doesNotMatch(iconSvg('grey'), /hsl\(0, [1-9]/);
  assert.equal(iconSvg('nope'), iconSvg('cyan'));
});

test('every accent gives a well-formed SVG', () => {
  for (const a of ACCENTS) assert.match(iconSvg(a.id), /^<svg [^]*<\/svg>$/);
});
