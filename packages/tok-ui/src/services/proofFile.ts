import type { LineBox, PageLayoutBox, VisualLineRun } from '../engine/typesetBridge.js';
import { formatEngineFont } from '../engine/typesetBridge.js';
import { safeCssColor } from '../engine/lineRuns.js';
import { PROOF_NOTES_FORMAT } from '../utils/proofNotes.js';

export interface ProofFileInput {
  documentId: string;
  title: string;
  pages: PageLayoutBox[];
  fontCss: string;
  lang: 'he' | 'en';
  dir: 'rtl' | 'ltr';
  /** Interface strings of the generated page. */
  labels: Record<ProofLabel, string>;
}

export const PROOF_LABELS = [
  'proofPageHint', 'proofPageName', 'proofPageSave', 'proofPageNotes', 'proofPageEmpty', 'proofPageWrite', 'proofPageAdd',
  'proofPageCancel', 'proofPageDelete', 'proofPagePage', 'proofPageNameMissing', 'proofPageUnsaved', 'proofPageSaved'
] as const;
export type ProofLabel = (typeof PROOF_LABELS)[number];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pt = (v: number) => `${Math.round(v * 100) / 100}pt`;

function runHtml(run: VisualLineRun): string {
  const css = [`font-family:${formatEngineFont(run.font_family).fontFamily}`];
  if (run.font_size_pt) css.push(`font-size:${pt(run.font_size_pt)}`);
  if (run.font_weight && run.font_weight >= 600) css.push('font-weight:700');
  if (run.italic) css.push('font-style:italic');
  if (run.underline) css.push('text-decoration:underline');
  const color = safeCssColor(run.color_css);
  if (color) css.push(`color:${color}`);
  return `<span style="${esc(css.join(';'))}">${esc(run.text || '')}</span>`;
}

function lineHtml(line: LineBox, x: number, y: number, frameWidth: number): string {
  const top = y + line.baseline_y - line.height;
  if (line.table_row) {
    return line.table_row.cells
      .flatMap((cell) => cell.lines.map((l) => lineHtml({ ...l, paragraph_id: l.paragraph_id ?? line.paragraph_id }, x + cell.rect.x, top + cell.rect.y, cell.rect.width)))
      .join('');
  }
  if (!line.text?.trim()) return '';
  // Glyph positions are relative to the frame and already include alignment and indents.
  let left = line.x_offset || 0;
  let right = frameWidth;
  if (line.glyphs?.length) {
    left = Math.min(...line.glyphs.map((g) => g.x));
    right = Math.max(...line.glyphs.map((g) => g.x + g.width));
  }
  const fit = Boolean(line.glyphs?.length) && line.text.trim().includes(' ');
  const align = !fit && line.alignment === 'Center' ? 'center' : line.is_rtl ? 'right' : 'left';
  const size = line.glyphs?.[0]?.height || line.height * 0.76;
  const css = [
    `left:${pt(x + left)}`, `top:${pt(top)}`, `width:${pt(right - left)}`, `height:${pt(line.height)}`, `line-height:${pt(line.height)}`,
    `text-align:${align}`, `font-size:${pt(size)}`, `font-family:${formatEngineFont(line.fonts?.[0]).fontFamily}`
  ];
  const inner = line.visual_runs?.length ? line.visual_runs.map(runHtml).join('') : esc(line.text);
  const para = line.paragraph_id ? ` data-p="${esc(String(line.paragraph_id))}"` : '';
  return `<div class="l${fit ? ' j' : ''}" dir="${line.is_rtl ? 'rtl' : 'ltr'}"${para} style="${esc(css.join(';'))}">${inner}</div>`;
}

function pageHtml(page: PageLayoutBox, position: number, label: string): string {
  const { width, height } = page.dimensions;
  const lines = (page.frames ?? [])
    .flatMap((f) => (f.lines ?? []).map((l) => lineHtml(l, f.rect.x, f.rect.y, f.rect.width)))
    .join('');
  const images = (page.images ?? [])
    .map(({ rect: r }) => `<div class="i" style="left:${pt(r.x)};top:${pt(r.y)};width:${pt(r.width)};height:${pt(r.height)}"></div>`)
    .join('');
  return `<section class="page" data-n="${position + 1}" style="width:${pt(width)};height:${pt(height)}"><span class="n">${esc(label)} ${position + 1}</span>${images}${lines}</section>`;
}

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#e9e4d8;color:#2a2620;font:15px/1.5 system-ui,Arial,sans-serif}
header{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:10px 18px;background:#fffdf8;border-bottom:1px solid #d5cbb5}
h1{font-size:17px;margin:0}header p{margin:0;flex:1;min-width:200px;font-size:13px;color:#6b604d}
button{font:inherit;padding:7px 14px;border:1px solid #c9bda2;border-radius:8px;background:#fff;color:inherit;cursor:pointer}
button.main{background:#8a5a2b;border-color:#8a5a2b;color:#fff}:focus-visible{outline:2px solid #8a5a2b;outline-offset:2px}
input,textarea{font:inherit;padding:7px 10px;border:1px solid #c9bda2;border-radius:8px;background:#fff;color:inherit}
main{display:flex;gap:18px;align-items:flex-start;padding:18px}
#pages{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:26px;overflow-x:auto}
.page{position:relative;flex:none;background:#fff;box-shadow:0 2px 12px #0002}
.n{position:absolute;top:-19px;inset-inline-start:0;font-size:12px;color:#6b604d}
.l{position:absolute;white-space:nowrap;cursor:pointer}.l.j{text-align:justify!important;text-align-last:justify}
.i{position:absolute;background:repeating-linear-gradient(45deg,#f3efe6 0 8px,#e9e4d8 8px 16px)}
.l.h{background:#8a5a2b1a}.l.m{background:#f2c94c66}
aside{position:sticky;top:76px;width:300px;flex:none;max-height:calc(100vh - 96px);overflow:auto;padding:14px;background:#fffdf8;border-radius:12px}
aside h2{font-size:15px;margin:0 0 8px}aside article{border-top:1px solid #e4dbc8;padding:10px 0;overflow-wrap:anywhere}
aside q{display:block;font-size:13px;color:#6b604d}aside button{padding:2px 9px;font-size:13px;margin-inline-end:6px}
dialog{border:1px solid #c9bda2;border-radius:12px;padding:18px;width:min(440px,92vw);color:inherit}
dialog q{display:block;margin-bottom:10px;color:#6b604d;max-height:120px;overflow:auto}dialog textarea{width:100%;min-height:110px}
dialog div{display:flex;gap:8px;margin-top:12px}#state{font-size:13px;color:#a13d2d}
@media(max-width:900px){main{flex-direction:column;align-items:stretch}aside{position:static;width:auto;max-height:none}}
`;

// Runs inside the generated file, with no access to this app: keep it dependency-free.
const SCRIPT = `
(function(){'use strict';
var D=JSON.parse(document.getElementById('data').textContent),L=D.labels,$=function(i){return document.getElementById(i)};
var KEY='tok-proof-'+D.documentId+'-'+D.createdAt,notes=[],dirty=false,target=null;
function save(){try{localStorage.setItem(KEY,JSON.stringify({name:$('name').value,notes:notes}))}catch(e){}}
try{var s=JSON.parse(localStorage.getItem(KEY)||'null');if(s){notes=s.notes||[];$('name').value=s.name||'';dirty=notes.length>0}}catch(e){}
var A='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function id(){var t=Date.now(),o='',r=crypto.getRandomValues(new Uint8Array(16)),i;for(i=0;i<10;i++){o=A[t%32]+o;t=Math.floor(t/32)}for(i=0;i<16;i++)o+=A[r[i]%32];return o}
function lines(p){return document.querySelectorAll('[data-p="'+p+'"]')}
function mk(t,x,f){var n=document.createElement(t);n.textContent=x;if(f)n.onclick=f;return n}
function render(){
  document.querySelectorAll('.m').forEach(function(n){n.classList.remove('m')});
  var box=$('list');box.textContent='';$('count').textContent=notes.length;
  if(!notes.length)box.appendChild(mk('p',L.proofPageEmpty));
  notes.forEach(function(n){
    var ls=lines(n.paragraphId);ls.forEach(function(l){l.classList.add('m')});
    var a=document.createElement('article'),page=ls[0]&&ls[0].closest('.page');
    if(page)a.appendChild(mk('button',L.proofPagePage+' '+page.dataset.n,function(){ls[0].scrollIntoView({block:'center'})}));
    a.appendChild(mk('button',L.proofPageDelete,function(){notes=notes.filter(function(x){return x!==n});changed()}));
    if(n.quote)a.appendChild(mk('q',n.quote));
    var p=mk('div',n.text);p.dir='auto';a.appendChild(p);box.appendChild(a)});
  $('state').textContent=dirty&&notes.length?L.proofPageUnsaved:''}
function changed(){dirty=true;save();render()}
var pages=$('pages');
pages.addEventListener('mouseover',function(e){document.querySelectorAll('.h').forEach(function(n){n.classList.remove('h')});var l=e.target.closest('[data-p]');if(l)lines(l.dataset.p).forEach(function(n){n.classList.add('h')})});
pages.addEventListener('click',function(e){
  var l=e.target.closest('[data-p]');if(!l)return;var q='',sel=getSelection();
  if(sel&&!sel.isCollapsed){var r=sel.getRangeAt(0),parts=[];lines(l.dataset.p).forEach(function(n){
    if(!r.intersectsNode(n))return;var c=document.createRange();c.selectNodeContents(n);
    if(r.compareBoundaryPoints(Range.START_TO_START,c)>0)c.setStart(r.startContainer,r.startOffset);
    if(r.compareBoundaryPoints(Range.END_TO_END,c)<0)c.setEnd(r.endContainer,r.endOffset);
    if(c.toString().trim())parts.push(c.toString().trim())});q=parts.join(' ')}
  target={p:l.dataset.p,q:q};$('quote').textContent=q||Array.prototype.map.call(lines(l.dataset.p),function(n){return n.textContent}).join(' ').slice(0,200);
  $('text').value='';$('dlg').showModal();$('text').focus()});
$('cancel').onclick=function(){$('dlg').close()};
$('add').onclick=function(){var v=$('text').value.trim();if(!v)return $('text').focus();
  notes.push({id:id(),paragraphId:target.p,quote:target.q,text:v,createdAt:Date.now()});$('dlg').close();getSelection().removeAllRanges();changed()};
$('text').addEventListener('keydown',function(e){if(e.key==='Enter'&&(e.ctrlKey||e.metaKey))$('add').click()});
$('name').addEventListener('input',save);
$('save').onclick=function(){var name=$('name').value.trim();if(!name){$('state').textContent=L.proofPageNameMissing;return $('name').focus()}
  var b=new Blob([JSON.stringify({format:D.format,version:1,documentId:D.documentId,reviewer:name,notes:notes},null,1)],{type:'application/json'});
  var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=(D.title+' - '+name).replace(/[\\\\/:*?"<>|]+/g,'_')+'.proof.json';a.click();
  dirty=false;render();$('state').textContent=L.proofPageSaved};
addEventListener('beforeunload',function(e){if(dirty&&notes.length)e.preventDefault()});
render();
// Lines the engine set tighter than the font's own spaces: CSS justification can only widen.
if(document.fonts)document.fonts.ready.then(function(){
  var t=[];document.querySelectorAll('.j').forEach(function(l){var o=l.scrollWidth-l.clientWidth;if(o>0)t.push([l,o/(l.textContent.trim().split(/ +/).length-1)])});
  t.forEach(function(x){x[0].style.wordSpacing=-x[1]+'px'})})})();
`;

/** One self-contained HTML file: the typeset pages, their fonts and a small note-taking interface. */
export function buildProofFile(input: ProofFileInput): string {
  const { labels: l } = input;
  const data = JSON.stringify({ format: PROOF_NOTES_FORMAT, documentId: input.documentId, title: input.title, createdAt: Date.now(), labels: l }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="${input.lang}" dir="${input.dir}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:">
<meta name="viewport" content="width=device-width"><title>${esc(input.title)}</title><style>${input.fontCss}${CSS}</style></head><body>
<header><h1>${esc(input.title)}</h1><p>${esc(l.proofPageHint)}</p><span id="state" role="status"></span>
<input id="name" maxlength="100" placeholder="${esc(l.proofPageName)}" aria-label="${esc(l.proofPageName)}"><button id="save" class="main">${esc(l.proofPageSave)}</button></header>
<main><div id="pages">${input.pages.map((p, i) => pageHtml(p, i, l.proofPagePage)).join('')}</div>
<aside><h2>${esc(l.proofPageNotes)} (<span id="count">0</span>)</h2><div id="list"></div></aside></main>
<dialog id="dlg" aria-label="${esc(l.proofPageWrite)}"><q id="quote"></q><textarea id="text" maxlength="10000" dir="auto" placeholder="${esc(l.proofPageWrite)}" aria-label="${esc(l.proofPageWrite)}"></textarea>
<div><button id="add" class="main">${esc(l.proofPageAdd)}</button><button id="cancel">${esc(l.proofPageCancel)}</button></div></dialog>
<script type="application/json" id="data">${data}</script><script>${SCRIPT}</script></body></html>`;
}

export function proofFontFamilies(pages: PageLayoutBox[]): string[] {
  const families = new Set<string>();
  for (const page of pages) {
    for (const frame of page.frames ?? []) {
      for (const line of frame.lines ?? []) {
        for (const font of [...(line.fonts ?? []), ...(line.visual_runs ?? []).map((r) => r.font_family)]) {
          if (font) families.add(font.replace(/\s+Bold$/i, ''));
        }
      }
    }
  }
  return [...families];
}
