const {createHash,timingSafeEqual}=require('node:crypto');

function equalPassword(a,b){
 const digest=value=>createHash('sha256').update(value).digest();
 return timingSafeEqual(digest(a),digest(b));
}

module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 const {GITHUB_REPO,GITHUB_DATA_TOKEN,PLANNER_ACCESS_CODE}=process.env;
 if(!GITHUB_REPO||!GITHUB_DATA_TOKEN||!PLANNER_ACCESS_CODE)return res.status(503).json({error:'ยังตั้งค่า Environment Variables ไม่ครบ'});
 const authorization=req.headers.authorization||'';
 if(!authorization.startsWith('Bearer ')||!equalPassword(authorization.slice(7),PLANNER_ACCESS_CODE))return res.status(401).json({error:'รหัสเข้าใช้งานไม่ถูกต้อง'});
 if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'วิธีเรียกไม่รองรับ'});
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(GITHUB_REPO))return res.status(503).json({error:'GITHUB_REPO ต้องเป็น username/repository'});
 const base='https://api.github.com/repos/'+GITHUB_REPO;
 const headers={Authorization:'Bearer '+GITHUB_DATA_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'Daycare-Menu-Planner'};
 const request=(path,options={})=>fetch(base+path,{...options,headers,signal:AbortSignal.timeout(10000)});
 try{
  const upstream=await request('/contents/planner.json');
  if(upstream.status===404){
   const repository=await request('');
   if(!repository.ok)return res.status(502).json({error:'GitHub ไม่พบคลังข้อมูลหรือ Token ไม่มีสิทธิ์เข้าถึง'});
  }else if(!upstream.ok)return res.status(502).json({error:'อ่านไฟล์จาก GitHub ไม่สำเร็จ ('+upstream.status+')'});
  const file=upstream.ok?await upstream.json():null;
  if(req.method==='GET'){
   const payload=file?Buffer.from(file.content,'base64').toString('utf8'):'';
   return res.status(200).json({revision:file?.sha??'',payload});
  }
  const {revision,payload}=typeof req.body==='string'?JSON.parse(req.body):req.body??{};
  if(typeof revision!=='string'||typeof payload!=='string'||Buffer.byteLength(payload)>650000)return res.status(400).json({error:'ข้อมูลแผนไม่ถูกต้องหรือเกิน 650 KB'});
  const state=JSON.parse(payload);
  if(!state?.archive||Array.isArray(state.archive)||!state.archive[state.activeMonth]||!Array.isArray(state.menus)||!Array.isArray(state.fruits))return res.status(400).json({error:'โครงข้อมูลแผนไม่ถูกต้อง'});
  if((file?.sha??'')!==revision)return res.status(409).json({conflict:true});
  const body={message:'Save daycare menu plan',content:Buffer.from(payload).toString('base64')};
  if(file)body.sha=file.sha;
  const write=await request('/contents/planner.json',{method:'PUT',body:JSON.stringify(body)});
  if(write.status===409||write.status===422){
   const latest=await request('/contents/planner.json');
   if(latest.ok&&(await latest.json()).sha!==revision)return res.status(409).json({conflict:true});
  }
  if(!write.ok)return res.status(502).json({error:'บันทึกลง GitHub ไม่สำเร็จ ('+write.status+') ตรวจสิทธิ์ Contents: Read and write'});
  return res.status(200).json({revision:(await write.json()).content.sha});
 }catch(error){
  if(error instanceof SyntaxError)return res.status(400).json({error:'ไฟล์หรือข้อมูล JSON ไม่ถูกต้อง'});
  return res.status(502).json({error:'ติดต่อ GitHub ไม่สำเร็จ กรุณาลองใหม่'});
 }
};
