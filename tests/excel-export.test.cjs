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
  assert.equal(workbook.Sheets.members['!autofilter'].ref, 'A1:E3');
  assert.equal(workbook.Sheets['فهرس']['!autofilter'].ref, 'A4:D5');
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets.members);
  assert.equal(rows.length,2);
  assert.equal(rows[0].full_name,'عضو تجريبي');
  assert.equal(rows[0].amount,1500.5);
  assert.deepEqual(JSON.parse(rows[0].meta),{tag:'x'});
  assert.equal(rows[1].amount,320);
});

test('paging uses the whole primary key and rejects duplicate or unverifiable pages', async () => {
  const {primaryKey,fetchTable} = await import('../tools/export-to-excel.mjs');
  const keys = primaryKey({properties:{member_id:{description:'Primary Key <pk/>'},year:{description:'<pk/>'},name:{}}});
  assert.deepEqual(keys, ['member_id','year']);
  function request(duplicate) {
    return (url, {headers, dumpHeadersTo}) => {
      const start = Number(headers.Range.split('-')[0]);
      assert.equal(new URL(url).searchParams.get('order'),'member_id.asc,year.asc');
      fs.writeFileSync(dumpHeadersTo, 'Content-Range: '+start+'-'+start+'/2\r\n');
      return JSON.stringify([{member_id:'demo',year:2025+(duplicate ? 0 : start)}]);
    };
  }
  const args = ['https://example.invalid', 'test', 'dues', 1];
  assert.deepEqual(fetchTable(...args,keys,request(false)).rows.map(r=>r.year), [2025,2026]);
  assert.throws(()=>fetchTable(...args,keys,request(true)),/repeated/);
  assert.throws(()=>fetchTable(...args,[],(url,opts)=>{
    fs.writeFileSync(opts.dumpHeadersTo,'Content-Range: 0-0/2\r\n');
    return '[{}]';
  }),/No primary key/);
});

test('computed filters cover the records and exclude totals', async () => {
  const {buildReportSheet} = await import('../tools/export-to-excel.mjs');
  const sheet = buildReportSheet('Report','Subtitle',[{key:'label',header:'Label'},{key:'amount',header:'Amount'}],
    [{label:'A',amount:1},{label:'B',amount:3}],['amount']);
  assert.equal(sheet['!autofilter'].ref,'A3:B5');
  assert.equal(sheet.B6.v,4);
});
