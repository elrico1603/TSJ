import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const ui=readFileSync(new URL('../src/components/MaterialStockPreview.tsx',import.meta.url),'utf8');
const source=readFileSync(new URL('../src/services/materialStockReporting.ts',import.meta.url),'utf8');
assert.ok(!ui.includes('mailto:'),'Materials UI must never open a local email program');
assert.ok(!source.includes('mailto:'),'Materials reporting must not create email links');
assert.ok(!ui.includes('window.location.href=reportMailto'),'Materials email may only use the server');
assert.ok(ui.includes('materialStockApi.email(count.month,device)'),'Email Frans must use server API');
assert.ok(ui.includes('{remote&&permissions.canEmail&&<button'),'Email buttons must be hidden without backend');
console.log('PASS | corrected reports, printable HTML and direct-server-only email UI');
