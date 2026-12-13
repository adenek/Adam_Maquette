// Single-stroke constructions on a 100 × 100 centreline grid. The fitter
// supplies the dimensions, pen width and position of each individual mark.
const oval = 'M50 0 C-17 0 -17 100 50 100 C117 100 117 0 50 0Z';
const ess = 'M96 16 C82 -8 3 -6 3 24 C3 56 100 40 100 74 C100 106 18 108 0 83';
const arch = 'M0 42 C8 -10 100 -20 100 32 L100 100';
const strokes = {
  A:'M0 100 L50 0 L100 100 M18 65 L82 65',
  B:'M0 50 L64 50 C106 50 106 0 64 0 L0 0 L0 100 L66 100 C112 100 112 50 64 50',
  C:'M100 21 C83 -13 0 -9 0 50 C0 109 83 113 100 79',
  D:'M0 0 L41 0 C120 0 120 100 41 100 L0 100Z',
  E:'M100 0 L0 0 L0 100 L100 100 M0 49 L91 49',
  F:'M100 0 L0 0 L0 100 M0 49 L90 49',
  G:'M100 21 C83 -13 0 -9 0 50 C0 105 63 110 100 84 L100 55 L60 55',
  H:'M0 0 L0 100 M0 49 L100 49 M100 0 L100 100',
  I:'M50 0 L50 100', J:'M100 0 L100 73 C100 109 0 110 0 76',
  K:'M0 0 L0 100 M100 0 L0 59 M39 36 L100 100',
  L:'M0 0 L0 100 L100 100',
  M:'M0 100 L0 0 L50 100 L100 0 L100 100', N:'M0 100 L0 0 L100 100 L100 0',
  O:oval, P:'M0 100 L0 0 L61 0 C113 0 113 54 61 54 L0 54',
  Q:oval+' M64 72 L100 100', R:'M0 100 L0 0 L61 0 C113 0 113 52 61 52 L0 52 M52 52 L100 100',
  S:ess, T:'M0 0 L100 0 M50 0 L50 100',
  U:'M0 0 L0 66 C0 111 100 111 100 66 L100 0',
  V:'M0 0 L50 100 L100 0', W:'M0 0 L24 100 L50 0 L76 100 L100 0',
  X:'M0 0 L100 100 M100 0 L0 100', Y:'M0 0 L50 52 L100 0 M50 52 L50 100',
  Z:'M0 0 L100 0 L0 100 L100 100',
  a:'M6 22 C17 -9 96 -9 96 24 L96 78 Q96 95 100 100 M96 38 C72 49 0 39 0 75 C0 110 71 106 96 75',
  d:'M100 0 L100 100 M0 64 C0 17 100 17 100 64 C100 112 0 112 0 64Z',
  e:'M0 47 L100 47 C100 -17 0 -16 0 50 C0 108 80 114 97 76',
  f:'M100 0 Q28 -4 28 20 L28 100 M0 28 L85 28',
  g:'M100 0 L100 72 C100 106 25 107 7 87 M100 35 C100 -12 0 -12 0 35 C0 82 100 82 100 35Z',
  h:'M0 0 L0 100 M0 55 C12 20 100 14 100 50 L100 100',
  i:'M50 0 L50 2 M50 28 L50 100', j:'M85 0 L85 1 M85 22 L85 84 Q85 103 0 99',
  k:'M0 0 L0 100 M96 28 L0 72 M40 54 L100 100',
  l:'M50 0 L50 100',
  m:'M0 0 L0 100 M0 37 C4 -11 50 -11 50 22 L50 100 M50 37 C55 -11 100 -11 100 22 L100 100',
  n:'M0 0 L0 100 '+arch, o:oval,
  p:'M0 0 L0 100 M0 35 C0 -12 100 -12 100 35 C100 82 0 82 0 35Z',
  q:'M100 0 L100 100 M0 35 C0 -12 100 -12 100 35 C100 82 0 82 0 35Z',
  r:'M0 0 L0 100 M0 43 Q22 -9 100 3', s:ess,
  t:'M0 27 L93 27 M34 0 L34 84 Q34 103 100 99',
  u:'M0 0 L0 67 C0 114 90 108 100 60 M100 0 L100 100',
  y:'M0 0 L51 74 M100 0 L44 85 Q35 103 5 99',
  '0':oval, '1':'M0 24 L70 11 L100 0 L100 100',
  '2':'M1 22 C8 -8 98 -9 98 21 C98 50 17 64 0 100 L100 100',
  '3':'M3 19 C17 -11 96 -5 96 22 Q96 47 42 47 C119 43 118 100 52 100 Q10 100 0 78',
  '5':'M95 0 L14 0 L4 47 C28 30 100 29 100 66 C100 108 18 111 0 80',
  '6':'M95 15 C76 -12 0 -9 0 54 C0 92 20 100 50 100 C116 100 116 40 53 40 Q23 40 2 58',
  '7':'M0 0 L100 0 Q38 54 26 100',
  '8':'M50 46 C-12 46 -12 0 50 0 C112 0 112 46 50 46 C-17 46 -17 100 50 100 C117 100 117 46 50 46Z',
  '9':'M4 86 C25 111 100 107 100 45 C100 -15 0 -12 0 30 C0 68 76 67 99 40',
  '.':'M50 50 L50 50.1', ',':'M65 0 L65 52 L15 100', '-':'M0 50 L100 50',
  '+':'M0 50 L100 50 M50 0 L50 100', '/':'M0 100 L100 0',
  '=':'M0 0 L100 0 M0 100 L100 100', '°':oval, '–':'M0 50 L100 50',
  "'":'M50 0 L50 100', '"':'M0 0 L0 100 M100 0 L100 100',
  '%':'M0 100 L100 0 M0 20 C0 -7 33 -7 33 20 C33 47 0 47 0 20Z M67 80 C67 53 100 53 100 80 C100 107 67 107 67 80Z',
  ':':'M50 0 L50 1 M50 99 L50 100', '!':'M50 0 L50 68 M50 99 L50 100',
  '?':'M0 22 C0 -9 100 -8 100 21 C100 43 50 42 50 68 M50 99 L50 100',
  '(':'M100 0 Q-90 50 100 100', ')':'M0 0 Q190 50 0 100',
  'ß':'M0 100 L0 25 C0 -10 87 -6 87 18 Q87 34 52 41 C106 54 124 105 43 99',
};
for (const ch of 'cvwxz') strokes[ch] = strokes[ch.toUpperCase()];

const fmt = n => Number(n.toFixed(3));
export function drawGlyph(char, box, thickness, color) {
  const {x,y,width:w,height:h} = box;
  const narrow = /[ilI1.:!,\-–'"]/.test(char);
  const t = Math.min(thickness, narrow ? w : w*.34, narrow ? h : h*.27);
  const u = Math.min(t,w * 0.26,h * 0.22);
  let d;
  // Flat terminals and closed counters matter especially in small identification codes.
  if (char === 'A') {
    const mid=w/2, half=u*0.55, top=box.bar ?? h*0.575, bottom=top+u*0.9;
    const inset = (h-bottom)*(mid-half)/h + u;
    const tip = u * 0.9, reach = (top-tip)*(mid-u)/(h-tip);
    d=`M0 ${h} L${mid-half} 0 H${mid+half} L${w} ${h} H${w-u} L${w-inset} ${bottom} H${inset} L${u} ${h}Z M${mid} ${tip} L${mid-reach} ${top} H${mid+reach}Z`;
  } else if (char === '4') {
    const stem=w*0.62, right=stem+u, bar=box.bar ?? h*0.64;
    d=`M0 ${bar} L${stem+0.12*u} 0 H${right} V${bar} H${w} V${bar+u*0.9} H${right} V${h} H${stem} V${bar+u*0.9} H0Z M${stem} ${h*0.19} L${u*0.9} ${bar} H${stem}Z`;
  } else if (char === 'b') {
    const m=w*0.49, top=box.bowl ?? h*0.245, cy=(top+h)/2, r=w-u, a=top+u*0.85, b=h-u*0.85;
    d=`M0 0 H${u} V${top+h*0.115} Q${u*1.5} ${top} ${m} ${top}
      C${w*0.81} ${top} ${w} ${top+h*0.145} ${w} ${cy} S${w*0.81} ${h} ${m} ${h}
      Q${u*1.5} ${h} ${u} ${h*0.88} V${h} H0Z
      M${u} ${cy} C${u} ${a-(cy-a)*0.33} ${r} ${a-(cy-a)*0.33} ${r} ${cy}
      C${r} ${b+(b-cy)*0.33} ${u} ${b+(b-cy)*0.33} ${u} ${cy}Z`;
  }
  if (d) return `<path transform="translate(${fmt(x)} ${fmt(y)})" fill="${color}" fill-rule="evenodd" d="${d.replace(/\d+\.\d+/g,n=>fmt(+n))}"/>`;
  const [base,accent] = char.normalize('NFD');
  const grid=Object.hasOwn(strokes,base) ? strokes[base] : null;
  if (!grid || (accent && !['\u0308','\u0301','\u0300','\u0302','\u030c'].includes(accent))) {
    throw new Error(`No stroke construction for “${char}”. Use Font text for this selection.`);
  }
  let horizontal = true;
  const shift = accent ? 26 : 0;
  let path = grid.replace(/-?\d+(?:\.\d+)?/g,n=>{
    const value = horizontal ? x+t/2+(w-t)*Number(n)/100
      : y+t/2+(h-t)*(shift+Number(n)*(1-shift/100))/100;
    horizontal=!horizontal;
    return fmt(value);
  });
  if (accent) {
    const mark = (p,q) => `${fmt(x+t/2+(w-t)*p)} ${fmt(y+t/2+(h-t)*q)}`;
    if (accent==='\u0308') path+=` M${mark(.24,0)} L${mark(.24,.01)} M${mark(.76,0)} L${mark(.76,.01)}`;
    else if (accent==='\u0301' || accent==='\u0300') path+=` M${mark(.5,.08)} L${mark(accent==='\u0301' ? .75 : .25,0)}`;
    else {
      const up=accent==='\u0302';
      path+=` M${mark(.2,up ? .1 : 0)} L${mark(.5,up ? 0 : .1)} L${mark(.8,up ? .1 : 0)}`;
    }
  }
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="${fmt(t)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
