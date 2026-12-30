import test from 'node:test';
import assert from 'node:assert/strict';
import {compareVolume} from '../lib/volume.js';
import {strategyFacts} from '../lib/strategy-data.js';
const sample=(day,v)=>({t:`2026-11-${day}T14:30:00Z`,v});
test('same-day duplicate volume cannot manufacture a third independent session',()=>{
  assert.equal(compareVolume([sample('23',100),sample('24',100),sample('24',100),sample('25',150)]),null);
  assert.equal(compareVolume([sample('23',100),sample('24',100),sample('24',900),sample('25',100),sample('26',150)]),null);
  assert.deepEqual(compareVolume([sample('23',100),sample('24',100),sample('24',100),sample('25',100),sample('26',150)]),
    {scope:'Alpaca IEX',slot:'09:30',samples:3,percent:50});
});
test('invalid latest or contradictory current-slot volume is not reported as a measurement',()=>{
  const history=[sample('23',100),sample('24',100),sample('25',100)];
  assert.equal(compareVolume([...history,sample('26',150),sample('26',160)]),null);
  assert.equal(compareVolume([...history,{t:'2026-11-31T14:30:00Z',v:150}]),null);
  assert.equal(compareVolume([...history,{t:'bad',v:150}]),null);
});
test('daily research excludes conflicting duplicate sessions and invalid calendar dates',()=>{
  const bar=(t,c)=>({t,o:100,h:120,l:90,c,v:1000});
  const rows=[...Array.from({length:12},(_,i)=>bar(`2026-11-${String(i+9).padStart(2,'0')}T14:30:00Z`,100+i)),
    bar('2026-11-16T14:30:00.000Z',120),bar('2026-11-13T14:30:00.000Z',104),
    bar('2026-11-31T14:30:00Z',110)];
  const [facts]=strategyFacts({AAPL:rows},['AAPL'],new Date('2026-12-02T16:00:00Z'));
  assert.equal(facts.sessions,11);assert.equal(facts.daily.some(x=>x.date==='2026-11-16'||x.date==='2026-12-01'),false);
  assert.equal(facts.ema10,null,'EMA must not pretend known-conflicting evidence is complete');
  assert.equal(facts.weekly.some(x=>x.date==='2026-11-16'),false);
});
