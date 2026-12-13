import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { rebuildCharacters } from '../server/characters.js';
import { makePdf } from '../server/processing.js';
import { sheetSvg } from '../src/lib/export.js';
import { validateProject } from '../src/lib/project.js';
import { drawGlyph } from '../src/lib/letterShapes.js';

const url = bytes => 'data:image/png;base64,' + bytes.toString('base64');
const crop = async (left,top,width,height) => url(await sharp('public/demo-sheet.jpg')
  .extract({left,top,width,height}).png().toBuffer());

test('explicit confirmation is required and unsupported characters are never replaced with other letters',async () => {
  const image=await crop(291,256,43,27);
  const input={image,text:'A4b'};
  await assert.rejects(rebuildCharacters(input),/Confirm/);
  for(const entry of [{confirmed:false},{text:'  '},{weight:8},{color:'red'},{text:'A4☂'},{text:'A\n\nb'}]) {
    await assert.rejects(rebuildCharacters({...input,confirmed:true,...entry}),error=>error.status===400 || error.status===422);
  }
  const blank=url(await sharp({create:{width:60,height:40,channels:4,background:'#d9fcfe'}}).png().toBuffer());
  await assert.rejects(rebuildCharacters({...input,confirmed:true,image:blank}),/No distinct ink/);
});

test('confirmed letters control the output, including the closed 4, with no background or font',async () => {
  const image=await crop(291,256,43,27);
  const result=await rebuildCharacters({image,text:'A4b',confirmed:true});
  assert.equal(result.estimated,false);
  assert.deepEqual(result.settings,{text:'A4b',weight:1,color:'#000000'});
  assert.equal(result.count,3);
  assert.equal((result.svg.match(/<path /g)||[]).length,3);
  assert.doesNotMatch(result.svg,/<rect|<text|<image|font|NaN|Infinity|href/i);
  assert.notEqual(result.svg,(await rebuildCharacters({image,text:'Adb',confirmed:true})).svg);
  const mask=await sharp(Buffer.from(result.svg),{density:720}).ensureAlpha().extractChannel(3).raw().toBuffer();
  const alpha=(x,y)=>mask[Math.round(y*10)*430+Math.round(x*10)];
  for(const [x,y] of [[1,1],[11.5,12],[23,12],[33.5,14]]) assert.equal(alpha(x,y),0,`clear at ${x},${y}`);
  assert.ok(mask.some(a=>a===255));
  const item={id:'a',box:{x:0,y:0,width:43,height:27},image,svg:result.svg,reconstruction:{kind:'characters',settings:result.settings}};
  const opened=validateProject({version:1,source:{url:image},items:[item]});
  assert.deepEqual(opened.items[0].reconstruction,item.reconstruction);
  const page={width:100,height:100};
  const sheet=sheetSvg(page,[{id:'a',width:43,height:27,x:5,y:5}],opened.items,{paper:'white'});
  assert.doesNotMatch(sheet,/<rect|<text|<image|checker|font/i);
  const pdf=await makePdf({page,svg:sheet});
  const bytes=pdf.toString('latin1');
  assert.doesNotMatch(bytes,/\/Subtype \/Image/);
  const commands=Array.from(bytes.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),m=>inflateSync(Buffer.from(m[1],'latin1')).toString()).join('\n');
  assert.equal((commands.match(/^f\*$/gm)||[]).length,3,'only the three letter outlines are filled with holes');
  assert.doesNotMatch(commands,/^f$/m);

});

test('small joined words and accented text remain separate vector characters',async()=>{
  for (const [image,text] of [[await crop(24,505,72,12),'Nur hier betreten'],[await crop(24,452,77,14),'Reifendruck 5.5 atü']]) {
    const result=await rebuildCharacters({confirmed:true,image,text});
    assert.equal(result.count,text.replace(/ /g,'').length);
    assert.ok(result.estimated);
    assert.equal((result.svg.match(/<path /g)||[]).length,result.count);
    assert.doesNotMatch(result.svg,/NaN|Infinity|<image/);
    const raster=await sharp(Buffer.from(result.svg)).ensureAlpha().raw().toBuffer();
    assert.equal(raster[3],0);
  }
});

test('white and translucent strokes on separate lines preserve holes, ink and line positions',async()=>{
  for(const backing of ['<rect width="60" height="80" fill="#d9fcfe"/>','']) {
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="60" height="80">${backing}<path d="M12 5H45V31H12Z M12 44H45V70H12Z" stroke="#fff" fill="none" stroke-width="4"/></svg>`;
    const image=url(await sharp(Buffer.from(svg)).png().toBuffer());
    const result=await rebuildCharacters({confirmed:true,image,text:'O\nO'});
    assert.equal(result.settings.color,'#ffffff');
    assert.equal(result.count,2);
    const pixels=await sharp(Buffer.from(result.svg)).ensureAlpha().raw().toBuffer();
    for(const y of [0,18,37,57,79]) assert.equal(pixels[(60*y+28)*4+3],0);
    for(const y of [5,44]) assert.ok(pixels[(60*y+28)*4+3]>100);
  }
});

test('all supported Latin letters and numerals produce valid independent paths',async()=>{
  for(const char of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ßüČé') {
    const glyph=drawGlyph(char,{x:2,y:2,width:30,height:40},4,'#123456');
    assert.doesNotMatch(glyph,/undefined|NaN|Infinity|<text|font/);
    const data=await sharp(Buffer.from(`<svg width="34" height="44" xmlns="http://www.w3.org/2000/svg">${glyph}</svg>`)).ensureAlpha().extractChannel(3).raw().toBuffer();
    assert.ok(data.some(v=>v>128),char);
  }
});
