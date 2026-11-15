
export type GmailSecret = { email: string; appPassword: string };

function clean(value:string,max=10000){return String(value||'').replace(/[\r\n\0]/g,' ').slice(0,max);}
function b64(value:string){return btoa(unescape(encodeURIComponent(value)));}
function parseSecret(raw:string):GmailSecret|null{
 try{const v=JSON.parse(raw);const email=String(v.email||'').trim().toLowerCase();const appPassword=String(v.appPassword||v.app_password||'').replace(/\s/g,'');if(!/^\S+@gmail\.com$/.test(email)||!/^[a-z]{4}(?:\s?[a-z]{4}){3}$/i.test(appPassword))return null;return{email,appPassword};}catch{return null;}
}
export async function sendGmailSmtp(raw:string,input:{to:string;subject:string;text:string;replyTo?:string}):Promise<{ok:boolean;message:string}>{
 const account=parseSecret(raw);const to=clean(input.to,180).trim().toLowerCase();
 if(!account||!/^\S+@\S+\.\S+$/.test(to))return{ok:false,message:'Gmail account credentials or recipient are invalid.'};
 let socket:any,reader:ReadableStreamDefaultReader<Uint8Array>|undefined,writer:WritableStreamDefaultWriter<Uint8Array>|undefined;
 const decoder=new TextDecoder();let buffer='';
 const readReply=async()=>{for(let i=0;i<100;i++){while(!buffer.includes('\n')){const part=await reader!.read();if(part.done)throw new Error('SMTP connection closed.');buffer+=decoder.decode(part.value,{stream:true});if(buffer.length>16000)throw new Error('SMTP response too large.');}const p=buffer.indexOf('\n');const line=buffer.slice(0,p).replace(/\r$/,'');buffer=buffer.slice(p+1);if(/^\d{3} /.test(line))return line;if(!/^\d{3}-/.test(line))throw new Error('Unexpected SMTP response.');}throw new Error('SMTP response incomplete.');};
 const command=async(line:string,expected:number[])=>{await writer!.write(new TextEncoder().encode(line+'\r\n'));const reply=await readReply();const code=Number(reply.slice(0,3));if(!expected.includes(code))throw new Error('Gmail SMTP rejected a command ('+code+').');return reply;};
 try{
  const {connect}=await import('cloudflare:sockets');
  socket=connect({hostname:'smtp.gmail.com',port:465},{secureTransport:'on'});
  reader=socket.readable.getReader();writer=socket.writable.getWriter();
  let greet=await readReply();if(!greet.startsWith('220'))throw new Error('Gmail SMTP service unavailable.');
  await command('EHLO nexusweb.local',[250]);
  await command('AUTH LOGIN',[334]);
  await command(b64(account.email),[334]);
  await command(b64(account.appPassword),[235]);
  await command('MAIL FROM:<'+account.email+'>',[250]);
  await command('RCPT TO:<'+to+'>',[250,251]);
  await command('DATA',[354]);
  const subject=clean(input.subject,180).replace(/[\r\n]/g,' ');
  const body=clean(input.text,10000).replace(/\r?\n/g,'\r\n').replace(/(^|\r\n)\./g,'$1..');
  const headers=['From: '+account.email,'To: '+to,'Subject: '+subject,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: 8bit'];
  if(input.replyTo&&/^\S+@\S+\.\S+$/.test(input.replyTo))headers.push('Reply-To: '+clean(input.replyTo,180));
  await writer!.write(new TextEncoder().encode(headers.join('\r\n')+'\r\n\r\n'+body+'\r\n.\r\n'));
  const sent=await readReply();if(!sent.startsWith('250'))throw new Error('Gmail did not accept the email.');
  await command('QUIT',[221]);
  return{ok:true,message:'Email accepted by Gmail.'};
 }catch(error:any){return{ok:false,message:String(error?.message||'Gmail SMTP request failed.').slice(0,220)};}
 finally{try{reader?.releaseLock();}catch{}try{writer?.releaseLock();}catch{}try{socket?.close();}catch{}}
}
export async function verifyGmailSmtp(raw:string){const account=parseSecret(raw);if(!account)return{ok:false,message:'Enter a valid Gmail address and 16-character Google App Password.'};const result=await sendGmailSmtp(raw,{to:account.email,subject:'NexusWeb email connection test',text:'Your Gmail connection is working. This is a test message.'});return result;}
