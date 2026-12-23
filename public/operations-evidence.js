'use strict';
(function(OS){
 const {S,E,field,toast}=OS;
 const MAX=8,MAX_TOTAL=7000000;
 const DEFAULT_RULES={foto:true,remito:false,firma:true,datos:[]};
 let state={fotos:[],remitos:[],signed:false,rules:DEFAULT_RULES};
 // Texto corto con lo que se pide para cerrar.
 OS.rulesText=rules=>{const r=rules||DEFAULT_RULES;return ['descripción del trabajo',r.remito?'foto del remito':r.foto?'foto del trabajo o del remito':'',r.firma?'firma':'',...(r.datos||[])].filter(Boolean).join(', ');};
 // Achica la foto en el teléfono antes de enviarla: las de cámara pesan varios MB.
 OS.compressImage=async file=>{
  if(!file.type.startsWith('image/'))throw Error('Solo se admiten imágenes');
  const url=URL.createObjectURL(file);
  try{
   const img=new Image();
   await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('No se pudo leer la foto "'+file.name+'"'));img.src=url;});
   const scale=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');
   c.width=Math.max(1,Math.round(img.naturalWidth*scale));c.height=Math.max(1,Math.round(img.naturalHeight*scale));
   const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);
   const out=c.toDataURL('image/jpeg',.8);
   return out.length>1400000?c.toDataURL('image/jpeg',.55):out;
  }finally{URL.revokeObjectURL(url);}
 };
 const picker=(kind,label)=>'<div class="field span2"><label for="ev-'+kind+'">'+E(label)+'</label><input id="ev-'+kind+'" type="file" accept="image/*" multiple data-evidence="'+kind+'"><div class="evidence-thumbs" data-thumbs="'+kind+'"></div></div>';
 OS.evidenceFields=(rules)=>{
  const r=rules||DEFAULT_RULES;state={fotos:[],remitos:[],signed:false,rules:r};
  const note=r.remito?'La foto del remito es obligatoria; las del trabajo son opcionales.':r.foto?'Adjuntá al menos una foto, del trabajo o del remito.':'En esta tarea las fotos son opcionales.';
  return (r.datos||[]).map((x,i)=>field(x+' *','dato_'+i,'text','','required maxlength="500"')).join('')+
   '<p class="muted small span2 field-note">'+note+' Podés sumar varias, hasta '+MAX+'.</p>'+
   picker('fotos','Fotos del trabajo')+picker('remitos','Foto del remito'+(r.remito?' *':''))+(r.firma?
   '<label class="check-line span2 paper-signed" hidden><input type="checkbox" data-paper><span>El remito ya está firmado en papel</span></label>'+
   field('Nombre de quien firma *','firmante','text',S.user?.nombre||'','required minlength="3" maxlength="120"',true)+
   '<div class="field span2" data-signature><label>Firma *</label><canvas class="signature" width="900" height="300" aria-label="Recuadro para firmar con el dedo o el mouse"></canvas><div class="signature-foot"><span class="muted small">Firmá con el dedo dentro del recuadro. Puede firmar el responsable, un proveedor o quien recibe el trabajo.</span><button type="button" class="btn btn-sm btn-soft" data-action="clearSignature">Borrar firma</button></div></div>':'');
 };
 OS.readEvidence=form=>{
  const {fotos,remitos,rules}=state,paper=Boolean(form.querySelector('[data-paper]')?.checked)&&remitos.length>0;
  if(form.querySelector('[data-busy]'))throw Error('Esperá a que terminen de cargar las fotos');
  if(rules.remito&&!remitos.length)throw Error('Falta la foto del remito');
  if(rules.foto&&!fotos.length&&!remitos.length)throw Error('Adjuntá al menos una foto del trabajo o del remito');
  if([...fotos,...remitos].reduce((sum,x)=>sum+x.length,0)>MAX_TOTAL)throw Error('Las fotos pesan demasiado: quitá alguna');
  const datos=Object.fromEntries((rules.datos||[]).map((x,i)=>[x,form.elements['dato_'+i].value]));
  if(!rules.firma)return {fotos,remitos,datos};
  if(!paper&&!state.signed)throw Error('Falta la firma');
  return {fotos,remitos,datos,remito_firmado:paper,firmante:form.elements.firmante.value,...(paper?{}:{firma:form.querySelector('.signature').toDataURL('image/png')})};
 };
 function drawThumbs(form){
  for(const kind of ['fotos','remitos'])form.querySelector('[data-thumbs="'+kind+'"]').innerHTML=state[kind].map((x,i)=>'<div class="evidence-thumb"><img src="'+E(x)+'" alt="Foto '+(i+1)+'"><button type="button" data-action="removeEvidence" data-id="'+kind+':'+i+'" aria-label="Quitar foto '+(i+1)+'">×</button></div>').join('');
  const paper=form.querySelector('.paper-signed');if(!paper)return;
  paper.hidden=!state.remitos.length;
  if(!state.remitos.length)paper.querySelector('input').checked=false;
  form.querySelector('[data-signature]').hidden=paper.querySelector('input').checked;
 }
 OS.actions.removeEvidence=async key=>{const [kind,i]=key.split(':');state[kind].splice(Number(i),1);drawThumbs(document.getElementById('dialog-form'));};
 OS.actions.clearSignature=async()=>{const c=document.querySelector('.signature');c.getContext('2d').clearRect(0,0,c.width,c.height);state.signed=false;};
 document.addEventListener('change',async e=>{
  if(e.target.matches('[data-paper]'))return drawThumbs(e.target.form);
  if(!e.target.matches('[data-evidence]'))return;
  const input=e.target,form=input.form,kind=input.dataset.evidence,current=state,files=[...input.files];
  input.value='';input.dataset.busy='1';
  try{
   for(const file of files){
    if(current.fotos.length+current.remitos.length>=MAX)throw Error('Podés adjuntar hasta '+MAX+' fotos');
    current[kind].push(await OS.compressImage(file));
   }
  }catch(error){toast(error.message,true);}
  delete input.dataset.busy;if(current===state&&form.isConnected)drawThumbs(form);
 });
 let last=null;
 const point=(c,e)=>{const r=c.getBoundingClientRect();return [(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height];};
 document.addEventListener('pointerdown',e=>{if(!e.target.matches?.('.signature'))return;e.preventDefault();e.target.setPointerCapture(e.pointerId);last=point(e.target,e);});
 document.addEventListener('pointermove',e=>{
  if(!last||!e.target.matches?.('.signature'))return;
  const c=e.target,x=c.getContext('2d'),next=point(c,e);
  x.strokeStyle='#1f1b18';x.lineWidth=5;x.lineCap='round';x.beginPath();x.moveTo(...last);x.lineTo(...next);x.stroke();
  if(Math.hypot(next[0]-last[0],next[1]-last[1])>1)state.signed=true;
  last=next;
 });
 for(const type of ['pointerup','pointercancel'])document.addEventListener(type,()=>{last=null;});
})(window.OS);
