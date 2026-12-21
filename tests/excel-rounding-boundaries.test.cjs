'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

test('Excel migration audit covers the rounding boundaries and both conservation paths', () => {
  const vectors = path.resolve(__dirname, '../migration/excel/phase-1a/rounding-boundary-vectors.cjs');
  const output = execFileSync(process.execPath, [vectors], { encoding: 'utf8' });
  assert.match(output, /RESULT: PASS · 10 boundary vectors \+ 2 conservation paths · failures=0/);
});
