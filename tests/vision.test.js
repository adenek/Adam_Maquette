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
const mockSettings = {credentials:async()=>({apiKey:key,effort:'medium',model:'gpt-6.1-terra'})};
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

test('browsers share the first autosaved key and stale settings cannot overwrite it',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'decal-browsers-'));
  const file=join(dir,'vision.json');
  t.after(async()=>{ await unlink(file).catch(()=>{}); await rmdir(dir); });
  const open=()=>createSettings(file,async (value,decrypt)=>{
    assert.equal(value,decrypt?'protected':key);
    return decrypt?key:'protected';
  });
  const shared=open();
  const first=shared.save({apiKey:key,onlyIfMissing:true});
  const stale=shared.save({apiKey:'other-browser-key',onlyIfMissing:true});
  const preference=shared.save({effort:'low'});
  const status=shared.status();
  await assert.rejects(stale,error=>error.status===409);
  assert.equal((await first).configured,true);
  assert.deepEqual(await status,await preference);
  assert.deepEqual(await open().status(),{configured:true,effort:'low',model:'gpt-6.1-terra'});
  assert.equal((await open().credentials()).apiKey,key);
});

test('test and save keeps the verified key across projects and restarts, including after a failed replacement',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'decal-tested-key-'));
  const file=join(dir,'vision.json');
  t.after(async()=>{ await unlink(file).catch(()=>{}); await rmdir(dir); });
  const open=()=>createVision({
    settings:createSettings(file,async (value,decrypt)=>{
      assert.equal(value,decrypt?'protected':key);
      return decrypt?key:'protected';
    }),
    fetchImpl:async(url,options)=>{
      if(options.headers.Authorization!=='Bearer '+key) return Response.json({},{status:401});
      if(options.method==='GET') return Response.json({id:'gpt-6.1-terra'});
      const reading={description:'Dashes',lettering:'',uncertainty:''};
      return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(reading)}]}]});
    },
  });
  const first=open();
  await first.settings.save({effort:'high'});
  await first.test({apiKey:key});
  assert.equal((await first.settings.status()).configured,false);
  const result=await first.test({apiKey:key,saveKey:true});
  assert.deepEqual(result,{available:true,settings:{configured:true,model:'gpt-6.1-terra',effort:'high'}});
  assert.ok(!(await readFile(file,'utf8')).includes(key));
  await assert.rejects(first.test({apiKey:'invalid-replacement',saveKey:true}),/rejected/);
  const next=open();
  assert.deepEqual(await next.settings.status(),result.settings);
  assert.deepEqual(await next.test({}),{available:true});
  const image=await input();
  for(const name of ['first.png','second.png']){
    const project=validateProject({version:1,source:{name,url:image},items:[]});
    const reading=await next.run('inspect',{image:project.source.url});
    assert.equal(reading.description,'Dashes');
  }
  await next.settings.save({removeKey:true});
  await assert.rejects(open().test({}),/Settings/);
});

test('legacy preferences use Terra and unavailable overrides never reach OpenAI',async t=>{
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
  assert.deepEqual(await open().status(),{model:'gpt-6.1-terra',configured:true,effort:'low'});
  await vision.test({});
  const review=await vision.run('inspect',{image});
  await vision.run('rebuild',{image,confirmed:true,...review});
  assert.deepEqual(calls.splice(0),['https://api.openai.com/v1/models/gpt-6.1-terra','gpt-6.1-terra','gpt-6.1-terra']);
  for(const model of ['gpt-6-luna','gpt-6.2-sol','gpt-6.3-astra','other','__proto__',null,['gpt-6.1-terra']]){
    await assert.rejects(open().save({model}),err=>err.status===400);
    await assert.rejects(vision.test({model}),err=>err.status===400);
    await assert.rejects(vision.run('inspect',{image,model}),err=>err.status===400);
    await assert.rejects(vision.run('rebuild',{image,model,confirmed:true,...review}),err=>err.status===400);
  }
  assert.equal(calls.length,0);
  const denied=createVision({settings:open(),fetchImpl:async()=>Response.json({},{status:403})});
  await assert.rejects(denied.test({}),/GPT-6.1 Terra/);
  assert.equal((await open().save({removeKey:true})).model,'gpt-6.1-terra');
});

test('reasoning changes preserve the existing key and reach inspection and rebuild after reload',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'decal-reasoning-'));
  const file=join(dir,'vision.json');
  t.after(async()=>{ await unlink(file).catch(()=>{}); await rmdir(dir); });
  // Simulate an existing installation with no saved reasoning preference.
  await writeFile(file, JSON.stringify({model:'gpt-6.1-terra',encrypted:'protected'}));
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
    assert.deepEqual(saved,{model:'gpt-6.1-terra',effort,configured:true});
    assert.deepEqual(await open().status(),saved);
    const review=await vision.run('inspect',{image});
    await vision.run('rebuild',{image,confirmed:true,...review});
    assert.deepEqual(calls.splice(0),[['gpt-6.1-terra',effort],['gpt-6.1-terra',effort]]);
  }
  for (const effort of ['invalid',null,['low']]) {
    await assert.rejects(open().save({effort}),err=>err.status===400);
  }
  assert.equal((await open().status()).effort,'high');
  assert.equal((await open().save({removeKey:true})).effort,'high');
});

test('server uses GPT-6.1 Terra medium for both stages, accepts corrections and exports only vectors',async t=>{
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
    assert.equal(payload.model,'gpt-6.1-terra');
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

test('references follow the original, are stripped of metadata and never set the canvas size',async()=>{
  const calls=[];
  const vision=createVision({settings:mockSettings,fetchImpl:async(url,opt)=>{
    calls.push(JSON.parse(opt.body));
    const data=calls.length===1 ? {description:'A stripe',lettering:'A',uncertainty:''} : {parts:[part]};
    return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(data)}]}]});
  }});
  const image=await input();
  const png=await sharp({create:{width:25,height:100,channels:3,background:'#fff'}}).png().toBuffer();
  const reference='data:image/png;base64,'+Buffer.concat([png,Buffer.from('private data')]).toString('base64');
  const references=[reference,image];
  const review=await vision.run('inspect',{image,references});
  const result=await vision.run('rebuild',{image,references,...review,confirmed:true,lettering:'B'});
  assert.equal(calls.length,2);
  for(const payload of calls) {
    assert.match(payload.instructions,/first image is the only decal/i);
    assert.match(payload.instructions,/visual references only/i);
    assert.match(payload.instructions,/disregard a photo if the match is uncertain/i);
    assert.match(payload.instructions,/flat, front-facing artwork/i);
    assert.match(payload.instructions,/perspective.*surface curvature/i);
    assert.match(payload.instructions,/exclude the object.*glare.*neighbouring markings/i);
    assert.match(payload.instructions,/confirmed lettering always takes priority/i);
    const content=payload.input[0].content;
    const images=content.filter(entry=>entry.type==='input_image');
    assert.equal(images.length,3);
    assert.match(content[2].text,/Reference 1.*real object/);
    assert.match(content[4].text,/Reference 2/);
    const dimensions=[];
    for (const entry of images) {
      const bytes=Buffer.from(entry.image_url.split(',')[1],'base64');
      assert.ok(!bytes.includes('private data'));
      const {width,height}=await sharp(bytes).metadata();
      dimensions.push([width,height]);
    }
    assert.deepEqual(dimensions,[[768,384],[25,100],[48,24]]);
  }
  assert.match(calls[1].input[0].content[0].text,/"lettering":"B"/);
  assert.match(result.svg,/viewBox="0 0 48 24"/);
  const svg=sheetSvg({width:100,height:100},[{id:'a',x:0,y:0,width:48,height:24}],
    [{id:'a',name:'A',box:{width:48,height:24},image,references,svg:result.svg}]);
  assert.doesNotMatch(svg,/<image|data:image/);
});

test('invalid or excessive references are rejected before contacting OpenAI',async()=>{
  let requests=0;
  const vision=createVision({settings:mockSettings,fetchImpl:async()=>{ requests++; }});
  const image=await input();
  const large=await sharp({create:{width:2000,height:1,channels:3,background:'#000'}}).png().toBuffer();
  for(const references of [null,image,Array(5).fill(image),['https://example.com/image.png'],
    ['data:image/png;base64,AAAA'],['data:image/png;base64,'+large.toString('base64')]]) {
    await assert.rejects(vision.run('inspect',{image,references}),/reference/i);
  }
  assert.equal(requests,0);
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
    assert.equal(url,'https://api.openai.com/v1/models/gpt-6.1-terra');
    assert.equal(options.body,undefined);
    return Response.json({id:'gpt-6.1-terra'});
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
