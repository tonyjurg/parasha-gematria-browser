import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import catalogue from '../site/data/catalogue.js';
import {expandDocument} from '../site/data-codec.js';
import {buildModel} from '../site/core.js';

const read = file => JSON.parse(readFileSync(new URL(`../site/data/${file}`, import.meta.url), 'utf8'));

test('Torah map ranks actual whole-word occurrences and preserves the published graph', () => {
  const values = new Map();
  let totalVerses = 0;
  for (const p of catalogue.parashot) {
    const doc = expandDocument(read(p.file));
    const {wordToken} = buildModel(doc);
    totalVerses += doc.verses.length;
    for (const verse of doc.verses) {
      const counts = new Map();
      const tokens = [...new Set(verse.words.map(id => wordToken.get(id)))].filter(t => t.value > 0);
      for (const {value} of tokens) counts.set(value, (counts.get(value) || 0) + 1);
      for (const [value, count] of counts) {
        if (!values.has(value)) values.set(value, []);
        values.get(value).push({ref:[p.id, ...verse.ref.slice(1)], count, length:tokens.length});
      }
    }
  }
  const summary = read('torah-map/source.json').summary;
  assert.equal(totalVerses, summary.documents);
  assert.equal(values.size, summary.distinctValues);
  let entries = 0, pairs = 0;
  for (let bucket = 0; bucket < 32; bucket++) {
    for (const [key, group] of Object.entries(read(`torah-map/${bucket}.json`))) {
      const value = Number(key);
      assert.equal(value % 32, bucket);
      const verses = values.get(value);
      assert.equal(group.df, verses.length);
      const idf = 1 + Math.log((totalVerses + 1) / (verses.length + 1));
      assert.equal(group.idf, Math.round(idf * 1000));
      const scored = verses.map(v => ({...v, score:v.count / v.length * idf}));
      const eligible = scored.reduce((sum, v) => sum + (v.score >= 0.5 ? v.count : 0), 0);
      pairs += eligible * (eligible - 1) / 2;
      const expected = scored.map(v => [...v.ref, Math.round(v.score * 1000),
        Number(v.score >= 0.5 && eligible > 1), v.count]);
      // Stable sort leaves tied verses in their original Torah order.
      expected.sort((a, b) => b[3] - a[3]);
      assert.deepEqual(group.verses, expected, `value ${value}`);
      entries++;
    }
  }
  assert.equal(entries, values.size);
  assert.equal(pairs, summary.undirectedPairs);
});
