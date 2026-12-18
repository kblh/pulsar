import test from 'node:test';
import assert from 'node:assert/strict';
import { tonnetzNote, tonnetzCells, chordNotes, ROWS, COLS } from '../js/tonnetz.js';

const ROOT = 48; // C3
const pcs = (notes) => notes.map((n) => (((n - ROOT) % 12) + 12) % 12).sort((a, b) => a - b);

test('along a row the notes are a fifth apart, up to the right a minor third, up to the left a major third down', () => {
  for (const r of [0, 1, 2]) {
    assert.equal(tonnetzNote(ROOT, r, 1) - tonnetzNote(ROOT, r, 0), 7);
    // even rows sit half a step to the right: the circle above to the right is a column further; odd rows: the same column
    const upRight = r % 2 === 0 ? tonnetzNote(ROOT, r + 1, 1) : tonnetzNote(ROOT, r + 1, 0);
    assert.equal(upRight - tonnetzNote(ROOT, r, 0), 3);
  }
  assert.equal(tonnetzNote(ROOT, 2, 1), ROOT); // the C of the second row from the top
});

test('notes stay inside the MIDI range', () => {
  assert.equal(tonnetzNote(0, 0, 0), 0);
  assert.equal(tonnetzNote(127, 0, 3), 127);
});

test('the lattice has ROWS x COLS circles and a minor and a major triangle in every gap', () => {
  const { nodes, triangles } = tonnetzCells();
  assert.equal(nodes.length, ROWS * COLS);
  assert.equal(triangles.length, (ROWS - 1) * (COLS - 1) * 2);
  assert.equal(new Set([...nodes, ...triangles].map((x) => x.id)).size, nodes.length + triangles.length);
});

test('every minor triangle is a minor triad and every major one a major triad, from its left circle', () => {
  const { triangles } = tonnetzCells();
  for (const tri of triangles) {
    const notes = chordNotes(ROOT, tri);
    assert.equal(notes.length, 3);
    const root = tonnetzNote(ROOT, ...tri.verts[0]);
    const want = tri.kind === 'minor' ? [0, 3, 7] : [0, 4, 7];
    assert.deepEqual(pcs(notes), pcs(want.map((i) => root + i)), `${tri.id} ${tri.kind}`);
  }
});

test('the triangles share their corners with circles that exist', () => {
  const { triangles } = tonnetzCells();
  for (const tri of triangles) for (const [r, c] of tri.verts) assert.ok(r >= 0 && r < ROWS && c >= 0 && c < COLS, tri.id);
});

test('the rows read as in the diagram, from the top: Db Ab Eb Bb / F C G D / D A E B / F# C# G# D#', () => {
  const rows = [3, 2, 1, 0].map((r) => [0, 1, 2, 3].map((c) => ((tonnetzNote(60, r, c) % 12) + 12) % 12));
  assert.deepEqual(rows, [[1, 8, 3, 10], [5, 0, 7, 2], [2, 9, 4, 11], [6, 1, 8, 3]]);
});
