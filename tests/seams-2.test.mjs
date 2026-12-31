// 迁移前后连着用。只接全新临时目录，向量只用计数桩。
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpDir,safeRemove} from './_safety.mjs'
import * as exp from '../packages/core/lib/self-experience.js'
import {searchMemory} from '../packages/core/lib/memory-search.js'
import {createMeaningSearch} from '../packages/core/lib/search-by-meaning.js'
import {refreshVectors} from '../packages/core/lib/refresh-vectors.js'
import {internals} from '../packages/core/lib/consistent-read.js'
import {buildRow} from '../packages/core/lib/seal-events.js'
import {insertEvent} from '../packages/core/lib/sqlite-store.js'
import {buildTools} from '../packages/core/bin/mcp.mjs'
import {exportArchive,importArchive} from '../packages/core/lib/archive.js'
import {DB_FILE,RECORDS_FILE,SOURCE_FILES} from '../packages/core/lib/sqlite-store.js'
import {MIGRATED_SOURCES} from '../packages/core/lib/file-version.js'

const sqlite=process.getBuiltinModule?.('node:sqlite')
const sq=(name,fn)=>test(name,{skip:!sqlite},fn)
const migrate=fileURLToPath(new URL('../tools/migrate-storage.mjs',import.meta.url))
const opts={allows:()=>true}
test('迁移前后复核覆盖同一份源文件清单',()=>assert.deepEqual(MIGRATED_SOURCES,SOURCE_FILES))
function fresh(t){
  const dir=tmpDir('then-seams-')
  t.after(()=>safeRemove(dir))
  return dir
}
function seed(t){
  const dir=fresh(t)
  const a=exp.addExperience(dir,{text:'薄荷书签夹在旧画册里。'})
  const ref=exp.addExperience(dir,{text:'丁香花园画的是隔壁那一页。',refs:[a.id]})
  const before=searchMemory(dir,'薄荷书签',opts)
  execFileSync(process.execPath,[migrate,dir,'--write'],{stdio:'pipe'})
  return {dir,a,ref,before}
}
sq('迁移前后，默认写入、按字面搜、显式库过期、封存及出处一起核',async t=>{
  const {dir,a,before}=seed(t)
  const tools=buildTools({data:dir,mem:dir,lang:'zh',profile:'full',owner:true})
  const tool=name=>tools.find(x=>x.name===name)
  const first=searchMemory(dir,'薄荷书签',opts)
  assert.deepEqual(first.items,before.items)
  assert.deepEqual(first.vectors,{used:false,reason:'sqlite'})
  assert.equal(first.storage.relation,'equal')
  assert.equal(tool('memory_write').run({text:'丁香书签放在梨木盒里。'}).ok,true)
  assert.throws(()=>exp.loadAll(dir,{backend:'sqlite'}),{code:'STORAGE_STALE'})
  const m=await tool('memory_search').run({query:'丁香书签'})
  assert.match(m.text,/梨木盒/)
  assert.equal(m.storage.relation,'store-prefix')
  assert.equal(m.vectors.reason,'sqlite')
  assert.match(tool('memory_recall').description,/memory_search/)
  assert.ok(!buildTools({data:dir,mem:dir,profile:'compact'}).some(t=>t.name==='memory_search'))
  const written=exp.loadAll(dir).find(r=>r.then.text.includes('梨木盒'))
  assert.ok(written && m.text.includes(written.id))
  const when=written.at
  assert.equal(exp.reviseExperience(dir,{id:written.id,thought:'以后改放红珊瑚匣子。'}).ok,true)
  assert.match(searchMemory(dir,'红珊瑚匣子',opts).text,/红珊瑚匣子/)
  assert.equal(exp.setSealed(dir,{id:a.id}).ok,true)
  assert.doesNotMatch(searchMemory(dir,'薄荷书签',opts).text,/薄荷书签|旧画册/)
  assert.doesNotMatch(searchMemory(dir,'丁香花园',opts).text,/隔壁那一页/)
  assert.doesNotMatch(searchMemory(dir,'丁香书签',{allows:()=>false}).text,/梨木盒/)
  assert.match(searchMemory(dir,'丁香书签',opts).text,/梨木盒/)
  for(const library of [dir,restore(t,dir)]){
    assert.doesNotMatch(searchMemory(library,'薄荷书签',{...opts,asOf:when}).text,/薄荷书签|旧画册/)
    assert.doesNotMatch(searchMemory(library,'丁香花园',{...opts,asOf:when}).text,/隔壁那一页/)
    const after=searchMemory(library,'红珊瑚匣子',opts)
    assert.ok(after.text.includes(written.id)&&after.text.includes('红珊瑚匣子'))
    assert.equal(after.storage.relation,'store-prefix')
  }
})
function restore(t,dir){
  const archive=exportArchive(dir,fresh(t))
  const dest=path.join(fresh(t),'restored')
  importArchive(archive.dir,dir,{into:dest})
  return dest
}
sq('迁完另存再恢复，内容一致时默认与重签后的显式读取都能找到原编号',t=>{
  const {dir,a}=seed(t)
  const copy=restore(t,dir)
  const found=searchMemory(copy,'薄荷书签',opts)
  assert.ok(found.text.includes(a.id))
  assert.equal(found.storage.relation,'equal')
  assert.ok(exp.loadAll(copy,{backend:'sqlite'}).some(r=>r.id===a.id))
})
sq('同一个目录的搜索器在迁移后不问向量服务，也不读取传入向量',async t=>{
  const dir=fresh(t)
  let calls=0
  const search=createMeaningSearch(dir,{embed:async()=>{calls++;return [[1,0]]},embedKind:'fixture'})
  exp.addExperience(dir,{text:'蓝色海边灯塔。'})
  execFileSync(process.execPath,[migrate,dir,'--write'],{stdio:'pipe'})
  for(const r of [await search('海边灯塔',opts),searchMemory(dir,'海边灯塔',{...opts,vector:[1,0],embedKind:'fixture'})]){
    assert.match(r.text,/海边灯塔/)
    assert.deepEqual(r.vectors,{used:false,reason:'sqlite'})
  }
  assert.equal(calls,0)
})
sq('向量调用过程中才迁移，后续不重试或写回',async t=>{
  for(const mode of ['query','cache']){
    const dir=fresh(t),calls=[]
    exp.addExperience(dir,{text:'灯塔旁边有木船。'})
    const embed=async texts=>{
      calls.push(texts)
      if(calls.length===1)execFileSync(process.execPath,[migrate,dir,'--write'],{stdio:'pipe'})
      if(mode==='query')throw Object.assign(new Error('fixture'),{code:'ECONNRESET'})
      return texts.map(()=>[1,0])
    }
    const cfg={embed,embedKind:'local-fixture'}
    if(mode==='query'){
      const result=await createMeaningSearch(dir,cfg)('灯塔',opts)
      assert.equal(result.vectors.reason,'sqlite')
      assert.match(result.text,/木船/)
    }else await assert.rejects(refreshVectors(dir,cfg),{code:'SEARCH_BACKEND_UNSUPPORTED'})
    assert.equal(calls.length,1)
    assert.ok(!fs.existsSync(path.join(dir,'meaning-vectors.v1.jsonl')))
  }
})
sq('读取末尾只有 WAL 多出封存，作废旧结果，重新核对',t=>{
  const {dir,a}=seed(t)
  const db=new sqlite.DatabaseSync(path.join(dir,DB_FILE))
  const prior=internals.beforeVerify
  let changed=false
  try{
    db.exec('PRAGMA journal_mode=WAL')
    internals.beforeVerify=d=>{
      if(changed||d!==dir)return
      changed=true
      insertEvent(db,'seal',buildRow({id:a.id,action:'seal'}))
    }
    assert.throws(()=>exp.loadAll(dir),{code:'STORAGE_SEAL_DIVERGED'})
    assert.ok(changed)
  }finally{internals.beforeVerify=prior;db.close()}
})
sq('仅余库文件时默认读、召回和搜索都不报空结果',t=>{
  const {dir}=seed(t),copy=fresh(t)
  fs.copyFileSync(path.join(dir,DB_FILE),path.join(copy,DB_FILE))
  function missing(error) {
    assert.equal(error.missing,2)
    assert.match(error.message,/漏拷.*截断.*另存.*memory\.sqlite.*-wal.*-shm/)
    assert.ok(!error.message.includes(copy) && !error.message.includes('薄荷'))
    return true
  }
  assert.throws(()=>exp.loadAll(copy),missing)
  assert.throws(()=>searchMemory(copy,'薄荷书签',opts),missing)
  const tool=buildTools({data:copy,mem:copy,lang:'zh',profile:'full',owner:true}).find(t=>t.name==='memory_search')
  assert.throws(()=>tool.run({query:'薄荷书签'}),missing)
  assert.throws(()=>exp.recall(copy,'薄荷书签'),{code:'STORAGE_SOURCE_DIVERGED'})
  assert.throws(()=>searchMemory(copy,'薄荷书签',opts),{code:'SEARCH_STORE_UNREADABLE'})
})
sq('先暖读，同长改字和换序以原件为准，缺行仍然拒读',t=>{
  const {dir,a}=seed(t),file=path.join(dir,RECORDS_FILE)
  const initial=fs.readFileSync(file,'utf8')
  assert.equal(exp.loadAll(dir).length,2)
  for(const replaced of [initial.replace('薄荷','柠檬'),initial.trimEnd().split('\n').reverse().join('\n')+'\n']){
    fs.writeFileSync(file,replaced)
    const rows=exp.loadAll(dir)
    const query=replaced.includes('柠檬')?'柠檬书签':'薄荷书签'
    assert.ok(rows.find(r=>r.id===a.id).then.text.includes(query))
    const found=searchMemory(dir,query,opts)
    assert.equal(found.storage.relation,'differs')
    assert.ok(found.text.includes(query))
    assert.throws(()=>exp.loadAll(dir,{backend:'sqlite'}),{code:'STORAGE_STALE'})
  }
  const [head,tail]=initial.trimEnd().split('\n')
  for(const replaced of [head+'\n',tail+'\n',tail+'\n'+tail+'\n']){
    fs.writeFileSync(file,replaced)
    assert.throws(()=>exp.loadAll(dir),{code:'STORAGE_SOURCE_DIVERGED'})
    assert.throws(()=>searchMemory(dir,'薄荷书签',opts),{code:'SEARCH_STORE_UNREADABLE'})
    fs.writeFileSync(file,initial)
    assert.equal(exp.loadAll(dir).length,2)
  }
  assert.equal(exp.reviseExperience(dir,{id:a.id,thought:'后来看见蓝莓书签。'},{backend:'sqlite'}).code,'STORAGE_STALE')
})
sq('迁移后指定双写，后记命中。移除原件后拒绝仅存在于库的事件',t=>{
  const {dir,a}=seed(t)
  assert.equal(exp.reviseExperience(dir,{id:a.id,thought:'后来看见蓝莓书签。'},{backend:'sqlite'}).ok,true)
  assert.match(searchMemory(dir,'蓝莓书签',opts).text,/蓝莓书签/)
  fs.writeFileSync(path.join(dir,'later-events.jsonl'),'')
  assert.throws(()=>exp.loadAll(dir),{code:'STORAGE_SOURCE_DIVERGED'})
})

sq('已撤回的经历和关联后记不算丢，撤回凭据改变立即重核',t=>{
  const {dir,a,ref}=seed(t)
  assert.ok(exp.reviseExperience(dir,{id:a.id,thought:'风车改期'},{backend:'sqlite'}).ok)
  const file=path.join(dir,RECORDS_FILE), tomb=path.join(dir,'tombstones.jsonl')
  const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line))
  fs.writeFileSync(file,JSON.stringify(rows.find(r=>r.id===ref.id))+'\n')
  fs.writeFileSync(path.join(dir,'later-events.jsonl'),'')
  const mark={v:1,id:'former-paper',ids:['former-paper',a.id],at:'2025-06-01T00:00:00Z',hash:'a'.repeat(64),reason:'测试',actor:'self'}
  fs.writeFileSync(tomb,JSON.stringify(mark)+'\n')
  assert.deepEqual(exp.loadAll(dir).map(r=>r.id),[ref.id])
  assert.equal(searchMemory(dir,'丁香',opts).storage.relation,'differs')
  fs.writeFileSync(tomb,'')
  assert.throws(()=>exp.loadAll(dir),{code:'STORAGE_SOURCE_DIVERGED',missing:2})
})

for (const kind of ['inline','alias']) sq('同号改字不能丢掉封存保护 '+kind,t=>{
  const dir=fresh(t)
  const row=exp.addExperience(dir,{text:'蓝鲸风车'})
  const file=path.join(dir,RECORDS_FILE)
  const prior=kind==='inline'?{...row,sealed:true}:{...row,formerId:'old-paper'}
  fs.writeFileSync(file,JSON.stringify(prior)+'\n')
  if(kind==='alias') fs.writeFileSync(path.join(dir,'seal-events.jsonl'),JSON.stringify(buildRow({id:'old-paper',action:'seal'}))+'\n')
  execFileSync(process.execPath,[migrate,dir,'--write'],{stdio:'pipe'})
  assert.deepEqual(exp.loadAll(dir),[])
  fs.writeFileSync(file,JSON.stringify(row)+'\n')
  assert.throws(()=>exp.loadAll(dir),{code:'STORAGE_SEAL_DIVERGED'})
})

sq('同一经历的两笔后记分开计数，换序和改字可读，拿另一笔补位不行',t=>{
  const {dir,a}=seed(t)
  for(const thought of ['风车改期','展览取消']){
    assert.ok(exp.reviseExperience(dir,{id:a.id,thought},{backend:'sqlite'}).ok)
  }
  const file=path.join(dir,'later-events.jsonl')
  const [a1,a2]=fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line))
  fs.writeFileSync(file,[a2,{...a1,thought:'明日改期'}].map(row=>JSON.stringify(row)).join('\n')+'\n')
  assert.equal(searchMemory(dir,'明日改期',opts).storage.relation,'differs')
  fs.writeFileSync(file,JSON.stringify({...a2,at:'2099-02-02T00:00:00Z'})+'\n'+JSON.stringify(a2)+'\n')
  assert.throws(()=>exp.loadAll(dir),{code:'STORAGE_SOURCE_DIVERGED',missing:1})
})
