import assert from 'node:assert/strict';
import { reportRows, reportText, reportHtml } from '../src/services/materialStockReporting';
const materials=[{id:'wood',description:'Oak <script>alert(1)</script>',size:'2,750 x 1,830 x 16mm',unit:'sheets'}];
const count={
  month:'2026-12',submittedBy:'Sidwell',submittedAt:'2026-12-17T06:00:00Z',
  rows:[{materialId:'wood',previous:6,quantity:4}],
  revisions:[{materialId:'wood',before:4,after:3.5,by:'Janah Posthumus',
    at:'2026-12-17T07:00:00Z',reason:'Corrected count'}]
};
const rows=reportRows(count,materials);
assert.equal(rows.length,1);
assert.equal(rows[0].current,3.5);
assert.equal(rows[0].previous,6);
const text=reportText(count,materials);
assert.match(text,/Sidwell/);
assert.match(text,/Edited by|Corrected by/);
assert.match(text,/3.5/);
const html=reportHtml(count,materials);
assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
assert.ok(!html.includes('<script>'));
assert.ok(html.includes('Print')===false);
assert.ok(!html.includes('mailto:'));
assert.ok(!html.includes('window.location'));
console.log('PASS | corrected report quantities, HTML escaping, print-only report, no email client');
