import test from 'node:test';
import assert from 'node:assert/strict';
import { ICON_PATHS } from '../js/icons.js';
import { SECTION_ICONS, sectionIcon } from '../js/section-nav.js';

test('every section has a known icon, the five asked for among them', () => {
  for (const [title, name] of Object.entries(SECTION_ICONS)) assert.ok(Object.hasOwn(ICON_PATHS, name), title);
  for (const t of ['play', 'scale', 'oscillators', 'sends', 'envelope']) assert.ok(SECTION_ICONS[t], t);
});

test('an unknown section falls back to the list icon', () => {
  assert.equal(sectionIcon('whatever'), 'list');
});

test('bus sends share the sends icon', () => {
  assert.equal(sectionIcon('bus sends'), 'sends');
});
