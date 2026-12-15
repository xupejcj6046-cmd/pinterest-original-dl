const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function fixture(){
  const store={'dl:7':{pinId:'123',key:'one',tracked:true,url:'https://i.pinimg.com/originals/a.jpg'},
    'pin:123':{files:{one:{file:'a.jpg',size:'originals',downloadId:7}},complete:false},
    'src:123':{files:[],source:'keep'}, recent:[],total:0};
  let changed;
  const chrome={storage:{local:{
    get:async k=>structuredClone(Object.fromEntries((Array.isArray(k)?k:[k]).map(v=>[v,store[v]]))),
    set:async o=>Object.assign(store,structuredClone(o)),remove:async k=>{delete store[k]}}},
    runtime:{onMessage:{addListener(){}}},downloads:{onChanged:{addListener:f=>{changed=f}},
    search:async()=>[{id:7,state:'complete',filename:'C:/demo/a (1).jpg'}]}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../background.js'),'utf8'),{chrome,PDL:require('../lib.js'),importScripts(){}});
  return {store,chrome,fire:state=>changed({id:7,state:{current:state}})};
}
test('逾時後完成要同步實際名稱與路徑',async()=>{
  const {store,fire}=fixture();await fire('complete');await fire('complete');
  assert.equal(store['pin:123'].files.one.file,'a (1).jpg');
  assert.equal(store['src:123'].files[0].path,'C:/demo/a (1).jpg');
  assert.equal(store['src:123'].source,'keep');
  assert.equal(store.recent[0].file,'a (1).jpg');
  assert.equal(store.total,1);
  assert.equal(store['dl:7'],undefined);
});
test('逾時後中斷只移除對應的紀錄',async()=>{
  const {store,fire}=fixture();
  store['src:123'].files.unshift({file:'a.jpg',path:'old/a.jpg'});
  await fire('interrupted');await fire('interrupted');
  assert.equal(store.total,0);
  assert.equal(store['src:123'].files[0].path,'old/a.jpg');
  assert.equal(store['pin:123'],undefined);
});
test('過期的事件不能刪除較新紀錄',async()=>{
  const {store,fire}=fixture();
  store['pin:123'].files.one.downloadId=8;
  store.total=1;
  await fire('interrupted');
  assert.equal(store['pin:123'].files.one.downloadId,8);
  assert.equal(store.total,1);
});
test('舊版已計入總數的逾時下載中斷，只扣回一次',async()=>{
  const {store,fire}=fixture();
  delete store['dl:7'].tracked;
  delete store['pin:123'].files.one.downloadId;
  store.total=3;
  await fire('interrupted');await fire('interrupted');
  assert.equal(store.total,2);
});
test('一時查不到實際路徑，保留待核對紀錄',async()=>{
  const {store,fire,chrome}=fixture();
  chrome.downloads.search=async()=>[];
  await fire('complete');
  assert.equal(store.total,0);
  assert.ok(store['dl:7']);
});
test('實際走過等待逾時，重按不重送，漏掉事件後從瀏覽器紀錄復原',async()=>{
  let msg,downloads=0,finished=false;
  const data={};
  const chrome={runtime:{onMessage:{addListener:f=>{msg=f}}},storage:{local:{
    get:async k=>structuredClone(Object.fromEntries((Array.isArray(k)?k:[k]).filter(v=>v in data).map(v=>[v,data[v]]))),
    set:async v=>Object.assign(data,structuredClone(v)),remove:async k=>{delete data[k]}
  }},downloads:{onChanged:{addListener(){},removeListener(){}},
    download:async()=>++downloads,
    search:async()=>[{id:1,state:finished?'complete':'in_progress',filename:'C:/demo/sample (1).jpg'}]}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../background.js'),'utf8'),{
    chrome,PDL:require('../lib.js'),importScripts(){},AbortController,clearTimeout,
    setTimeout:(fn,ms)=>setTimeout(fn,ms===60000?1:ms),
    fetch:async()=>({ok:true,status:200,headers:{get:()=> 'image/jpeg'}})
  });
  const press=()=>new Promise(resolve=>msg({type:'pdl-save',pinId:'321',complete:true,
    images:[{imgUrl:'https://i.pinimg.com/736x/aa/bb/cc/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg'}]},
    {tab:{},url:'https://www.pinterest.com/pin/321/'},resolve));
  assert.equal((await press()).status,'pending');
  assert.equal((await press()).status,'pending');
  assert.equal(data.total,undefined);
  assert.equal(data['src:321'],undefined);
  finished=true;
  assert.equal((await press()).status,'dup');
  assert.equal(data.total,1);
  assert.equal(data['src:321'].files[0].file,'sample (1).jpg');
  assert.equal(downloads,1);
});
