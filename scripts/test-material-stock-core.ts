import assert from 'node:assert/strict';
import {
  createMaterialCount,correctMaterialCount,latestMaterialQuantity,
  summarizeMaterialCount,validateMaterial
} from '../server/materialStockCore';
const item=(id:string)=>({id,description:'Material '+id,size:'2750 x 1830 x 16mm',unit:'boards',
  minimum:2,createdAt:'2026-12-01T00:00:00Z',createdBy:'Frans'});
const catalogue=[item('A'),item('B')];
const first=createMaterialCount({month:'2026-11',rows:[
  {materialId:'A',quantity:8},{materialId:'B',quantity:6}
]},catalogue,undefined,'Sidwell','2026-11-30T10:00:00Z','nov');
assert.equal(first.rows[0].previous,null);
assert.equal(first.emailStatus,'pending');
const second=createMaterialCount({month:'2026-12',rows:[
  {materialId:'A',quantity:3.5},{materialId:'B',quantity:4}
]},catalogue,first,'Sidwell','2026-12-15T10:00:00Z','dec');
assert.equal(second.rows[0].previous,8);
assert.equal(summarizeMaterialCount(second,catalogue).decreased,2);
assert.equal(summarizeMaterialCount(second,catalogue).purchasesVerified,false);
assert.deepEqual(second.revisions,[]);
const corrected=correctMaterialCount(second,'A',5,'Counted an additional half sheet',
  'Janah Posthumus','2026-12-15T12:00:00Z');
assert.equal(latestMaterialQuantity(corrected,'A'),5);
assert.equal(latestMaterialQuantity(second,'A'),3.5);
assert.equal(corrected.rows[0].quantity,3.5,'Original is immutable');
assert.equal(corrected.revisions[0].oldQuantity,3.5);
assert.equal(corrected.revisions[0].editedBy,'Janah Posthumus');
assert.deepEqual(second.revisions,[],'Historical original was not mutated');
assert.throws(()=>correctMaterialCount(second,'A',6,'','Admin','today'));
assert.throws(()=>createMaterialCount({month:'2026-12',rows:[{materialId:'A',quantity:1}]},catalogue,first,'Sidwell','today','other'));
assert.throws(()=>createMaterialCount({month:'2026-12',rows:[{materialId:'A',quantity:1},{materialId:'A',quantity:2}]},catalogue,first,'Sidwell','today','other'));
assert.throws(()=>createMaterialCount({month:'2026-12',rows:[{materialId:'A',quantity:-1},{materialId:'B',quantity:2}]},catalogue,first,'Sidwell','today','other'));
assert.throws(()=>createMaterialCount({month:'2026-10',rows:[{materialId:'A',quantity:1},{materialId:'B',quantity:2}]},catalogue,first,'Sidwell','today','other'));
assert.equal(validateMaterial({description:'White Oak',size:'2750x1830x16',unit:'boards',minimum:2}).unit,'boards');
console.log('PASS | immutable material snapshots, previous-month quantities, correction attribution and invalid-count guards');
