import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('the command wall contains neither a Claude composer nor sample trades',async()=>{
  const source=await readFile(new URL('../public/office-command-wall.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/mountOfficePrompt|clipboard|textarea|claude\.ai\/code|다음 단계|유지된 가설|method:\s*['"]POST/);
  assert.match(source,/if\(local\)void readLive\(\)/);
  assert.match(source,/readOfficeSnapshot/);
  assert.match(source,/연결된 작업 신호가 없습니다/);
});
