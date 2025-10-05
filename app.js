
/* SmartBoard MVP — Vanilla JS
   Features: Pen/Highlighter, Eraser, Text, Shapes (rect/ellipse/line/arrow),
   Sticky notes, Image upload, Pages, Layers, Undo/Redo, Laser pointer,
   Export PNG, Zoom/Pan, Grid/Snap, Recording, PWA hooks, Local Save.
*/

const qs = (s, el=document)=>el.querySelector(s);
const qsa = (s, el=document)=>Array.from(el.querySelectorAll(s));

// Canvas and overlay
const canvas = qs('#board');
const ctx = canvas.getContext('2d');
const overlay = qs('#overlay');
const stageWrap = qs('#stageWrap');
const gridEl = qs('#grid');
const laser = qs('#laserDot');

// State
let state = {
  tool: 'select',
  pen: { color:'#22d3ee', size:6, smoothing:true },
  hl: { color:'#ff6b6b', size:20 },
  eraserSize: 20,
  font: { family:'Inter, system-ui, sans-serif', size:42, color:'#ffffff' },
  shape: 'rect',
  zoom: 1,
  pan: {x:0,y:0},
  pageIndex: 0,
  pages: [], // each page: {strokes:[], objects:[], bg:null}
  selection: null,
  history: [],
  future: [],
  laserOn: false,
  snap: true,
  grid: true,
  recording: null,
  pendingInstall: null,
};

// Helpers
function dprScale() {
  const dpr = window.devicePixelRatio || 1;
  const rect = stageWrap.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  overlay.setAttribute('width', rect.width * dpr);
  overlay.setAttribute('height', rect.height * dpr);
  canvas.style.width = rect.width + 'px';
  canvas.style.height = rect.height + 'px';
  overlay.style.width = rect.width + 'px';
  overlay.style.height = rect.height + 'px';
  ctx.setTransform(dpr*state.zoom,0,0,dpr*state.zoom,state.pan.x*dpr*state.zoom,state.pan.y*dpr*state.zoom);
  render();
}

function newPage() {
  return { strokes:[], objects:[], bg:null, name:`Page ${state.pages.length+1}` };
}

function currentPage(){ return state.pages[state.pageIndex]; }

function pushHistory() {
  try{
    // snapshot only essential, serializable parts
    const snapshot = JSON.stringify({ pageIndex: state.pageIndex, pages: state.pages });
    state.history.push(snapshot);
    if (state.history.length>80) state.history.shift();
    state.future.length = 0;
  }catch(e){ console.warn('pushHistory failed', e); }
  updateUndoRedo();
}

function restoreFromSnapshot(snap) {
  try{
    const obj = JSON.parse(snap);
    if (obj.pages) state.pages = obj.pages;
    if (typeof obj.pageIndex === 'number') state.pageIndex = obj.pageIndex;
    dprScale();
    refreshLayers();
    refreshThumbs();
    updatePageIndicator();
  }catch(e){ console.error('restoreFromSnapshot failed', e); }
}

function updateUndoRedo(){
  qs('#undoBtn').disabled = qs('#undoBtn2').disabled = state.history.length===0;
  qs('#redoBtn').disabled = qs('#redoBtn2').disabled = state.future.length===0;
}

function setTool(t){
  state.tool=t;
  qsa('.toolbar .tool').forEach(b=>b.classList.toggle('active', b.dataset.tool===t));
  // panels
  qs('#penPanel').classList.toggle('hidden', t!=='pen');
  qs('#hlPanel').classList.toggle('hidden', t!=='highlighter');
  qs('#eraserPanel').classList.toggle('hidden', t!=='eraser');
  qs('#shapePanel').classList.toggle('hidden', t!=='shape');
  qs('#textMini').classList.toggle('hidden', t!=='text');
  overlay.style.pointerEvents = (t==='select' || t==='text') ? 'auto' : 'none';
}

function render() {
  const page = currentPage();
  // Clear
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.restore();

  // Background
  if (page.bg) {
    const img = page.bg;
    ctx.drawImage(img, 0,0, img.width, img.height);
  }

  // Objects (shapes, images, texts) in order
  page.objects.forEach(o=>{ if (!o.hidden) drawObject(o); });

  // Strokes
  page.strokes.forEach(s=>{ if (!s.hidden) drawStroke(s); });
}

function drawStroke(s){
  if (!s.points.length) return;
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.globalCompositeOperation = s.erase ? 'destination-out':'source-over';
  let color = s.tool==='highlighter' ? hexWithAlpha(s.color, 0.35) : s.color;
  ctx.strokeStyle = color;
  ctx.lineWidth = s.size;
  ctx.beginPath();
  ctx.moveTo(s.points[0].x, s.points[0].y);
  for (let i=1;i<s.points.length;i++){
    const p = s.points[i];
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
}

function drawObject(o){
  switch(o.type){
    case 'rect':
      ctx.fillStyle = 'transparent';
      ctx.strokeStyle = o.color || '#fff';
      ctx.lineWidth = o.stroke || 2;
      ctx.strokeRect(o.x, o.y, o.w, o.h);
      break;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(o.x+o.w/2,o.y+o.h/2,Math.abs(o.w/2),Math.abs(o.h/2),0,0,Math.PI*2);
      ctx.strokeStyle = o.color || '#fff'; ctx.lineWidth = o.stroke||2; ctx.stroke();
      break;
    case 'line':
      ctx.beginPath();
      ctx.moveTo(o.x, o.y); ctx.lineTo(o.x2, o.y2);
      ctx.strokeStyle = o.color || '#fff'; ctx.lineWidth = o.stroke||2; ctx.stroke();
      break;
    case 'arrow':
      drawArrow(o.x,o.y,o.x2,o.y2,o.color||'#fff',o.stroke||2);
      break;
    case 'image':
      if (o.img) ctx.drawImage(o.img,o.x,o.y,o.w,o.h);
      break;
    case 'text':
      ctx.font = `${o.size||42}px ${o.family||'Inter, system-ui, sans-serif'}`;
      ctx.fillStyle = o.color || '#fff';
      ctx.textBaseline='top';
      wrapText(o.text||'', o.x, o.y, o.w||1000, o.size*1.2 || 48);
      break;
    case 'sticky':
      // draw a rounded sticky note
      const r=12;
      ctx.fillStyle=o.bg||'#fffaaf';
      roundRect(ctx,o.x,o.y,o.w,o.h,r,true,false);
      ctx.fillStyle='#222';
      ctx.font=`16px system-ui`; ctx.textBaseline='top';
      wrapText(o.text||'', o.x+10, o.y+10, o.w-20, 20);
      break;
  }
}

function drawArrow(x1,y1,x2,y2,color,width){
  const headlen = 12+width;
  const dx = x2-x1, dy = y2-y1;
  const angle = Math.atan2(dy,dx);
  ctx.strokeStyle=color; ctx.lineWidth=width;
  ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2,y2);
  ctx.lineTo(x2-headlen*Math.cos(angle-Math.PI/6), y2-headlen*Math.sin(angle-Math.PI/6));
  ctx.lineTo(x2-headlen*Math.cos(angle+Math.PI/6), y2-headlen*Math.sin(angle+Math.PI/6));
  ctx.closePath(); ctx.fillStyle=color; ctx.fill();
}

function roundRect(ctx, x, y, w, h, r, fill, stroke) {
  if (w < 2 * r) r = w / 2;
  if (h < 2 * r) r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.arcTo(x+w, y, x+w, y+h, r);
  ctx.arcTo(x+w, y+h, x, y+h, r);
  ctx.arcTo(x, y+h, x, y, r);
  ctx.arcTo(x, y, x+w, y, r);
  ctx.closePath();
  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
}

function wrapText(text,x,y,maxWidth,lineHeight){
  // Support explicit newlines and long-word wrapping
  const paragraphs = String(text).split('\n');
  for (let p=0; p<paragraphs.length; p++){
    let words = paragraphs[p].split(' ');
    let line = '';
    for (let n=0; n<words.length; n++){
      let word = words[n];
      // If word itself is too long, break it into characters to fit
      if (ctx.measureText(word).width > maxWidth){
        // flush current line
        if (line) { ctx.fillText(line, x, y); y += lineHeight; line = ''; }
        let sub = '';
        for (let ch of word){
          const test = sub + ch;
          if (ctx.measureText(test).width > maxWidth){
            ctx.fillText(sub, x, y); y += lineHeight; sub = ch;
          }else sub = test;
        }
        if (sub) { ctx.fillText(sub, x, y); y += lineHeight; }
        // add a space after broken word
        line = '';
      } else {
        const test = line ? (line + ' ' + word) : word;
        if (ctx.measureText(test).width > maxWidth && line){
          ctx.fillText(line, x, y); y += lineHeight; line = word;
        } else {
          line = test;
        }
      }
    }
    if (line) { ctx.fillText(line, x, y); y += lineHeight; }
  }
}

function hexWithAlpha(hex, alpha){
  // convert #rrggbb to rgba
  const r = parseInt(hex.substr(1,2),16);
  const g = parseInt(hex.substr(3,2),16);
  const b = parseInt(hex.substr(5,2),16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function rgbToHex(rgb){
  const m = String(rgb).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!m) return rgb;
  const r = parseInt(m[1]).toString(16).padStart(2,'0');
  const g = parseInt(m[2]).toString(16).padStart(2,'0');
  const b = parseInt(m[3]).toString(16).padStart(2,'0');
  return `#${r}${g}${b}`;
}
// ===== Input handling =====
let drawing = null;
let isPanning = false;
let lastPos = null;

function toCanvasPoint(clientX, clientY){
  const rect = canvas.getBoundingClientRect();
  const x = (clientX-rect.left)/state.zoom - state.pan.x;
  const y = (clientY-rect.top)/state.zoom - state.pan.y;
  return {x,y};
}

// Remove any transient editors (textboxes / stickies) from the stage
function clearFloatingEditors(){
  qsa('.textbox, .sticky').forEach(el=>el.remove());
}

function snapIfNeeded(p){
  if (!state.snap) return p;
  return { x: Math.round(p.x/20)*20, y: Math.round(p.y/20)*20 };
}

stageWrap.addEventListener('pointerdown', (e)=>{
  stageWrap.setPointerCapture(e.pointerId);
  const p = snapIfNeeded(toCanvasPoint(e.clientX, e.clientY));
  if (state.tool==='pen' || state.tool==='highlighter' || state.tool==='eraser'){
    drawing = {
      id: crypto.randomUUID(),
      tool: state.tool==='eraser'?'pen':state.tool,
      color: state.tool==='eraser'?'#000000':(state.tool==='pen'?state.pen.color:state.hl.color),
      size: state.tool==='eraser'?state.eraserSize:(state.tool==='highlighter'?state.hl.size:state.pen.size),
      points:[p],
      erase: state.tool==='eraser'
    };
    currentPage().strokes.push(drawing);
    pushHistory();
  } else if (state.tool==='shape'){
    drawing = { id: crypto.randomUUID(), type: state.shape, x:p.x, y:p.y, w:0, h:0, x2:p.x, y2:p.y, color:'#fff', stroke:2 };
    currentPage().objects.push(drawing);
    pushHistory();
  } else if (state.tool==='hand'){
    isPanning = true; lastPos = {x:e.clientX,y:e.clientY};
  } else if (state.tool==='text'){
    createTextBox(p.x, p.y);
  } else if (state.tool==='sticky'){
    createSticky(p.x, p.y);
  } else if (state.tool==='image'){
    qs('#imageInput').click();
  } else if (state.tool==='laser'){
    state.laserOn = true; laser.classList.remove('hidden'); moveLaser(e);
  }
  render();
});

stageWrap.addEventListener('pointermove', (e)=>{
  if (state.laserOn) moveLaser(e);
  if (drawing){
    const p = snapIfNeeded(toCanvasPoint(e.clientX, e.clientY));
    if (drawing.points){ drawing.points.push(p); }
    if (drawing.type){
      if (drawing.type==='line' || drawing.type==='arrow') { drawing.x2=p.x; drawing.y2=p.y; }
      else { drawing.w = p.x - drawing.x; drawing.h = p.y - drawing.y; }
    }
    render();
  } else if (isPanning){
    const dx = e.clientX - lastPos.x;
    const dy = e.clientY - lastPos.y;
    state.pan.x += dx / state.zoom;
    state.pan.y += dy / state.zoom;
    lastPos = {x:e.clientX,y:e.clientY};
    dprScale();
  }
});

function moveLaser(e){
  const rect = stageWrap.getBoundingClientRect();
  laser.style.left = e.clientX - rect.left + 'px';
  laser.style.top  = e.clientY - rect.top + 'px';
}

stageWrap.addEventListener('pointerup', ()=>{
  drawing = null; isPanning=false;
  state.laserOn = false; laser.classList.add('hidden');
});

stageWrap.addEventListener('wheel', (e)=>{
  if (e.ctrlKey){
    e.preventDefault();
    const factor = e.deltaY<0?1.05:0.95;
    state.zoom = Math.min(3, Math.max(0.25, state.zoom*factor));
    qs('#zoomSlider').value = Math.round(state.zoom*100);
    qs('#zoomLabel').textContent = Math.round(state.zoom*100)+'%';
    dprScale();
  }
}, {passive:false});

// ===== Objects: Text, Sticky, Image =====
function createTextBox(x,y){
  const box = document.createElement('div');
  box.contentEditable = true;
  box.className='textbox';
  box.style.left = (x)+'px';
  box.style.top = (y)+'px';
  box.style.fontFamily = state.font.family;
  box.style.fontSize = (state.font.size || 42) + 'px';
  box.style.color = state.font.color || '#ffffff';
  const handle = document.createElement('div');
  handle.className='drag-handle';
  box.appendChild(handle);
  stageWrap.appendChild(box);
  const commit = ()=>{
    const text = box.innerText.replace(/\u00A0/g,' ').trim();
    if (text){
      const rect = box.getBoundingClientRect();
      const stageRect = stageWrap.getBoundingClientRect();
      const rel = { left: Math.max(0, rect.left - stageRect.left), top: Math.max(0, rect.top - stageRect.top), width: rect.width, height: rect.height };
      const fontSize = parseInt(window.getComputedStyle(box).fontSize,10) || state.font.size || 42;
      const fontFamily = window.getComputedStyle(box).fontFamily || state.font.family;
      const color = window.getComputedStyle(box).color || state.font.color || '#ffffff';
      const obj = { id: crypto.randomUUID(), type:'text', x:rel.left, y:rel.top, w:rel.width, h:rel.height, text:text, family:fontFamily, size:fontSize, color:rgbToHex(color), align:'left' };
      currentPage().objects.push(obj);
      pushHistory(); render(); refreshLayers();
    }
    box.remove();
  };
  box.addEventListener('blur', commit);
  box.addEventListener('keydown', (e)=>{ if (e.key==='Enter'){ e.preventDefault(); box.blur(); } if (e.key==='Escape'){ box.remove(); } });
  dragElement(box, handle, (rect)=>{ commit(); });
  box.focus();
}
function createSticky(x,y){
  const s = document.createElement('div');
  s.className='sticky';
  s.style.left=x+'px'; s.style.top=y+'px';
  s.contentEditable=true;
  stageWrap.appendChild(s);
  const h = document.createElement('div'); h.className='drag-handle'; s.appendChild(h);
  const commitSticky = ()=>{
    const text = s.innerText.replace(/\u00A0/g,' ').trim();
    const rect = s.getBoundingClientRect();
    const stageRect = stageWrap.getBoundingClientRect();
    const rel = { left: Math.max(0, rect.left - stageRect.left), top: Math.max(0, rect.top - stageRect.top), width: rect.width, height: rect.height };
    const fontSize = parseInt(window.getComputedStyle(s).fontSize,10) || 16;
    const color = window.getComputedStyle(s).color || '#222';
    const obj = { id: crypto.randomUUID(), type:'sticky', x:rel.left, y:rel.top, w:rel.width, h:rel.height, text:text, bg:'#fffaaf', textColor: rgbToHex(color), textSize: fontSize };
    currentPage().objects.push(obj);
    pushHistory(); render(); refreshLayers(); s.remove();
  };
  s.addEventListener('blur', commitSticky);
  s.addEventListener('keydown', (e)=>{ if (e.key==='Enter' && e.ctrlKey){ e.preventDefault(); s.blur(); } if (e.key==='Escape'){ s.remove(); } });
  dragElement(s, h, (rect)=>{ commitSticky(); });
  s.focus();
}
qs('#imageInput').addEventListener('change', (e)=>{
  const file = e.target.files[0]; if(!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image(); img.onload = ()=>{
    const o = { id:crypto.randomUUID(), type:'image', x:40, y:40, w:img.width/2, h:img.height/2, img };
    currentPage().objects.push(o);
    pushHistory(); render(); refreshLayers();
  };
  img.src=url;
});

function dragElement(el, handle, onDrop){
  let start=null;
  const onMove = (e)=>{
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    const stageRect = stageWrap.getBoundingClientRect();
    let left = start.rect.left + dx - stageRect.left;
    let top = start.rect.top + dy - stageRect.top;
    // clamp
    left = Math.max(0, Math.min(left, stageRect.width - start.rect.width));
    top = Math.max(0, Math.min(top, stageRect.height - start.rect.height));
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.width = start.rect.width + 'px';
    el.style.height = start.rect.height + 'px';
  };
  const onUp = (e)=>{
    if (!start) return;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    const rect = el.getBoundingClientRect();
    const stage = stageWrap.getBoundingClientRect();
    const rel = { left: Math.max(0, rect.left-stage.left), top: Math.max(0, rect.top-stage.top), width: rect.width, height: rect.height };
    onDrop(rel);
    start = null;
  };
  handle.addEventListener('pointerdown', (e)=>{
    e.stopPropagation();
    start = {x:e.clientX, y:e.clientY, rect: el.getBoundingClientRect()};
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  });
}

// ===== UI Wiring =====
qsa('.toolbar .tool').forEach(b=>b.addEventListener('click', ()=>setTool(b.dataset.tool)));
qs('#undoBtn').onclick = qs('#undoBtn2').onclick = ()=>{
  if (!state.history.length) return;
  const snap = state.history.pop();
  // push current snapshot onto future
  try{ state.future.push(JSON.stringify({ pageIndex: state.pageIndex, pages: state.pages })); }catch(e){}
  restoreFromSnapshot(snap);
};
qs('#redoBtn').onclick = qs('#redoBtn2').onclick = ()=>{
  if (!state.future.length) return;
  const snap = state.future.pop();
  try{ state.history.push(JSON.stringify({ pageIndex: state.pageIndex, pages: state.pages })); }catch(e){}
  restoreFromSnapshot(snap);
};
qs('#clearBtn').onclick = qs('#clearBtn2').onclick = ()=>{
  // Clear everything: reset to a single blank page
  pushHistory();
  state.pages = [ newPage() ];
  state.pageIndex = 0;
  render();
  refreshLayers();
  refreshThumbs();
  updatePageIndicator();
};
qs('#exportPNGBtn').onclick = qs('#exportQuick').onclick = exportPNG;

qs('#penColor').oninput = e=>state.pen.color=e.target.value;
qs('#penSize').oninput = e=>state.pen.size=+e.target.value;
qs('#penSmoothing').oninput = e=>state.pen.smoothing=e.target.checked;
qs('#hlColor').oninput = e=>state.hl.color=e.target.value;
qs('#hlSize').oninput = e=>state.hl.size=+e.target.value;
qs('#eraserSize').oninput = e=>state.eraserSize=+e.target.value;
qsa('.shape-opt').forEach(b=>b.onclick=()=>state.shape=b.dataset.shape);

qs('#fontFamily').oninput = e=>{ state.font.family = e.target.value; };
qs('#fontSize').oninput = e=>{ state.font.size = +e.target.value; };
qs('#fontColor').oninput = e=>{ state.font.color = e.target.value; };

// Tabs
qsa('.tab').forEach(t=>t.addEventListener('click',()=>{
  qsa('.tab').forEach(x=>x.classList.remove('active'));
  t.classList.add('active');
  qsa('.panel').forEach(p=>p.classList.add('hidden'));
  qs('#panel-'+t.dataset.tab).classList.remove('hidden');
}));

// Grid / Snap / Zoom
qs('#toggleGrid').oninput = e=>{ state.grid=e.target.checked; gridEl.style.display = state.grid?'block':'none'; };
qs('#snapGrid').oninput = e=>{ state.snap=e.target.checked; };
qs('#gridBtn').onclick = ()=>{ const c = (gridEl.style.display!=='none'); gridEl.style.display = c?'none':'block'; qs('#toggleGrid').checked = !c; };
qs('#snapBtn').onclick = ()=>{ state.snap=!state.snap; qs('#snapGrid').checked=state.snap; };
qs('#zoomSlider').oninput = e=>{ state.zoom = +e.target.value/100; qs('#zoomLabel').textContent = e.target.value+'%'; dprScale(); };
qs('#fitBtn').onclick = ()=>{ state.zoom=1; state.pan={x:0,y:0}; qs('#zoomSlider').value=100; qs('#zoomLabel').textContent='100%'; dprScale(); };

// Pages
qs('#addPage').onclick = ()=>{ clearFloatingEditors(); state.pages.push(newPage()); state.pageIndex=state.pages.length-1; pushHistory(); refreshThumbs(); updatePageIndicator(); render(); };
qs('#prevPage').onclick = ()=>{ if (state.pageIndex>0){ clearFloatingEditors(); state.pageIndex--; render(); updatePageIndicator(); } };
qs('#nextPage').onclick = ()=>{ if (state.pageIndex<state.pages.length-1){ clearFloatingEditors(); state.pageIndex++; render(); updatePageIndicator(); } };

function updatePageIndicator(){ qs('#pageIndicator').textContent = `${state.pageIndex+1} / ${state.pages.length}`; }

function refreshThumbs(){
  const ul = qs('#thumbs'); ul.innerHTML='';
  state.pages.forEach((p,i)=>{
    const li = document.createElement('li'); li.className='thumb';
    li.innerHTML = `<div class="num">${i+1}</div><div>${p.name}</div>`;
    li.onclick = ()=>{ clearFloatingEditors(); state.pageIndex=i; render(); updatePageIndicator(); };
    ul.appendChild(li);
  });
}

function refreshLayers(){
  const ul = qs('#layerList'); ul.innerHTML='';
  const page = currentPage();
  const combined = [...page.objects.map(o=>({kind:'obj', ref:o})), ...page.strokes.map(s=>({kind:'stroke', ref:s}))];
  combined.forEach((item, idx)=>{
    const li = document.createElement('li');
    const name = item.kind==='obj' ? (item.ref.type) : (item.ref.tool + ' stroke');
    li.innerHTML = `<span>${name}</span><span class="actions"><button class="icon eye">👁</button><button class="icon">🗑</button></span>`;
    li.querySelector('.eye').onclick = ()=>{ /* simple toggler */ item.ref.hidden = !item.ref.hidden; if(item.ref.hidden){ item.ref.__wasColor=item.ref.color; item.ref.color='rgba(0,0,0,0)'; } else { item.ref.color=item.ref.__wasColor||item.ref.color||'#fff'; } render(); };
    li.querySelectorAll('button')[1].onclick = ()=>{ pushHistory(); if(item.kind==='obj'){ page.objects.splice(page.objects.indexOf(item.ref),1);} else { page.strokes.splice(page.strokes.indexOf(item.ref),1);} render(); refreshLayers(); };
    ul.appendChild(li);
  });
}

// Export PNG
function exportPNG(){
  const link = document.createElement('a');
  link.download = `smartboard-page-${state.pageIndex+1}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

// Save/Load
qs('#saveBtn').onclick = ()=>{
  try{
    const payload = JSON.stringify({ pageIndex: state.pageIndex, pages: state.pages });
    localStorage.setItem('smartboard_mvp_state', payload);
    alert('Saved locally.');
  }catch(e){ alert('Save failed: '+e.message); }
};
qs('#loadBtn').onclick = ()=>{
  const s = localStorage.getItem('smartboard_mvp_state');
  if (!s) return alert('Nothing saved.');
  try{ restoreFromSnapshot(s); render(); refreshLayers(); refreshThumbs(); }catch(e){ alert('Load failed: '+e.message); }
};

// Fullscreen / PWA
qs('#fsBtn').onclick = ()=>{ if (document.fullscreenElement) document.exitFullscreen(); else stageWrap.requestFullscreen(); };
window.addEventListener('beforeinstallprompt', (e)=>{ e.preventDefault(); state.pendingInstall = e; qs('#installBtn').disabled=false; });
qs('#installBtn').onclick = ()=>{ if (state.pendingInstall){ state.pendingInstall.prompt(); } };

// Recording (canvas + mic)
qs('#recordBtn').onclick = async ()=>{
  if (state.recording && state.recording.recorder.state==='recording'){
    state.recording.recorder.stop(); return;
  }
  try{
    const canvasStream = canvas.captureStream(30);
    const mic = await navigator.mediaDevices.getUserMedia({audio:true});
    const ctxAudio = new (window.AudioContext||window.webkitAudioContext)();
    const dest = ctxAudio.createMediaStreamDestination();
    const src = ctxAudio.createMediaStreamSource(mic);
    src.connect(dest);
    const mix = new MediaStream([...canvasStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(mix, { mimeType: 'video/webm' });
    const chunks=[];
    recorder.ondataavailable = e=>chunks.push(e.data);
    recorder.onstop = ()=>{
      const blob = new Blob(chunks, {type:'video/webm'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href=url; a.download='session.webm'; a.click();
      state.recording=null;
    };
    recorder.start();
    state.recording = { recorder };
    qs('#recordBtn').classList.add('active');
    recorder.onstop = ()=>{ qs('#recordBtn').classList.remove('active'); const blob = new Blob(chunks,{type:'video/webm'}); const url = URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='session.webm'; a.click(); };
  }catch(err){ alert('Recording failed: '+err.message); }
};

// Keyboard shortcuts
document.addEventListener('keydown', (e)=>{
  if (e.target.matches('input, textarea, [contenteditable=true]')) return;
  const k=e.key.toLowerCase();
  if (k==='v') setTool('select');
  if (k==='p') setTool('pen');
  if (k==='h') setTool('highlighter');
  if (k==='e') setTool('eraser');
  if (k==='t') setTool('text');
  if (k==='s') setTool('shape');
  if (k==='i') setTool('image');
  if (k==='n') setTool('sticky');
  if (k==='l') setTool('laser');
  if (k===' '){ setTool('hand'); e.preventDefault(); }
  if ((e.ctrlKey||e.metaKey) && !e.shiftKey && k==='z'){ qs('#undoBtn').click(); }
  if ((e.ctrlKey||e.metaKey) && e.shiftKey && k==='z'){ qs('#redoBtn').click(); }
  if ((e.ctrlKey||e.metaKey) && k==='s'){ e.preventDefault(); qs('#saveBtn').click(); }
});

// Init
function init(){
  if(!state.pages || !state.pages.length) state.pages = [newPage()];
  refreshThumbs();
  refreshLayers();
  updatePageIndicator();
  dprScale();
  if ('serviceWorker' in navigator){ navigator.serviceWorker.register('./sw.js'); }
  gridEl.style.display = state.grid?'block':'none';
}
window.addEventListener('resize', dprScale);
init();
