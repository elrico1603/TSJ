import assert from 'node:assert/strict';
const base='http://127.0.0.1:3001';
const result=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({email:'face-supervisor@local.test',password:'LocalFaceTest123!',returnSecureToken:true})
});
assert.equal(result.status,200);
const {idToken}=await result.json();
const headers={Authorization:'Bearer '+idToken};
const employee=await fetch(base+'/api/face-profiles/face-test-webcam/test-employee',{headers});
assert.equal(employee.status,200);
assert.equal((await employee.json()).employee.id,'face-test-webcam');
const denied=await fetch(base+'/api/face-profiles/face-test-webcam/test-employee');
assert.equal(denied.status,401);
const component=await fetch(base+'/src/components/EmployeeFaceRegistration.tsx').then(r=>r.text());
assert.match(component,/"VITE_TSJ_FACE_INTEGRATION":\s*"true"/);
assert.match(component,/"VITE_TSJ_LOCAL_PC_TEST":\s*"true"/);
for(const name of ['index.html','pilot.js','checks.js','vendor/human.js',
  'models/blazeface.json','models/facemesh.json','models/faceres.json','models/antispoof.json','models/liveness.json']){
  const response=await fetch(base+'/face-verification/'+name);
  assert.equal(response.status,200,name);
  if(name.endsWith('.json')){
    const manifest=await response.json();
    for(const group of manifest.weightsManifest)for(const shard of group.paths){
      assert.match(shard,/^[a-zA-Z0-9_.-]+$/);
      const weights=await fetch(base+'/face-verification/models/'+shard);
      assert.equal(weights.status,200,shard);
      assert.ok((await weights.arrayBuffer()).byteLength>0);
    }
  }
}
assert.equal((await fetch(base+'/api/clocking/events',{method:'POST',headers})).status,403);
console.log('PASS dedicated localhost preview: supervisor password login, authorized fictional employee read, unauthorized denial, all model manifests/shards, Clocking API blocked.');
