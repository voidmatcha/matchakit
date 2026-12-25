import test from 'node:test';
import assert from 'node:assert/strict';
import { projectWheelScroll } from '../../packages/motion-fit/dist/module/index.js';

const rule = { wheelMultiplier: 1.25, roundTarget: true, lerp: Math.log(2) / 0.06 };
const state = { startPx: 0, targetPx: 0, limitPx: 100, deltaY: 3, previousMs: 10 };
test('an unchanged controller clock holds state, without deleting a display sample', () => {
  const r = projectWheelScroll([10,11,11,12], state, rule);
  assert.equal(r.targetPx, 4);
  assert.deepEqual(r.positions, [0,2,2,3]);
  assert.equal(r.acceptanceEligible, false);
  assert.ok(Object.isFrozen(r.positions));
  assert.deepEqual(projectWheelScroll([11], state, {...rule,roundTarget:false}).positions, [1.875]);
  assert.equal(projectWheelScroll([11], {...state, deltaY: -3, startPx: 19, targetPx: 2}, rule).targetPx, 0);
  assert.equal(projectWheelScroll([11], {...state, startPx: 6, targetPx: 12, limitPx: 13.5}, rule).targetPx, 13.5);
});
test('duration uses independent easing samples and elapsed time, including repeated ticks', () => {
  const curve = {wheelMultiplier: 1, roundTarget:false, durationMs: 100, samples: [0,0.25,1]};
  const r = projectWheelScroll([10,35,60,60,85,110,200], {...state,deltaY:40}, curve);
  assert.deepEqual(r.positions.map(Math.round), [0,5,10,10,25,40,40]);
  const progress = (0.025 + 0.025 + 0.025) / 0.1;
  assert.equal(r.positions[4], 40 * (0.25 + (progress - 0.5) * 1.5));
  assert.deepEqual(projectWheelScroll([10,10],state,rule).positions,[0,0]);
});
test('invalid clocks, incomplete rules, ambiguous pending input and reference values cannot enter a projection', () => {
  for(const times of [[],[11,,13],[NaN],[11,9],[9],[null],[Infinity],Array(4097).fill(10)])
    assert.throws(()=>projectWheelScroll(times,state,rule));
  for(const v of [{deltaY:0},{startPx:NaN},{limitPx:-1},{previousMs:null},{targetPx:4,deltaY:0.01},{positions:[]}])
    assert.throws(()=>projectWheelScroll([11],{...state,...v},rule));
  for(const v of [{lerp:0},{lerp:'1'},{roundTarget:0},{wheelMultiplier:Infinity},{samples:[0,1]},{durationMs:1}])
    assert.throws(()=>projectWheelScroll([11],state,{...rule,...v}));
  for(const samples of [[1],[0,,1],[0,Infinity],Array(4098).fill(0)])
    assert.throws(()=>projectWheelScroll([11],state,{wheelMultiplier:1,roundTarget:false,durationMs:1,samples}));
});
test('a left limit stays observable when the accumulated clock falls just short of one second', () => {
  const times = Array.from({length: 11}, (_,i)=>(i+1)*100);
  const curve = {wheelMultiplier:1,roundTarget:false,durationMs:1000,samples:[0,0.999]};
  const r = projectWheelScroll(times,{...state,limitPx:1000,deltaY:1000,previousMs:0},curve);
  assert.deepEqual(r.positions.slice(-2).map(Math.round),[999,1000]);
});
test('a dense exponential keeps the correct side of a pixel boundary, requiring every knot', () => {
  const samples = Array.from({length: 1025}, (_, i) => 1 - 2 ** (-10 * i / 1024));
  const curve = {wheelMultiplier: 1.6, roundTarget: false, durationMs: 1400, samples};
  const input = {...state, limitPx: 2000, deltaY: 720, previousMs: 0};
  const run = () => projectWheelScroll([99.9], input, curve).positions[0];
  assert.equal(Math.round(run()), 450);
  samples[900] += 0.00001;
  assert.equal(Math.round(run()), 449);
});
test('a capped exponential with a positive intercept preserves reverse rounding and its early plateau', () => {
  const samples = Array.from({length: 1025}, (_, i) => Math.min(1, 1.001 - 2 ** (-10 * i / 1024)));
  const curve = {wheelMultiplier: 1, roundTarget: false, durationMs: 600, samples};
  const input = {startPx: 611, targetPx: 611, limitPx: 2000, deltaY: -611, previousMs: 0};
  const run = () => projectWheelScroll([36, 599, 600], input, curve).positions;
  assert.deepEqual(run().map(Math.round), [402, 0, 0]);
  samples[900] -= 0.000001;
  assert.equal(Math.round(run()[0]), 403);
});
