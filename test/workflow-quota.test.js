import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('legacy and maintenance model workflows are manual and cannot bypass local caps via a schedule',async()=>{
  for (const file of ['claude-review.yml','market-scan.yml']){
    const value=await readFile(new URL('../.github/workflows/'+file,import.meta.url),'utf8');
    assert.match(value,/\n  workflow_dispatch:/);
    assert.doesNotMatch(value,/^\s+(schedule|cron):/m);
    assert.match(value,/github\.event_name == 'workflow_dispatch'/);
  }
});
