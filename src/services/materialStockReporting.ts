/**
 * Material Stock reporting: only submitted snapshots are reportable.
 * No action here claims that email was delivered.
 */
export type ReportMaterial={id:string;description:string;size:string;unit:string};
export type ReportRow={materialId:string;previous:number|null;quantity:number};
export type ReportRevision={materialId:string;after:number;by:string;at:string;before:number;reason:string};
export type ReportCount={month:string;submittedAt:string;submittedBy:string;rows:ReportRow[];revisions:ReportRevision[]};

const escapeHtml=(text:unknown)=>String(text??'').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]||c));
const quantity=(value:number|null)=>value===null?'—':String(value);
export function reportRows(count:ReportCount,materials:ReportMaterial[]){
  const index=new Map(materials.map(m=>[m.id,m]));
  return count.rows.map(row=>{
    const item=index.get(row.materialId);
    const corrections=count.revisions.filter(r=>r.materialId===row.materialId);
    return {
      description:item?.description||'Unknown material',
      size:item?.size||'',
      unit:item?.unit||'',
      previous:row.previous,
      current:corrections.length?corrections[corrections.length-1].after:row.quantity,
      correction:corrections.length?corrections[corrections.length-1]:null
    };
  });
}
export function reportText(count:ReportCount,materials:ReportMaterial[]):string{
  const header=[
    'TIMBERSMITH JOINERY | MATERIAL STOCK REPORT',
    'Month: '+count.month,
    'Submitted by: '+count.submittedBy,
    'Submitted at: '+count.submittedAt,
    'Status: Submitted / Locked',
    '',
    'Description | Dimensions | Unit | Previous QTY | New QTY'
  ];
  const rows=reportRows(count,materials).flatMap(r=>[
    [r.description,r.size,r.unit,quantity(r.previous),quantity(r.current)].join(' | '),
    ...(r.correction?['  Corrected by: '+r.correction.by+' at '+r.correction.at+
      ' | '+r.correction.before+' -> '+r.correction.after+' | '+r.correction.reason]:[])
  ]);
  return [...header,...rows,'','NOTE: Differences do not establish purchases or usage.'].join('\n');
}
export function reportHtml(count:ReportCount,materials:ReportMaterial[]):string{
  const rows=reportRows(count,materials).map(row=>`<tr>
    <td>${escapeHtml(row.description)}</td><td>${escapeHtml(row.size)}</td>
    <td>${escapeHtml(row.unit)}</td><td>${escapeHtml(quantity(row.previous))}</td>
    <td>${escapeHtml(quantity(row.current))}</td>
  </tr>${row.correction?`<tr><td colspan="5" class="correction">
    Edited by: ${escapeHtml(row.correction.by)} · ${escapeHtml(row.correction.at)}
    · ${escapeHtml(row.correction.before)} → ${escapeHtml(row.correction.after)}
    · ${escapeHtml(row.correction.reason)}
  </td></tr>`:''}`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <title>TimberSmith Material Stock – ${escapeHtml(count.month)}</title>
  <style>
    body{font:13px Arial,sans-serif;margin:25px;color:#111}
    h1{font-size:20px;margin:0 0 10px}p{margin:5px 0}
    table{border-collapse:collapse;width:100%;margin-top:20px}
    th,td{border:1px solid #777;text-align:left;padding:7px;vertical-align:top}
    th{background:#eee}.correction{font-size:11px;background:#fafafa}
    .note{margin-top:18px;font-size:11px}
    @page{size:A4;margin:15mm}
  </style></head><body><h1>TimberSmith Joinery · Material Stock Report</h1>
    <p><strong>Month:</strong> ${escapeHtml(count.month)}</p>
    <p><strong>Submitted by:</strong> ${escapeHtml(count.submittedBy)}</p>
    <p><strong>Submitted at:</strong> ${escapeHtml(count.submittedAt)}</p>
    <p><strong>Status:</strong> Submitted / Locked</p>
    <table><thead><tr><th>Material</th><th>Dimensions</th><th>Unit</th><th>Previous QTY</th><th>New QTY</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="note">Differences between counts do not establish purchases or usage.</p>
  </body></html>`;
}
export function reportMailto(count:ReportCount,materials:ReportMaterial[]):string{
  const subject='TimberSmith Material Stock - '+count.month;
  const body=reportText(count,materials);
  // Mailto URLs are not reliable for long stock lists. Caller must
  // offer the report as a downloadable text file for large reports.
  return 'mailto:frans@tsjoinery.co.za?subject='+encodeURIComponent(subject)+
    (encodeURIComponent(body).length<1600?'&body='+encodeURIComponent(body):'');
}
export function reportFitsEmail(count:ReportCount,materials:ReportMaterial[]):boolean{
  return encodeURIComponent(reportText(count,materials)).length<1600;
}
