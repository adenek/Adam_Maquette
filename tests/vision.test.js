import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createApp } from '../server/index.js';
import { createVision, renderDrawing } from '../server/vision.js';
import { createSettings } from '../server/vision-settings.js';
import { validateProject } from '../src/lib/project.js';
import { sheetSvg } from '../src/lib/export.js';
import { makePdf } from '../server/processing.js';

const key = 'dummy-vision-test-key';
const part = {path:'M100 100 H220 V160 H100 Z',fill:'#dd1212',stroke:'none',width:0,count:4,dx:190,dy:0};
const icon = { ...part, count:1, path:'M100 450 L500 190 L900 450 Z M400 390 L500 310 L600 390 Z' };
const mockSettings = {credentials:async()=>({apiKey:key,effort:'medium',model:'gpt-6.3-astra'})};
async function input() {
  const png = await sharp('public/demo-sheet.jpg').extract({left:291,top:256,width:48,height:24}).png().toBuffer();
  return 'data:image/png;base64,'+png.toString('base64');
}

test('Windows key persists encrypted across server instances, can be removed and is never returned', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'decal-key-'));
  const file=join(dir,'vision.json');
  t.after(async()=>{ await unlink(file).catch(()=>{}); await rmdir(dir); });
  const first=createSettings(file);
  assert.equal((await first.status()).configured,false);
  const saved=await first.save({apiKey:key});
  assert.deepEqual(saved,{configured:true,model:'gpt-6.1-terra',effort:'medium'});
  assert.ok(!(await readFile(file,'utf8')).includes(key));
  const next=createSettings(file);
  assert.equal((await next.credentials()).apiKey,key);
  assert.equal((await next.save({removeKey:true})).configured,false);
  await assert.rejects(first.credentials(),/Settings/);
});

test('model selection persists independently of the key, connection tests and single decal overrides',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'decal-model-'));
  const file=join(dir,'vision.json');
  t.after(async()=>{ await unlink(file).catch(()=>{}); await rmdir(dir); });
  const open=()=>createSettings(file, async (value,decrypt)=>{
    assert.ok(decrypt);
    assert.equal(value,'protected');
    return key;
  });
  assert.equal((await open().status()).model,'gpt-6.1-terra');
  await writeFile(file,JSON.stringify({model:'gpt-6.3-astra',encrypted:'protected',effort:'low'}));
  const calls=[];
  const vision=createVision({settings:open(),fetchImpl:async(url,opt)=>{
    if(opt.method==='GET'){
      calls.push(url);
      assert.equal(opt.body,undefined);
      return Response.json({id:url.split('/').pop()});
    }
    const body=JSON.parse(opt.body);
    calls.push(body.model);
    assert.equal(body.reasoning.effort,'low');
    const data=body.text.format.name==='decal_reading'
      ? {description:'Dashes',lettering:'',uncertainty:''} : {parts:[part]};
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]});
  }});
  const image=await input();
  for(const model of ['gpt-6-luna','gpt-6.1-terra','gpt-6.2-sol','gpt-6.3-astra']){
    const previous=await open().status();
    await vision.test({model});
    assert.deepEqual(await open().status(),previous);
    await open().save({model});
    assert.deepEqual(await open().status(),{model,configured:true,effort:'low'});
    const review=await vision.run('inspect',{image});
    await vision.run('rebuild',{image,confirmed:true,...review});
    await vision.run('rebuild',{image,confirmed:true,...review,model:previous.model});
    await vision.run('inspect',{image,model:previous.model});
    assert.deepEqual(calls.splice(0),['https://api.openai.com/v1/models/'+model,model,model,previous.model,previous.model]);
    assert.equal((await open().status()).model,model);
  }
  for(const model of ['other','__proto__',null,['gpt-6-luna']]){
    await assert.rejects(open().save({model}),err=>err.status===400);
    await assert.rejects(vision.test({model}),err=>err.status===400);
    await assert.rejects(vision.run('inspect',{image,model}),err=>err.status===400);
  }
  assert.equal(calls.length,0);
  const denied=createVision({settings:open(),fetchImpl:async()=>Response.json({},{status:403})});
  await assert.rejects(denied.test({model:'gpt-6-luna'}),/GPT-6 Luna/);
  assert.equal((await open().save({removeKey:true})).model,'gpt-6.3-astra');
});

test('reasoning changes preserve the existing key and reach inspection and rebuild after reload',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'decal-reasoning-'));
  const file=join(dir,'vision.json');
  t.after(async()=>{ await unlink(file).catch(()=>{}); await rmdir(dir); });
  // Simulate an existing installation with no saved reasoning preference.
  await writeFile(file, JSON.stringify({model:'gpt-6.3-astra',encrypted:'protected'}));
  const open=()=>createSettings(file, async (value,decrypt)=> {
    assert.equal(decrypt,true,'changing reasoning must not re-encrypt the key');
    assert.equal(value,'protected');
    return key;
  });
  assert.equal((await open().status()).effort,'medium');
  const calls=[];
  const vision=createVision({settings:open(),fetchImpl:async(url,opt)=>{
    const body=JSON.parse(opt.body);
    calls.push([body.model,body.reasoning.effort]);
    const data=body.text.format.name==='decal_reading'
      ? {description:'Dashes',lettering:'',uncertainty:''} : {parts:[part]};
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]});
  }});
  const image=await input();
  for(const effort of ['low','medium','high']) {
    const saved=await open().save({effort});
    assert.deepEqual(saved,{model:'gpt-6.3-astra',effort,configured:true});
    assert.deepEqual(await open().status(),saved);
    const review=await vision.run('inspect',{image});
    await vision.run('rebuild',{image,confirmed:true,...review});
    assert.deepEqual(calls.splice(0),[['gpt-6.3-astra',effort],['gpt-6.3-astra',effort]]);
  }
  for (const effort of ['invalid',null,['low']]) {
    await assert.rejects(open().save({effort}),err=>err.status===400);
  }
  assert.equal((await open().status()).effort,'high');
  assert.equal((await open().save({removeKey:true})).effort,'high');
});

test('server uses GPT-6.3 Astra medium for both stages, accepts corrections and exports only vectors',async t=>{
  const calls=[];
  const image=await input();
  const reading={description:'Red marking',lettering:'Adb',uncertainty:'Check second character.'};
  const vision=createVision({settings:mockSettings,fetchImpl:async(url,opt)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(opt.headers.Authorization,'Bearer '+key);
    const payload=JSON.parse(opt.body);
    calls.push(payload);
    const result=payload.text.format.name==='decal_reading' ? reading : {parts:[part,icon]};
    return Response.json({output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:JSON.stringify(result)}]}]});
  }});
  const server=createApp(vision).listen(0,'127.0.0.1');
  await once(server,'listening'); t.after(()=>server.close());
  const post=async(route,body)=>fetch(`http://127.0.0.1:${server.address().port}/api/vision/${route}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('rebuild',{image})).status,400);
  assert.equal(calls.length,0);
  assert.deepEqual(await (await post('inspect',{image})).json(),reading);
  const review={image,confirmed:true,lettering:'A4b',description:'Triangle and dashes'};
  const response=await post('rebuild',review);
  const result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  assert.equal(calls.length,2);
  for(const payload of calls) {
    assert.equal(payload.model,'gpt-6.3-astra');
    assert.equal(payload.reasoning.effort,'medium');
    assert.equal(payload.store,false);
    assert.equal(payload.text.format.strict,true);
    assert.match(payload.input[0].content[1].image_url,/^data:image\/png;base64,/);
  }
  assert.match(calls[1].input[0].content[0].text,/A4b/);
  assert.equal((result.svg.match(/<path /g)||[]).length,5);
  assert.doesNotMatch(result.svg,/<text|font|<image|<rect|href/);
  const item={id:'a',box:{x:0,y:0,width:48,height:24},image,svg:result.svg,reconstruction:{kind:'vision',settings:result.settings}};
  const project=validateProject({version:1,source:{url:image},items:[item]});
  assert.equal(project.items[0].reconstruction.settings.lettering,'A4b');
  assert.ok(!JSON.stringify(project).includes(key));
  const page={width:100,height:100};
  const svg=sheetSvg(page,[{id:'a',width:48,height:24,x:5,y:5}],project.items,{paper:'white'});
  const pdf=await makePdf({page,svg});
  assert.doesNotMatch(pdf.toString('latin1'),/\/Subtype \/Image/);
  const pixels=await sharp(Buffer.from(svg)).resize(1000,1000).ensureAlpha().extractChannel(3).raw().toBuffer();
  assert.equal(pixels[0],0);
  assert.equal(pixels[110*1000+120],255);
  assert.equal(pixels[220*1000+290],0,'unpainted triangular hole');
});

test('inspection includes separate labels and rebuild honours the corrected code beside the graphic',async()=>{
  const calls=[];
  const label={description:'Two columns of dashes with a code on the right.',lettering:'A61',uncertainty:'Last character could be I.'};
  const vision=createVision({settings:mockSettings,fetchImpl:async(url,opt)=>{
    const body=JSON.parse(opt.body);
    calls.push(body);
    const data=calls.length===1 ? label : {parts:[part]};
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]});
  }});
  const image=await input();
  const review=await vision.run('inspect',{image});
  assert.deepEqual(review,label);
  assert.equal(calls.length,1);
  assert.match(calls[0].instructions,/include all visible lettering[^.]*reference labels/i);
  assert.match(calls[0].instructions,/alternatives in uncertainty/i);
  await vision.run('rebuild',{image,description:review.description,lettering:'A6I',confirmed:true});
  assert.match(calls[1].instructions,/confirmed lettering[^.]*reference labels/i);
  for(const call of calls) assert.doesNotMatch(call.instructions,/ignore[^.]*reference labels/i);
  const prompt=calls[1].input[0].content[0].text;
  assert.match(prompt,/"lettering":"A6I"/);
  assert.doesNotMatch(prompt,/A61/);
});

test('graphics-only review pauses after inspection and preserves blank lettering on explicit confirmation',async()=>{
  const requests=[];
  const vision=createVision({settings:mockSettings,fetchImpl:async(url,opt)=>{
    requests.push(JSON.parse(opt.body));
    const data=requests.length===1 ? {description:'Four red dashes',lettering:'',uncertainty:''} : {parts:[part]};
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]});
  }});
  const image=await input();
  const review=await vision.run('inspect',{image});
  assert.equal(review.lettering,'');
  await assert.rejects(vision.run('rebuild',{...review,image}),/Confirm/);
  assert.equal(requests.length,1);
  const result=await vision.run('rebuild',{...review,image,confirmed:true});
  assert.equal(result.settings.lettering,'');
  assert.equal((result.svg.match(/<path /g)||[]).length,4);
  assert.match(requests[1].input[0].content[0].text,/"lettering":""/);
});

test('API connection check sends no picture and errors do not echo credentials',async()=>{
  const service=createVision({settings:mockSettings,fetchImpl:async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/models/gpt-6.3-astra');
    assert.equal(options.body,undefined);
    return Response.json({id:'gpt-6.3-astra'});
  }});
  assert.equal((await service.test({})).available,true);
  const denied=createVision({settings:mockSettings,fetchImpl:async()=>Response.json({error:key},{status:401})});
  await assert.rejects(denied.test({}),err=>!err.message.includes(key)&&err.status===502);
});

test('unsafe markup, invalid geometry, excessive repeats and full backing are rejected',async()=>{
  for(const override of [{path:'M0 0 L1 2"/><script/>'},{path:'M1'},{count:5000},{fill:'url(http://example.com)'},{path:'M0 0 H1000 V500 H0 Z',count:1}]){
    await assert.rejects(renderDrawing({parts:[{...part,...override}]},80,40),err=>err.status===422);
  }
});
