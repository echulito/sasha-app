import {allTurns,assign,turnKey,openingChecks,operationalAlerts,addClosingCorrection,couponSignature,couponStatus,withinTolerance} from './domain.mjs';
import {declaredPaymentMethods} from './payment-reconciliation.mjs';
const methods={mercadoPago:'Mercado Pago',cuentaDni:'Cuenta DNI'};
const signature=q=>JSON.stringify([q.kind,q.date,q.branch,q.box,q.batch,q.method,q.pdf,q.entered,q.expected,q.fingerprint]);
function answered(s,q){return (s.guidedAnswers||[]).some(a=>a.key===q.key&&a.signature===signature(q));}
function paymentQuestions(s,date){const review=s.couponReviews.find(r=>r.date===date),out=[];for(const t of allTurns(s,date).filter(t=>t.box==='0001')){const source=declaredPaymentMethods(t),a=review?.allocations?.find(a=>turnKey(a)===turnKey(t));if(!source||!a)continue;for(const method of Object.keys(methods)){if(source[method]===a[method])continue;const q={kind:'payment',key:`payment|${date}|${turnKey(t)}|${method}`,date,branch:t.branch,box:t.box,batch:t.batch,cashier:assign(s,t,'close').name,method,label:methods[method],pdf:source[method],entered:a[method]};if(!answered(s,q))out.push(q);}}return out;}
export function guidedQuestions(s,date){const out=paymentQuestions(s,date);for(const a of operationalAlerts(s,date).filter(a=>a.type==='opening'&&!a.reviewed&&a.expected!==null&&!a.status.startsWith('Horarios superpuestos'))){out.push({kind:'opening',key:a.key,date,branch:a.branch,box:a.box,batch:a.batch,cashier:a.cashier,entered:a.opening,expected:a.expected,fingerprint:a.fingerprint});}if(out.length)return out;const status=couponStatus(s,date);if(!status.complete){if(status.allocationComplete&&withinTolerance(status.remaining))return [{kind:'coupons',key:'coupons|'+date,date}];return [];}return operationalAlerts(s,date).filter(a=>a.type==='closing'&&!a.reviewed).map(a=>({kind:'closing',key:a.key,date,branch:a.branch,box:a.box,batch:a.batch,cashier:a.cashier,net:a.net,fingerprint:a.fingerprint}));}
function recordAlert(s,key,note,receipt){const a=operationalAlerts(s).find(a=>a.key===key);if(!a)return;const snapshot={cashier:a.cashier,reason:a.reason,original:a.original??null,net:a.net??null,opening:a.opening,expected:a.expected??null,delta:a.delta??null,previous:a.previous?{date:a.previous.date,batch:a.previous.batch,cash:a.previous.cash,closeTime:a.previous.closeTime}:null};s.alertReviews.push({id:crypto.randomUUID(),key:a.key,type:a.type,date:a.date,branch:a.branch,box:a.box,batch:a.batch,cashierId:assign(s,a,'close').id,fingerprint:a.fingerprint,note,reviewedAt:new Date().toISOString(),snapshot:JSON.stringify(snapshot),...(receipt?{receipt}:{})});}
export function answerGuidedQuestion(original,key,amount,note='',receipt=null){
 const s=structuredClone(original),q=guidedQuestions(s,key.split('|')[1]).find(q=>q.key===key);if(!q)throw Error('Los datos cambiaron. Revisá la pregunta actualizada.');
 if(['payment','opening'].includes(q.kind)&&(!Number.isSafeInteger(amount)||amount<0||amount>1e14))throw Error('Ingresá un importe válido.');
 const reason=note.trim()||'Importe corroborado por el encargado en la revisión guiada.';
 const t=allTurns(s,q.date).find(t=>t.branch===q.branch&&t.box===q.box&&t.batch===q.batch);
 if(q.kind==='payment'){
  const r=s.couponReviews.find(r=>r.date===q.date),a=r.allocations.find(a=>turnKey(a)===turnKey(q));a[q.method]=amount;
  const included=s.failedPayments.filter(f=>f.date===q.date&&turnKey(f)===turnKey(t)&&f.includedInCoupons).reduce((n,f)=>n+f.amount,0);
  const total=a.mercadoPago+a.cuentaDni+a.other+(a.pendingOrders||0)+included;
  if(total!==t.digital)addClosingCorrection(s,{...q,field:'digital',after:total,note:reason+' '+q.label+': '+(amount/100).toFixed(2)});
  for(const k of ['mercadoPago','cuentaDni','other'])r[k]=r.allocations.reduce((n,a)=>n+a[k],0);
  r.verified=false;r.signature=couponSignature(s,q.date);
  s.guidedAnswers??=[];s.guidedAnswers.push({key:q.key,date:q.date,signature:signature({...q,entered:amount}),amount,note:reason,answeredAt:new Date().toISOString()});
  if(!paymentQuestions(s,q.date).length&&couponStatus(s,q.date).allocationComplete&&withinTolerance(couponStatus(s,q.date).remaining))r.verified=true;
 }else if(q.kind==='opening'){
  // Sasha v105: con la foto del papel firmado de apertura (si viene, queda guardada en la revisión y en la corrección).
  if(amount!==t.opening)addClosingCorrection(s,{...q,field:'opening',after:amount,note:reason,...(receipt?{receipt}:{})});
  recordAlert(s,q.key,reason+' Apertura confirmada: '+(amount/100).toFixed(2),receipt);
 }else if(q.kind==='closing'){
  if(!note.trim())throw Error('Contá brevemente qué verificaste antes de aceptar la diferencia.');recordAlert(s,q.key,note.trim(),receipt);
 }else if(q.kind==='coupons'){
  const r=s.couponReviews.find(r=>r.date===q.date);r.verified=true;r.signature=couponSignature(s,q.date);
 }
 s.completedDays=s.completedDays.filter(d=>d!==q.date);return s;
}

// v124: vale lo que entró de verdad. Pone en la declaración del turno lo que entró por Mercado Pago y Cuenta DNI (centavos),
// corrige los cupones del turno y deja contestadas las preguntas de esos medios con la misma nota (no se vuelven a preguntar).
export function applyRealCollection(original,date,turn,mercadoPago,cuentaDni,note){
 const s=structuredClone(original),r=s.couponReviews.find(r=>r.date===date),a=r&&r.allocations&&r.allocations.find(a=>turnKey(a)===turnKey(turn));
 if(!a)throw Error('Ese turno no tiene declaración.');
 const t=allTurns(s,date).find(t=>turnKey(t)===turnKey(turn));if(!t)throw Error('Los datos cambiaron.');
 a.mercadoPago=mercadoPago;a.cuentaDni=cuentaDni;
 const included=(s.failedPayments||[]).filter(f=>f.date===date&&turnKey(f)===turnKey(t)&&f.includedInCoupons).reduce((n,f)=>n+f.amount,0);
 const total=a.mercadoPago+a.cuentaDni+(a.other||0)+(a.pendingOrders||0)+included;
 if(total!==t.digital)addClosingCorrection(s,{date,branch:t.branch,box:t.box,batch:t.batch,field:'digital',after:total,note});
 for(const k of ['mercadoPago','cuentaDni','other'])r[k]=r.allocations.reduce((n,x)=>n+(x[k]||0),0);
 s.guidedAnswers??=[];
 for(const q of paymentQuestions(s,date).filter(q=>turnKey(q)===turnKey(t)))s.guidedAnswers.push({key:q.key,date,signature:signature(q),amount:q.entered,note,answeredAt:new Date().toISOString()});
 r.signature=couponSignature(s,date);const st=couponStatus(s,date);r.verified=!paymentQuestions(s,date).length&&st.allocationComplete&&withinTolerance(st.remaining);
 return s;
}

// v127: un cobro que entró con diferencia contra su ticket (ej.: ticket de $ 10.107, entró $ 10.100). La diferencia va al saldo
// de la cajera del turno (de menos = faltante, de más = sobrante) y queda en sus observaciones. Se anota una sola vez por ticket.
// real = lo que entró por ese medio en el turno: la declaración nunca baja de eso (ni sube de eso), así no se descuenta dos veces.
export const ticketDifferenceKey=(date,turn,ticket,medio)=>[date,turnKey(turn),ticket,medio].join('|');
export function applyTicketDifference(original,{date,turn,medio,dif,real,ticket,hora,importe,importeTicket,note}){
 const field=medio==='Cuenta DNI'?'cuentaDni':medio==='Mercado Pago'?'mercadoPago':null;
 if(!field||!Number.isSafeInteger(dif)||!dif)throw Error('Diferencia no válida.');
 const s=structuredClone(original),key=ticketDifferenceKey(date,turn,ticket,medio);s.ticketDifferences??=[];
 if(s.ticketDifferences.some(x=>x.key===key))return s;
 const r=s.couponReviews.find(r=>r.date===date),a=r&&r.allocations&&r.allocations.find(a=>turnKey(a)===turnKey(turn));
 if(!a)throw Error('Ese turno no tiene declaración.');
 const t=allTurns(s,date).find(t=>turnKey(t)===turnKey(turn));if(!t)throw Error('Los datos cambiaron.');
 const antes=a[field]||0,despues=dif<0?(antes>real?Math.max(real,antes+dif):antes):(antes<real?Math.min(real,antes+dif):antes);
 if(despues!==antes){
  a[field]=despues;
  const after=Math.max(0,t.digital+(despues-antes));
  if(after!==t.digital)addClosingCorrection(s,{date,branch:t.branch,box:t.box,batch:t.batch,field:'digital',after,note});
  for(const k of ['mercadoPago','cuentaDni','other'])r[k]=r.allocations.reduce((n,x)=>n+(x[k]||0),0);
  const wasVerified=r.verified;r.signature=couponSignature(s,date);const st=couponStatus(s,date);r.verified=!!wasVerified&&st.allocationComplete&&withinTolerance(st.remaining);
 }
 const who=assign(s,t,'close');
 s.ticketDifferences.push({key,date,branch:t.branch,box:t.box,batch:t.batch,cashierId:who.id||'',cashier:who.name||'',medio,ticket,hora:hora||'',importe,importeTicket,dif,ajuste:despues-antes,note,createdAt:new Date().toISOString()});
 return s;
}

// v128: lo declarado tiene que tener un aval. Mercado Pago y Cuenta DNI se validan con lo que entró; "Otros" no tiene con qué
// validarse, así que no se cuenta como cobro. Si coincide con un gasto del día (por ejemplo, el gasto se pagó con la caja 3 y
// la cajera lo declaró como "Otros" en la caja 1), se dice cuál es. Queda como error de carga de la cajera. Una sola vez por turno.
export const OTROS_SIN_AVAL='Otros sin aval: ';
export const otherCheckKey=(date,turn)=>[date,turnKey(turn)].join('|');
export function applyOtherWithoutBacking(original,{date,turn,note}){
 const s=structuredClone(original),key=otherCheckKey(date,turn);s.otherChecks??=[];
 if(s.otherChecks.some(x=>x.key===key))return s;
 const r=s.couponReviews.find(r=>r.date===date),a=r&&r.allocations&&r.allocations.find(a=>turnKey(a)===turnKey(turn));
 if(!a||!(a.other>0))throw Error('Ese turno no tiene "Otros" declarados.');
 const t=allTurns(s,date).find(t=>turnKey(t)===turnKey(turn));if(!t)throw Error('Los datos cambiaron.');
 const otro=a.other,included=(s.failedPayments||[]).filter(f=>f.date===date&&turnKey(f)===turnKey(t)&&f.includedInCoupons).reduce((n,f)=>n+f.amount,0);
 const total=a.mercadoPago+a.cuentaDni+otro+(a.pendingOrders||0)+included;
 a.other=0;
 // Si los cupones del cierre incluían ese importe, se sacan también (si no, ya estaban sin él).
 if(Math.abs(t.digital-total)<=100&&t.digital-otro>=0)addClosingCorrection(s,{date,branch:t.branch,box:t.box,batch:t.batch,field:'digital',after:t.digital-otro,note:OTROS_SIN_AVAL+note});
 for(const k of ['mercadoPago','cuentaDni','other'])r[k]=r.allocations.reduce((n,x)=>n+(x[k]||0),0);
 const wasVerified=r.verified;r.signature=couponSignature(s,date);const st=couponStatus(s,date);r.verified=!!wasVerified&&st.allocationComplete&&withinTolerance(st.remaining);
 const who=assign(s,t,'close');
 s.otherChecks.push({key,date,branch:t.branch,box:t.box,batch:t.batch,cashierId:who.id||'',cashier:who.name||'',amount:otro,ajuste:-otro,note,createdAt:new Date().toISOString()});
 return s;
}
