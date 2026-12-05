const http=require('http');
const {spawn}=require('child_process');
const path=require('path');
const url='http://127.0.0.1:3000/';
let launched=false,opened=false;
function openApp(){
 if(opened)return;opened=true;
 if(process.platform==='win32'){
  const browser=spawn('cmd.exe',['/c','start','',url],{stdio:'ignore',windowsHide:true,detached:true});
  browser.unref();
 }
}
function probeExisting(){
 const request=http.get({hostname:'127.0.0.1',port:3000,path:'/api/me',timeout:1200},response=>{
  response.resume();
  if(response.statusCode===200||response.statusCode===401){console.log('SmartAI backend already running at '+url);openApp();return}
  startBackend();
 });
 request.on('timeout',()=>{request.destroy();startBackend()});
 request.on('error',startBackend);
}
function startBackend(){
 if(launched)return;launched=true;
 const child=spawn(process.execPath,[path.join(__dirname,'server.js')],{cwd:__dirname,stdio:'inherit',env:process.env});
 child.on('error',error=>{console.error('Could not start SmartAI backend:',error.message);process.exitCode=1});
 child.on('exit',code=>process.exit(code??0));
 const timer=setInterval(()=>{
  const request=http.get({hostname:'127.0.0.1',port:3000,path:'/api/me',timeout:1000},response=>{
   response.resume();
   if(response.statusCode===200||response.statusCode===401){clearInterval(timer);openApp()}
  });
  request.on('error',()=>{});
 },300);
 setTimeout(()=>{clearInterval(timer);if(!opened)console.error('SmartAI did not respond on port 3000. Check the server error above.')},15000).unref();
}
probeExisting();
