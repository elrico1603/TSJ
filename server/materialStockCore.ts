/**
 * Material Stock — isolated business rules. No connection to Clocking,
 * employees, payroll, inventory, purchasing or any existing Firestore paths.
 * Server must enforce role permission and transactional writes separately.
 */
export interface MaterialItem {
  id:string;description:string;size:string;unit:string;minimum:number;
  createdAt:string;createdBy:string;
}
export interface MaterialCountRow {
  materialId:string;previous:number|null;quantity:number;
}
export interface MaterialRevision {
  materialId:string;oldQuantity:number;newQuantity:number;
  reason:string;editedBy:string;editedAt:string;
}
export interface MaterialCountRecord {
  id:string;month:string;rows:MaterialCountRow[];
  submittedBy:string;submittedAt:string;revisions:MaterialRevision[];
  emailStatus:'pending'|'sent'|'failed';
}
export function materialQuantity(q:unknown):q is number{
  return typeof q==='number'&&Number.isFinite(q)&&q>=0&&Math.round(q*2)===q*2;
}
export function approvedMaterialMonth(month:unknown):month is string{
  if(typeof month!=='string'||!/^(20\d{2})-(0[1-9]|1[0-2])$/.test(month))return false;
  const [year,m]=month.split('-').map(Number);
  return year>=2025&&year<=2100&&m>=1&&m<=12;
}
export function validateMaterial(data:unknown):Pick<MaterialItem,'description'|'size'|'unit'|'minimum'>{
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('MATERIAL_INVALID_INPUT');
  const d=data as Record<string,unknown>;
  const description=typeof d.description==='string'?d.description.trim():'';
  const size=typeof d.size==='string'?d.size.trim():'';
  const unit=d.unit;
  if(!description||description.length>160||!size||size.length>120||
     !['boards','sheets','pieces','lengths'].includes(String(unit))||
     !materialQuantity(d.minimum))
    throw Error('MATERIAL_INVALID_INPUT');
  return {description,size,unit:String(unit),minimum:d.minimum as number};
}
export function latestMaterialQuantity(count:MaterialCountRecord|undefined,materialId:string):number|null{
  if(!count)return null;
  const row=count.rows.find(r=>r.materialId===materialId);
  if(!row)return null;
  return count.revisions.filter(r=>r.materialId===materialId)
    .reduce((quantity,revision)=>revision.newQuantity,row.quantity);
}
export function createMaterialCount(
  input:{month:unknown;rows:unknown},
  materials:readonly MaterialItem[],
  prior:MaterialCountRecord|undefined,
  submittedBy:string,
  at:string,
  id:string
):MaterialCountRecord{
  if(!approvedMaterialMonth(input.month)||!Array.isArray(input.rows)||
     !materials.length||materials.length>500||
     !submittedBy||!at||!id)
    throw Error('MATERIAL_INVALID_COUNT');
  if(prior&&prior.month>=input.month)throw Error('MATERIAL_PRIOR_MONTH_INVALID');
  if(input.rows.length!==materials.length)throw Error('MATERIAL_INCOMPLETE_COUNT');
  const map=new Map<string,number>();
  for(const raw of input.rows){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('MATERIAL_INVALID_COUNT');
    const r=raw as Record<string,unknown>;
    if(typeof r.materialId!=='string'||!materialQuantity(r.quantity)||map.has(r.materialId))
      throw Error('MATERIAL_INVALID_COUNT');
    map.set(r.materialId,r.quantity);
  }
  return {id,month:input.month,
    rows:materials.map(m=>{
      const quantity=map.get(m.id);
      if(quantity===undefined)throw Error('MATERIAL_UNKNOWN_OR_MISSING_ITEM');
      return {materialId:m.id,quantity,previous:latestMaterialQuantity(prior,m.id)};
    }),
    submittedBy,submittedAt:at,revisions:[],emailStatus:'pending'
  };
}
export function correctMaterialCount(
  record:MaterialCountRecord,
  materialId:string,newQuantity:unknown,reason:unknown,
  editor:string,at:string
):MaterialCountRecord{
  if(!record.rows.some(r=>r.materialId===materialId)||
     !materialQuantity(newQuantity)||
     typeof reason!=='string'||reason.trim().length<5||reason.length>500||
     !editor||!at)throw Error('MATERIAL_INVALID_CORRECTION');
  const before=latestMaterialQuantity(record,materialId);
  if(before===null||before===newQuantity)throw Error('MATERIAL_UNCHANGED_CORRECTION');
  return {...record,revisions:[...record.revisions,{
    materialId,oldQuantity:before,newQuantity:newQuantity as number,
    reason:reason.trim(),editedBy:editor,editedAt:at
  }]};
}
export function summarizeMaterialCount(record:MaterialCountRecord,materials:readonly MaterialItem[]){
  const indexed=new Map(materials.map(m=>[m.id,m]));
  let low=0,decreased=0,increased=0,unchanged=0;
  for(const row of record.rows){
    const quantity=latestMaterialQuantity(record,row.materialId)!;
    const item=indexed.get(row.materialId);
    if(item&&quantity<=item.minimum)low++;
    if(row.previous!==null){
      if(quantity<row.previous)decreased++;
      else if(quantity>row.previous)increased++;
      else unchanged++;
    }
  }
  return {itemsCounted:record.rows.length,low,decreased,increased,unchanged,
    // "Purchased" and "used" must not be inferred from count differences.
    purchasesVerified:false,usageVerified:false};
}
