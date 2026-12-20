import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
const plugin=vm.runInNewContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+'\nglobalThis.meloxPlugin');
test('YouTube edit plans retain exact membership and distinguish move-to-end from missing member',async()=>{
  const playlist='PL_2026',song='a_b-cdefghi';
  const plan=await plugin.libraryMutation({action:'remove',playlist,song,member:'duplicate-B'});
  assert.deepEqual(JSON.parse(plan.payload),{playlist,song,member:'duplicate-B'});
  const move=await plugin.libraryMutation({action:'move',playlist,member:'duplicate-B'});
  assert.deepEqual(JSON.parse(move.payload),{playlist,member:'duplicate-B'});
  for(const input of [{action:'move',playlist,member:'x',successor:'x'},{action:'remove',playlist,song},
    {action:'delete',playlist:'LM'},{action:'rename',playlist:'VLLM',name:'Test'}]) await assert.rejects(plugin.libraryMutation(input));
});
