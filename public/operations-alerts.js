'use strict';
(function(OS){
 const {S,E,I,api,modal,field,textarea,select,opts,toast,isManager,isMaint,badge,fdate,humanText}=OS;
 const grid=(...items)=>'<div class="form-grid">'+items.join('')+'</div>';
 const call=(path,body,method='POST')=>api(path,{method,body:JSON.stringify(body)});
 const e=x=>E(x??'—');
 const date=x=>fdate(x,true);
 const imageFile=async file=>file&&file.size?OS.compressImage(file):null;
 const photoLabel=x=>({problema:'Problema reportado',solucion:'Foto del trabajo',remito:'Remito',firma:'Firma'}[x.tipo]||x.tipo)+(x.detalle?(x.tipo==='firma'?': ':' · ')+x.detalle:'');
 OS.actions.viewPhoto=async index=>{const x=openTask?.adjuntos?.[Number(index)];if(x)showPhoto(x.url,photoLabel(x));};
 const showPhoto=(url,label)=>{
   const view=document.createElement('button');view.type='button';view.className='photo-view';view.setAttribute('aria-label','Cerrar imagen');
   view.innerHTML='<img src="'+E(url)+'" alt="'+E(label)+'"><span>'+E(label)+' · tocá para cerrar</span>';
   view.onclick=()=>view.remove();document.body.appendChild(view);view.focus();
 };
 OS.actions.newAlert=async()=>{
   const catalog=S.cat||await api('/catalogos');S.cat=catalog;
   const equipment=isMaint()?await api('/equipos'):[];
   modal('Nueva incidencia',grid(
     field('¿Qué problema encontraste? *','titulo','text','','required minlength="3"'),
     select('Urgencia','prioridad',['urgente','alta','media','baja'],'media'),
     OS.placeFields(catalog.ubicaciones,{required:true}),
     select('Tipo de incidencia','categoria_id',opts(catalog.categorias,'Sin categoría')),
     (equipment.length?select('Equipo o instalación (opcional)','equipo_id',opts(equipment,'Sin equipo asociado')):''),
     textarea('Descripción del desperfecto','descripcion'),
     '<div class="field span2"><label>Fotografía (opcional)</label><input type="file" name="archivo_foto" accept="image/*" capture="environment"></div>',
     (isManager()?'<div class="field span2"><label class="check-line"><input type="checkbox" name="vip" value="true"><span>Área sensible / habitación VIP</span></label></div>':'')
   ),async(b,form)=>{
     if(!b.ubicacion_id)throw Error('Seleccioná el lugar de la incidencia');
     const file=form.querySelector('input[name="archivo_foto"]')?.files?.[0];
     const foto=await imageFile(file);
     return call('/alertas',{titulo:b.titulo,prioridad:b.prioridad,ubicacion_id:Number(b.ubicacion_id),categoria_id:b.categoria_id?Number(b.categoria_id):null,equipo_id:b.equipo_id?Number(b.equipo_id):null,descripcion:b.descripcion,foto,vip:b.vip==='true'});
   },'Registrar incidencia');
 };
 // Avance por habitación: el responsable elige el equipo y toca cada habitación que termina.
 let openTask=null,activeItem=null; // activeItem null = toda la habitación
 const itemName=x=>x||'General';
 const itemsOf=a=>[...new Set((a.lugares||[]).map(x=>x.equipo||''))].sort((x,y)=>x.localeCompare(y,'es'));
 // Agrupa los renglones por habitación, para un equipo o para todos (item null).
 const roomsOf=(a,item=null)=>{
   const rooms=new Map();
   (a.lugares||[]).filter(x=>item===null||(x.equipo||'')===item).forEach(x=>{if(!rooms.has(x.ubicacion_id))rooms.set(x.ubicacion_id,{...x,rows:[]});rooms.get(x.ubicacion_id).rows.push(x);});
   return [...rooms.values()].map(r=>({...r,done:r.rows.filter(x=>x.hecho_at).length,complete:r.rows.every(x=>x.hecho_at)})).sort(OS.byPlace);
 };
 const completeCount=rooms=>rooms.filter(x=>x.complete).length;
 function checklist(a){
   const all=roomsOf(a);if(!all.length)return '';
   const items=itemsOf(a),many=items.length>1,rooms=many?roomsOf(a,activeItem):all,done=completeCount(all),started=all.some(x=>x.done);
   const canMark=['asignada','en_proceso'].includes(a.estado)&&(isManager()||(isMaint()&&Number(a.asignado_a)===Number(S.user.id)));
   const noted=new Map();(a.novedades||[]).forEach(n=>{if(n.tipo!=='comentario'||!noted.has(n.ubicacion_id))noted.set(n.ubicacion_id,n.tipo==='comentario'?'noted':'noted trouble');});
   const chip=x=>{
     const name=String(x.nombre).replace(/^habitación\s+/i,'');
     const info=x.rows.map(r=>(many||r.equipo?itemName(r.equipo)+': ':'')+(r.hecho_at?'hecho por '+(r.hecho_nombre||'—')+' · '+fdate(r.hecho_at,true):'pendiente')).join('\n');
     return '<button type="button" class="room-chip'+(x.complete?' done':x.done?' part':'')+(noted.has(x.ubicacion_id)?' '+noted.get(x.ubicacion_id):'')+'" data-action="toggleRoom" data-id="'+E(a.id+':'+x.ubicacion_id)+'" aria-pressed="'+x.complete+'" title="'+E(info)+'"'+(canMark?'':' disabled')+'>'+(x.complete?'✓ ':'')+E(name)+(x.done&&!x.complete?'<small>'+x.done+'/'+x.rows.length+'</small>':'')+'</button>';
   };
   const tab=(label,index,active,list)=>'<button type="button" class="item-tab'+(active?' active':'')+'" data-action="checkItem" data-id="'+index+'" aria-pressed="'+active+'">'+E(label)+'<small>'+completeCount(list)+'/'+list.length+'</small></button>';
   const tabs=many?'<div class="item-tabs">'+items.map((x,i)=>tab(itemName(x),i,activeItem===x,roomsOf(a,x))).join('')+tab('Toda la habitación',-1,activeItem===null,all)+'</div>':'';
   const target=!many?(items[0]||''):activeItem===null?'':itemName(activeItem);
   const help=many&&activeItem===null?'Al tocar una habitación se marcan todos sus equipos juntos.':'Tocá cada habitación cuando termines'+(target?' con: '+target:'')+'.';
   const groups=[...OS.floors,['','Otros']].map(f=>[f[1],rooms.filter(x=>(x.piso||'')===f[0])]).filter(g=>g[1].length);
   return '<div class="overline section-label">AVANCE POR HABITACIÓN'+(!many&&items[0]?' · '+E(items[0]):'')+'</div><div class="room-progress"><strong>'+done+' de '+all.length+' habitaciones'+(done===all.length?' · completo':started?' · parcial':'')+'</strong><progress max="'+a.lugares.length+'" value="'+a.lugares.filter(x=>x.hecho_at).length+'"></progress></div>'+tabs+
     (canMark?'<p class="muted small">'+E(help)+' Se guarda al instante; si te equivocás, volvé a tocarla.</p>':a.estado==='nueva'?'<p class="muted small">Para marcar habitaciones, primero hay que tomar o asignar la tarea.</p>':'')+
     groups.map(g=>'<div class="room-floor"><span>'+E(g[0])+'</span><small>'+completeCount(g[1])+' / '+g[1].length+'</small></div><div class="room-grid">'+g[1].map(chip).join('')+'</div>').join('');
 }
 // Comentarios, fotos y problemas de cada habitación, debajo de la lista.
 let lastRoom='';
 const noteTypes=[['comentario','Comentario','Cómo quedó o qué pasa'],['problema','Problema de este trabajo','Avisa a jefatura y queda pendiente hasta resolverse'],['ajeno','Otro problema','Crea una incidencia nueva para la habitación']];
 // Plan anual: por qué no se hizo, quién decidió y para cuándo queda.
 const MONTH_NAMES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
 const canDecide=a=>a.plan_anual&&['nueva','asignada','en_proceso'].includes(a.estado)&&(isManager()||(isMaint()&&Number(a.asignado_a)===Number(S.user.id)));
 const decisionText=d=>d.decision==='mes'?'Pasó a '+MONTH_NAMES[d.mes_destino-1]+' '+d.anio_destino:d.decision==='plazo'?'Nuevo plazo: '+fdate(d.fecha_nueva):d.decision==='no'?'No se hace esta vez':'Falta la decisión de la jefatura';
 const decisions=a=>a.plan_anual?.decisiones?.length?'<div class="overline section-label">POR QUÉ NO SE HIZO</div>'+a.plan_anual.decisiones.map(d=>'<div class="room-note"><strong>'+E(decisionText(d))+'</strong><p>'+E(d.motivo)+'</p><small>'+(d.decidio?'Decidió: '+E(d.decidio)+' · ':'')+'Cargó: '+e(d.usuario_nombre)+' · '+date(d.created_at)+'</small></div>').join(''):'';
 OS.actions.annualDecision=async id=>{
   const a=await api('/alertas/'+id);if(!canDecide(a))throw Error('Esta tarea ya no se puede reprogramar');
   const manager=isManager(),plan=a.plan_anual,today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Cordoba'}),[y,m]=today.split('-').map(Number);
   const months=Array.from({length:12},(_,i)=>{const n=m+i,year=y+Math.floor(n/12),month=n%12+1;return {key:year+'-'+String(month).padStart(2,'0'),month,label:MONTH_NAMES[month-1]+' '+year};}).filter(x=>!plan.meses.includes(x.month)&&!plan.reprogramados.includes(x.key));
   const said=plan.decisiones.find(d=>!d.decision)?.motivo||'';
   const choices=[['plazo','Se hace, con otra fecha','La misma tarea sigue abierta'],...(months.length?[['mes','Se hace en otro mes','Se crea sola cuando llegue ese mes']]:[]),['no','No se hace esta vez','Queda cerrada con el motivo']];
   modal(manager?'¿Por qué no se hizo? · '+a.titulo:'Informar por qué no se hizo',grid(
     select('Motivo','causa',['Falta de repuestos o materiales','Falta de personal o de tiempo','No vino el proveedor','Habitación o sector ocupado','Falta de presupuesto','No hacía falta','Otro'].map(x=>[x,x]),said?'Otro':'',true),
     '<div class="field span2"><label for="form-detalle">Explicación *</label><textarea id="form-detalle" name="detalle" rows="3" required minlength="5">'+E(said)+'</textarea></div>',
     manager?field('¿Quién tomó la decisión? *','decidio','text',S.user.nombre,'required minlength="3" maxlength="120"',true)+
     '<fieldset class="field span2 month-picker"><legend>¿Se va a hacer?</legend><div class="note-types">'+choices.map((x,i)=>'<label><input type="radio" name="decision" value="'+x[0]+'" required'+(i?'':' checked')+'><span>'+x[1]+'<small>'+x[2]+'</small></span></label>').join('')+'</div>'+(months.length?'':'<p class="muted small">Ya está programada todos los meses, por eso no se puede pasar a otro.</p>')+'</fieldset>'+
     '<div class="span2" data-when="plazo">'+field('Nueva fecha límite *','fecha','date','','min="'+today+'"')+'</div>'+
     (months.length?'<div class="span2" data-when="mes" hidden>'+select('¿En qué mes? *','mes',months.map(x=>[x.key,x.label]))+'</div>':''):
     '<p class="muted small span2">La jefatura recibe el aviso y decide si se reprograma.</p>'
   ),b=>{
     if(b.decision==='plazo'&&!b.fecha)throw Error('Elegí la nueva fecha límite');
     const motivo=(b.causa==='Otro'?'':b.causa+': ')+b.detalle.trim();
     return call('/preventivos/anual/tareas/'+id+'/decision',manager?{motivo,decidio:b.decidio,decision:b.decision,fecha:b.fecha,mes:b.mes}:{motivo});
   },manager?'Guardar decisión':'Avisar a jefatura');
 };
 document.addEventListener('change',ev=>{if(ev.target.name==='decision')ev.target.form.querySelectorAll('[data-when]').forEach(x=>{x.hidden=x.dataset.when!==ev.target.value;});});
 const canNote=a=>['asignada','en_proceso'].includes(a.estado)&&(isManager()||(isMaint()&&Number(a.asignado_a)===Number(S.user.id)));
 const noteLabels={comentario:'Comentario',problema:'Problema del trabajo',ajeno:'Otro problema'};
 const nextMonth=value=>{const [y,m]=new Date(value).toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Cordoba'}).split('-').map(Number);return new Date(Date.UTC(y,m,1,12)).toLocaleDateString('es-AR',{day:'numeric',month:'long',timeZone:'UTC'});};
 // a = tarea abierta (para saber si el técnico puede resolver); sin a, es la lista de jefatura.
 function noteRow(n,a=null){
   const key=E(n.alerta_id+':'+n.id),button=(label,action,id)=>'<button type="button" class="btn btn-sm btn-soft" data-action="'+action+'" data-id="'+id+'">'+E(label)+'</button>';
   const state=n.pendiente?'<span class="note-state">Pendiente: el '+nextMonth(n.created_at)+' pasa sola a incidencia</span>':n.resuelta_at?'<span class="note-state ok">Resuelto por '+e(n.resuelta_nombre)+' · '+date(n.resuelta_at)+'</span>':'';
   const buttons=(n.tiene_foto?button('Ver foto','notePhoto',key):'')+(n.nueva_alerta_id?button(n.nueva_codigo+' · '+OS.status(n.nueva_estado),'alertDetail',E(n.nueva_alerta_id)):'')+
     (n.pendiente&&(isManager()||(a&&canNote(a)))?button('Ya está resuelto','noteResolve',key):'')+
     (!n.nueva_alerta_id&&!n.resuelta_at&&isManager()?button('Crear incidencia ahora','noteIncident',key):'')+
     (n.resuelta_at&&!n.nueva_alerta_id&&isManager()?button('Volver a pendiente','noteReopen',key):'')+(a?'':button('Ver tarea','alertDetail',E(n.alerta_id)));
   return '<div class="room-note '+E(n.tipo)+'"><strong>'+E(n.habitacion)+' · '+noteLabels[n.tipo]+'</strong>'+(n.texto?'<p>'+E(n.texto)+'</p>':'')+'<small>'+(a&&String(a.id)===String(n.alerta_id)?'':E(n.tarea)+' · ')+e(n.usuario_nombre)+' · '+date(n.created_at)+'</small>'+state+(buttons?'<div class="row-actions">'+buttons+'</div>':'')+'</div>';
 }
 // Panel de jefatura arriba de la lista de tareas.
 OS.pendingPanel=list=>list?.length?'<details class="panel pending-panel"'+(list.length<=5?' open':'')+'><summary><strong>Pendientes de habitaciones · '+list.length+'</strong><span>Lo que no se resuelva pasa a incidencia al empezar el mes que viene</span></summary><div class="pending-list">'+list.map(n=>noteRow(n)).join('')+'</div></details>':'';
 const changeNote=accion=>async key=>{
   const [id,nid]=key.split(':'),saved=await call('/alertas/'+id+'/novedades/'+nid,{accion},'PATCH');
   toast(saved.nueva_codigo?'Se creó la incidencia '+saved.nueva_codigo:accion==='resolver'?'Marcado como resuelto':'Volvió a pendientes');
   if(openTask&&String(openTask.id)===id){openTask.novedades=saved.novedades;drawNotes();const box=document.getElementById('room-checklist');if(box)box.innerHTML=checklist(openTask);}
   if(S.page==='alertas'&&document.querySelector('.dialog-backdrop')===null)await OS.navigate('alertas');
   else if(S.data.pendientes){S.data.pendientes=await api('/alertas/pendientes').catch(()=>S.data.pendientes);if(S.page==='alertas')OS.filterView();}
 };
 OS.actions.noteResolve=changeNote('resolver');OS.actions.noteReopen=changeNote('reabrir');OS.actions.noteIncident=changeNote('incidencia');
 function roomNotes(a,form=false){
   if(!(a.lugares||[]).length)return '';
   const list=a.novedades||[],before=a.antecedentes||[];if(!list.length&&!before.length&&!canNote(a))return '';
   const rows=list.map(n=>noteRow(n,a)).join('');
   const editor=form?'<div class="note-form"><div class="form-grid">'+
     select('Habitación','nota_lugar',roomsOf(a).map(x=>[x.ubicacion_id,x.nombre]),lastRoom)+
     '<fieldset class="field span2 month-picker"><legend>¿Qué querés contar?</legend><div class="note-types">'+noteTypes.map((x,i)=>'<label><input type="radio" name="nota_tipo" value="'+x[0]+'"'+(i?'':' checked')+'><span>'+x[1]+'<small>'+x[2]+'</small></span></label>').join('')+'</div></fieldset>'+
     textarea('Descripción','nota_texto')+
     '<div class="field span2"><label for="nota-foto">Foto (opcional)</label><input id="nota-foto" type="file" name="nota_foto" accept="image/*"></div>'+
     '<label class="check-line span2" data-follow><input type="checkbox" name="nota_seguir"><span>Hay que revisarlo: si nadie lo resuelve, el mes que viene pasa a incidencia</span></label>'+
     '<div class="span2" data-priority hidden>'+select('Urgencia de la incidencia nueva','nota_prioridad',['urgente','alta','media','baja'],'media')+'</div>'+
     '</div><div class="row-actions"><button type="button" class="btn btn-soft" data-action="cancelNote">Cancelar</button><button type="button" class="btn btn-primary" data-action="saveNote">Guardar</button></div></div>':
     canNote(a)?'<button type="button" class="btn btn-soft" data-action="openNote">+ Comentario, foto o problema</button>':'';
   return '<div class="overline section-label">NOVEDADES POR HABITACIÓN'+(list.length?' · '+list.length:'')+'</div>'+editor+rows+(before.length?'<details class="note-history"'+(before.some(n=>n.pendiente||(n.nueva_alerta_id&&!['cerrada','cancelada'].includes(n.nueva_estado)))?' open':'')+'><summary>Qué se informó en meses anteriores · '+before.length+'</summary>'+before.map(n=>noteRow(n,a)).join('')+'</details>':'');
 }
 const drawNotes=(form=false)=>{const box=document.getElementById('room-notes');if(box&&openTask)box.innerHTML=roomNotes(openTask,form);return box;};
 OS.actions.openNote=async()=>{const box=drawNotes(true);box?.querySelector('.note-form')?.scrollIntoView({block:'nearest'});};
 OS.actions.cancelNote=async()=>{drawNotes();};
 OS.actions.notePhoto=async key=>{
   const [id,nid]=key.split(':'),n=[...(openTask?.novedades||[]),...(openTask?.antecedentes||[]),...(S.data.pendientes||[])].find(x=>String(x.id)===nid);if(!n)return;
   const {url}=await api('/alertas/'+id+'/novedades/'+nid+'/foto');showPhoto(url,n.habitacion+(n.texto?' · '+n.texto.slice(0,120):''));
 };
 OS.actions.saveNote=async()=>{
   const a=openTask,form=document.getElementById('dialog-form'),button=form?.querySelector('[data-action="saveNote"]');if(!a||!button||button.disabled)return;
   const f=form.elements;button.disabled=true;
   try{
     const file=f.nota_foto.files[0],foto=await imageFile(file);
     const saved=await call('/alertas/'+a.id+'/novedades',{ubicacion_id:Number(f.nota_lugar.value),tipo:f.nota_tipo.value,texto:f.nota_texto.value,foto,seguir:f.nota_seguir.checked,prioridad:f.nota_prioridad.value});
     a.novedades=saved.novedades;
     toast(saved.nueva_codigo?'Se creó la incidencia '+saved.nueva_codigo:'Novedad guardada');
     if(openTask!==a)return;
     drawNotes();const box=document.getElementById('room-checklist');if(box)box.innerHTML=checklist(a);
   }catch(error){button.disabled=false;throw error;}
 };
 document.addEventListener('change',ev=>{if(ev.target.name==='nota_tipo'){ev.target.form.querySelector('[data-priority]').hidden=ev.target.value!=='ajeno';ev.target.form.querySelector('[data-follow]').hidden=ev.target.value!=='comentario';}});
 OS.actions.checkItem=async(index)=>{
   const box=document.getElementById('room-checklist');if(!box||!openTask)return;
   activeItem=Number(index)<0?null:itemsOf(openTask)[Number(index)];
   box.innerHTML=checklist(openTask);box.querySelector('.item-tab.active')?.focus({preventScroll:true});
 };
 OS.actions.toggleRoom=async(key)=>{
   const [id,place]=key.split(':'),a=openTask;if(!a||String(a.id)!==id)return;
   const item=itemsOf(a).length>1?activeItem:null;
   const room=roomsOf(a,item).find(x=>String(x.ubicacion_id)===place),chip=document.querySelector('.room-chip[data-id="'+key+'"]');
   if(!room)return;
   lastRoom=place;
   if(chip)chip.disabled=true;
   let saved;
   try{saved=await call('/alertas/'+id+'/lugares/'+place,{hecho:!room.complete,...(item===null?{}:{equipo:item})},'PATCH');}
   catch(error){if(chip)chip.disabled=false;throw error;}
   const started=a.estado!==saved.estado;
   Object.assign(a,{estado:saved.estado,lugares:saved.lugares});
   // La lista y el calendario de atrás quedan al día sin recargar la página.
   const all=roomsOf(a),done=completeCount(all);
   const row=Array.isArray(S.data.alertas)?S.data.alertas.find(x=>String(x.id)===id):null;
   if(row)Object.assign(row,{estado:saved.estado,lugares_hechos:done,lugares_total:all.length});
   (S.data.planAnual?.plans||[]).forEach(plan=>(plan.ejecuciones||[]).forEach(x=>{if(String(x.alerta_id)===id)Object.assign(x,{estado:saved.estado,hechos:done,total:all.length});}));
   if(['alertas','preventivos'].includes(S.page))OS.filterView();
   const box=document.getElementById('room-checklist');if(!box||openTask!==a)return;
   if(started)return OS.actions.alertDetail(id);
   box.innerHTML=checklist(a);box.querySelector('[data-id="'+key+'"]')?.focus({preventScroll:true});
 };
 OS.actions.alertDetail=async(id)=>{
   const a=await api('/alertas/'+id);
   const history=await api('/alertas/'+id+'/historial');
   if(String(openTask?.id)!==String(a.id)||(activeItem!==null&&!itemsOf(a).includes(activeItem)))activeItem=itemsOf(a)[0]??null;
   openTask=OS.openTask=a;
   const detail=(label,value)=>'<div class="detail"><small>'+E(label)+'</small><strong>'+e(value)+'</strong></div>';
   const notes=(history||[]).length?history.map(x=>
     '<div class="activity"><div class="activity-symbol">'+I('clock')+'</div><div class="activity-main"><strong>'+e(x.evento)+'</strong><small>'+e(x.usuario_nombre||'Sistema')+' · '+date(x.created_at)+(x.nota?' · '+e(x.nota):'')+'</small></div></div>'
   ).join(''):'<p class="muted small">Sin movimientos todavía.</p>';
   const gallery=(a.adjuntos||[]).map((x,i)=>String(x.url||'').startsWith('data:image/')?
     '<button type="button" class="incident-photo'+(['remito','firma'].includes(x.tipo)?' whole':'')+'" data-action="viewPhoto" data-id="'+i+'"><img src="'+E(x.url)+'" alt="'+E(photoLabel(x))+'" loading="lazy"><span>'+E(photoLabel(x))+'<small>'+date(x.created_at)+'</small></span></button>':''
   ).join('');
   const actions='<div class="row-actions incident-actions">'+
     (isMaint()&&a.estado==='nueva'?'<button class="btn btn-primary" data-action="alertTake" data-id="'+id+'">Tomar aviso</button>':'')+
     (isMaint()&&a.estado==='asignada'?'<button class="btn btn-primary" data-action="alertStart" data-id="'+id+'">Iniciar reparación</button>':'')+
     (isMaint()&&a.estado==='en_proceso'?'<button class="btn btn-primary" data-action="alertResolve" data-id="'+id+'">Marcar resuelta</button>':'')+
     (isManager()&&a.estado==='resuelta'?'<button class="btn btn-primary" data-action="alertClose" data-id="'+id+'">Aprobar cierre</button><button class="btn btn-danger" data-action="alertReject" data-id="'+id+'">Rechazar</button>':'')+
     (isManager()?'<button class="btn btn-soft" data-action="alertAssign" data-id="'+id+'">Asignar técnico</button>':'')+
     (canDecide(a)?'<button class="btn btn-soft" data-action="annualDecision" data-id="'+id+'">'+(isManager()?'No se hizo / reprogramar':'No se pudo hacer')+'</button>':'')+
     (isMaint()?'<button class="btn btn-soft" data-action="newWorkForAlert" data-id="'+id+'">Registrar trabajo</button>':'')+
     '</div>';
   modal(a.codigo+' · '+a.titulo,'<div class="detail-grid">'+[
     detail('Estado',OS.status(a.estado)),detail('Urgencia',OS.status(a.prioridad)),
     detail('Ubicación',[OS.floorName(a.ubicacion_piso),a.ubicacion].filter(Boolean).join(' · ')||'—'),detail('Reportado por',a.reportado_nombre),
     detail('Asignado a',a.asignado_nombre||'Pendiente'),detail('Equipo',a.equipo_nombre?(a.equipo_codigo+' · '+a.equipo_nombre):'Sin asociar'),
     detail('Plazo',a.vence_at?(a.inicia_el?'Del '+fdate(a.inicia_el)+' al '+date(a.vence_at):'Hasta '+date(a.vence_at)):'Sin plazo'),detail('Fecha',date(a.created_at)),
     ...(a.verificada_at?[detail('Verificó',a.verificado_nombre||'Supervisión'),detail('Resultado de revisión',a.verificacion_nota||'Aprobado')]:[])
   ].join('')+'</div>'+(a.estado==='nueva'?actions:'')+'<div class="overline section-label">DESCRIPCIÓN</div><div class="detail-desc">'+e(humanText(a.descripcion))+'</div>'+decisions(a)+'<div id="room-checklist">'+checklist(a)+'</div><div id="room-notes">'+roomNotes(a)+'</div>'+
    (isMaint()&&['nueva','asignada','en_proceso'].includes(a.estado)?'<p class="muted small close-rules">Para cerrar se pide: '+e(OS.rulesText(a.cierre))+'.</p>':'')+
    ((a.cierre_datos||[]).length?'<div class="overline section-label">DATOS DEL TRABAJO</div><div class="detail-grid">'+a.cierre_datos.map(x=>detail(x.nombre,x.valor)).join('')+'</div>':'')+
    (gallery?'<div class="overline section-label">FOTOS, REMITO Y FIRMA</div><div class="incident-gallery">'+gallery+'</div>':'')+
    '<div class="overline section-label">HISTORIAL DE LA INCIDENCIA</div><div class="incident-history">'+notes+'</div>'+(a.estado==='nueva'?'':actions),null);
 };
 OS.actions.alertAssign=async(id)=>{
   if(!isManager())throw Error('Solo jefatura puede asignar avisos');
   const current=String(openTask?.id)===String(id)&&openTask.vence_at?new Date(openTask.vence_at).toLocaleString('sv-SE',{timeZone:'America/Argentina/Cordoba'}).slice(0,16).replace(' ','T'):'';
   OS.close();const catalog=S.cat||await api('/catalogos');S.cat=catalog;
   const available=catalog.operarios||[];if(!available.length)throw Error('Primero registrá técnicos activos desde Personal y permisos');
   modal('Asignar técnico y plazo',grid(
     select('Responsable de la reparación','asignado_a',available.map(x=>[x.id,x.nombre])),
     field('Fecha y hora límite','vence_at','datetime-local',current,'required')
   ),b=>call('/alertas/'+id+'/asignar',{asignado_a:Number(b.asignado_a),vence_at:b.vence_at},'PATCH'),'Asignar');
 };
})(window.OS);
