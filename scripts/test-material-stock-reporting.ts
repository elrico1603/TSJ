import assert from 'node:assert/strict';
import { reportRows, reportText, reportHtml, reportMailto, reportFitsEmail } from '../src/services/materialStockReporting';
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
assert.ok(reportMailto(count,materials).startsWith('mailto:frans@tsjoinery.co.za?subject='));
assert.equal(reportFitsEmail(count,materials),true);
const longCount={...count,rows:Array.from({length:75},(_,i)=>({...count.rows[0],materialId:'w'+i}))};
const longMaterials=longCount.rows.map((r,i)=>({...materials[0],id:r.materialId,description:'Material with lengthy name '+i}));
assert.equal(reportFitsEmail(longCount,longMaterials),false);
assert.ok(!reportMailto(longCount,longMaterials).includes('&body='));
console.log('PASS | corrected report quantities, HTML escaping, mailto safety, long-report fallback');
