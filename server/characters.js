import sharp from 'sharp';
import { PNG } from 'pngjs';
import { decodeImage, InputError } from './processing.js';
import { estimateBackground } from '../src/lib/matting.js';
import { drawGlyph } from '../src/lib/letterShapes.js';

function measure(source) {
  const { width, height, data } = source;
  const bg = estimateBackground(source);
  const mask = Buffer.alloc(width * height);
  const hist = new Uint32Array(256);
  let transparent = 0;
  for (let k=3; k<data.length; k+=4) if (data[k]<32) transparent++;
  for (let i=0; i<mask.length; i++) {
    const k=4*i;
    mask[i] = transparent > mask.length*0.1 ? data[k+3] : Math.round(Math.max(
      ...bg.map((c,j) => Math.abs(data[k+j]-c))) * data[k+3]/255);
    hist[mask[i]]++;
  }
  let peak=255, count=0;
  while (peak && (count+=hist[peak]) < mask.length*0.002) peak--;
  if (peak<12) throw new InputError('No distinct ink found. Select just the lettering and leave a narrow margin.',422);
  const rgb=[0,0,0];
  let samples=0;
  for(let i=0;i<mask.length;i++) {
    mask[i]=Math.min(255,Math.round(mask[i]*255/peak));
    if(mask[i]>=250) {
      for(let j=0;j<3;j++) rgb[j]+=data[4*i+j];
      samples++;
    }
  }
  const ink=rgb.map(c=>Math.round(c/samples));
  const color=Math.max(...ink)<50 ? '#000000' : Math.min(...ink)>239 ? '#ffffff'
    : '#'+ink.map(c=>c.toString(16).padStart(2,'0')).join('');
  return {mask,width,height,color};
}

function project({mask,width}, box, vertical) {
  const sums=new Float64Array(vertical?box.height:box.width);
  for(let y=0;y<box.height;y++) for(let x=0;x<box.width;x++) {
    const a=mask[(box.y+y)*width+box.x+x];
    if(a>=128) sums[vertical?y:x]+=a/255;
  }
  return sums;
}
function ranges(values) {
  const runs=[];
  for(let i=0;i<values.length;i++) {
    if(!values[i]) continue;
    const start=i;
    while(i<values.length && values[i]) i++;
    runs.push([start,i]);
  }
  return runs;
}
function inkBox(source,box) {
  const xs=ranges(project(source,box,false)), ys=ranges(project(source,box,true));
  if(!xs.length) return null;
  return { x:box.x+xs[0][0], y:box.y+ys[0][0],
    width:xs.at(-1)[1]-xs[0][0], height:ys.at(-1)[1]-ys[0][0] };
}

// If runs touch or break apart, prefer low-ink cuts near the expected
// advance of each confirmed character. Each segment owns at least one pixel.
function split(values,weights) {
  const runs=ranges(values);
  if(runs.length===weights.length) return {runs,estimated:false};
  const n=weights.length, length=values.length;
  if(length<n) throw new InputError('Too many characters or lines for this crop. Check the reading and line breaks.',422);
  const total=weights.reduce((a,b)=>a+b,0);
  const pitch=length/n;
  let max=1;
  for(const v of values) max=Math.max(max,v);
  let previous=0, sum=0;
  const parts=weights.map((weight,i)=>{
    sum+=weight;
    const target=length*sum/total;
    let end=length, loss=Infinity;
    if(i<n-1) {
      const first=Math.max(previous+1,Math.floor(target-pitch*0.55));
      const last=Math.max(previous+1,Math.ceil(target+pitch*0.55));
      for(let j=Math.min(first,length-(n-i-1));j<=Math.min(last,length-(n-i-1));j++) {
        const score=(values[j-1]+values[j])/(2*max)+1.4*((j-target)/pitch)**2;
        if(score<loss) {loss=score; end=j;}
      }
    }
    const part=[previous,end]; previous=end;
    return part;
  });
  return {runs:parts,estimated:true};
}

function penWidth(source,box) {
  const samples=[];
  const {width,mask}=source;
  for(let y=box.y;y<box.y+box.height;y+=Math.max(1,Math.floor(box.height/80))) {
    let run=0;
    for(let x=box.x;x<=box.x+box.width;x++) {
      if(x<box.x+box.width && mask[y*width+x]>=128) run++;
      else if(run) { samples.push(run); run=0; }
    }
  }
  samples.sort((a,b)=>a-b);
  return Math.max(.1,Math.min(box.height*.21,Math.max(box.height*.065,samples[Math.floor(samples.length*.32)] || 1)));
}

function advance(ch) {
  if (/[ilI.:!,]/.test(ch)) return .42;
  if (/[rftj]/.test(ch)) return .62;
  if (/[mMWw]/.test(ch)) return 1.48;
  if (/[A-Z]/.test(ch)) return 1.18;
  return 1;
}

// Estimate the bowl join and crossbar from ink on the interior of a glyph.
// Ignore the stem and the outer diagonal edges. Missing edges retain the
// construction's default proportions.
function fitInterior(source, char, bounds) {
  const {x,y,width,height} = bounds;
  if (height < 10 || width < 6 || !'A4b'.includes(char)) return;
  const bowl = char === 'b';
  const start = Math.round(width * (bowl ? .42 : .34));
  const end = Math.round(width * (bowl ? .68 : .55));
  const from = Math.ceil(height * (bowl ? .12 : .4));
  const until = Math.floor(height * (bowl ? .39 : .76));
  for (let row=from; row<=until; row++) {
    let coverage=0;
    for (let col=start; col<end; col++) coverage+=source.mask[(y+row)*source.width+x+col];
    if (coverage >= (end-start)*140) {
      bounds[bowl ? 'bowl' : 'bar']=row;
      return;
    }
  }
}

// At five or six pixels high, even a one-column error can close an entire
// letter. Use the measured word envelope and a shared baseline in that case.
function fitLine(source, box, line) {
  const words = line.trim().split(/\s+/u).map(word => Array.from(word));
  const columns = project(source, box, false);
  const extents = ranges(columns);
  const gaps = extents.slice(1).map(([start], i) => ({ start: extents[i][1], end: start }));
  const weights = words.map(word => word.reduce((sum,ch) => sum + advance(ch), 0));
  const pitch = box.width / (weights.reduce((sum,w)=>sum+w,0)+.55*(words.length-1));
  const breaks = [];
  let target = 0;
  for (const weight of weights.slice(0,-1)) {
    target += (weight+.55)*pitch;
    let best, loss = Infinity;
    for (const gap of gaps) {
      if (gap.start <= (breaks.at(-1)?.end ?? 0)) continue;
      const distance = Math.abs((gap.start+gap.end)/2-(target-.275*pitch));
      const cost = distance - .8*(gap.end-gap.start);
      if (distance < 1.6*pitch && cost < loss) { best=gap; loss=cost; }
    }
    if (!best) break;
    breaks.push(best);
  }
  const guessedWords = breaks.length !== words.length-1;
  const spans = guessedWords ? split(columns, weights).runs : words.map((_,i) =>
    [breaks[i-1]?.end ?? 0, breaks[i]?.start ?? box.width]);
  const pen = penWidth(source,box);
  const descender = /[gjpqy]/.test(line) ? .21 : 0;
  const ascender = /[A-Z0-9bdfhijkltß]|[À-ž]/.test(line) ? .26 : 0;
  let estimated = guessedWords;
  const glyphs = words.flatMap((word,i) => {
    const [left,right] = spans[i];
    const marks = ranges(columns.slice(left,right));
    const reliable = marks.length === word.length && (box.height >= 10 || word.length === 1);
    const unit = (right-left)/weights[i];
    let cursor = left;
    return word.map((char,j) => {
      if (reliable) {
        const [start,end] = marks[j];
        const bounds = inkBox(source,{...box,x:box.x+left+start,width:end-start});
        fitInterior(source,char,bounds);
        return {char,box:bounds,pen};
      }
      estimated = true;
      const step = advance(char)*unit;
      const gap = Math.min(step*.34,unit*.17);
      const x = box.x+cursor+(j===0 && !guessedWords ? 0 : gap/2);
      cursor += step;
      const width = box.x+cursor-x-(j===word.length-1 && !guessedWords ? 0 : gap/2);
      let top = /[acegmnopqrsuvwxyz]/.test(char) ? ascender : 0;
      let bottom = /[gjpqy]/.test(char) ? 1 : 1-descender;
      if (char === '.') top = bottom-.16;
      if (char === '-') { top=.48; bottom=.64; }
      return {char,box:{x,y:box.y+top*box.height,width,height:(bottom-top)*box.height},
        pen:Math.min(pen,box.height*.16)};
    });
  });
  return {glyphs,estimated};
}

const svg=(w,h,paths)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${paths}</svg>`;
function compose(glyphs,factor,color) {
  return glyphs.map(({char,box,pen})=>drawGlyph(char,box,pen*factor,color)).join('');
}

// Forward fit against a softened rendering. Only the comparison is blurred.
async function fitWeight(source,glyphs) {
  const {width,height,mask}=source;
  const scale=Math.min(4,512/Math.max(width,height));
  const w=Math.max(1,Math.round(width*scale)), h=Math.max(1,Math.round(height*scale));
  const target=await sharp(mask,{raw:{width,height,channels:1}}).resize(w,h,{fit:'fill'}).greyscale().raw().toBuffer();
  const blur=Math.max(.5,Math.min(6,glyphs[0].pen*.29*scale));
  let best=1, loss=Infinity;
  for(const factor of [1,.85,1.15,.7,1.3]) {
    const data=svg(width,height,compose(glyphs,factor,'#000000'));
    const rendered=await sharp(Buffer.from(data),{density:Math.max(1,Math.round(72*scale))})
      .resize(w,h,{fit:'fill'}).ensureAlpha().extractChannel(3).blur(blur).raw().toBuffer();
    let error=0;
    for(let i=0;i<target.length;i++) error+=(target[i]-rendered[i])**2;
    if(error<loss) {loss=error;best=factor;}
  }
  return best;
}

export async function rebuildCharacters(payload={}) {
  if(payload?.confirmed!==true || typeof payload.text!=='string' || !payload.text.trim() || payload.text.length>400)
    throw new InputError('Confirm 1 to 400 characters before rebuilding.');
  const text=payload.text.normalize('NFC').replace(/\r\n?/g,'\n').trim();
  const lines=text.split('\n');
  if(lines.length>30 || lines.some(line=>!line.trim())) throw new InputError('Use up to 30 nonempty lines.');
  if(payload.color!==undefined && (typeof payload.color!=='string'||!/^#[0-9a-f]{6}$/i.test(payload.color)))
    throw new InputError('Choose a six-digit ink colour.');
  const weight=payload.weight??1;
  if(!Number.isFinite(weight)||weight<.5||weight>1.5) throw new InputError('Choose a stroke weight from 50% to 150%.');
  const bytes=decodeImage(payload.image,true);
  if(bytes.length<24 || bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') throw new InputError('Invalid PNG.');
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(!w||!h||w*h>4000000||Math.max(w,h)>24000) throw new InputError('Select a smaller text region.',422);
  let png;
  try {png=PNG.sync.read(bytes);} catch {throw new InputError('Invalid PNG.');}
  const source=measure(png);
  const box=inkBox(source,{x:0,y:0,width:w,height:h});
  if(!box) throw new InputError('No text ink found.',422);
  const rows=split(project(source,box,true),lines.map(()=>1));
  let estimated=rows.estimated;
  const glyphs=rows.runs.flatMap(([start,end],i)=>{
    const row=inkBox(source,{...box,y:box.y+start,height:end-start});
    if(!row) throw new InputError('Check the number of lines.',422);
    const fit=fitLine(source,row,lines[i]);
    estimated ||= fit.estimated;
    return fit.glyphs;
  });
  const color=payload.color??source.color;
  try {
    const factor=await fitWeight(source,glyphs);
    return {svg:svg(w,h,compose(glyphs,factor*weight,color)),settings:{text,color,weight},estimated,count:glyphs.length};
  } catch(error) {
    if(error.message.startsWith('No stroke construction')) throw new InputError(error.message,422);
    throw error;
  }
}
