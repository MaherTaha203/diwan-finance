'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('offline workbook preserves Arabic labels, numeric amounts and nested values', t => {
  const XLSX = require('xlsx-js-style');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'diwan-workbook-'));
  t.after(() => fs.rmSync(folder, {recursive:true, force:true}));
  const out = path.join(folder, 'synthetic.xlsx');
  execFileSync(process.execPath, [path.join(__dirname, '../tools/export-to-excel.mjs'), '--self-test', '--out', out],
    {env: {PATH:process.env.PATH}, cwd:folder});
  const workbook = XLSX.readFile(out);
  assert.deepEqual(workbook.SheetNames, ['فهرس','members']);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets.members);
  assert.equal(rows.length,2);
  assert.equal(rows[0].full_name,'عضو تجريبي');
  assert.equal(rows[0].amount,1500.5);
  assert.deepEqual(JSON.parse(rows[0].meta),{tag:'x'});
  assert.equal(rows[1].amount,320);
});
