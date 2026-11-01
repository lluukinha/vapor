const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readSDLGamepad, sdlLibraryCandidates } = require('../dist-electron/util/sdl-input');
const { NativeInput } = require('../dist-electron/util/native-input');

test('native SDL buttons keep B, Y and Start distinct before keyboard translation', () => {
  for (const [sdlButton, standardButton] of [[0,0], [1,1], [3,3], [6,9], [4,8], [9,4], [10,5]]) {
    const api = { button: (_pad, i) => i === sdlButton, axis: () => 0,
      name: () => 'Steam Controller', vendor: () => 0x28de, product: () => 0x1304 };
    const pad = readSDLGamepad(api, {}, 42);
    assert.equal(pad.buttons[standardButton], 1);
    assert.equal(pad.buttons.filter(Boolean).length, 1);
    assert.equal(pad.product, 0x1304);
  }
});

test('SDL sticks and independent analog triggers use normalized standard axes/buttons', () => {
  const values = [-32768,32767,0,0,16384,32767];
  const pad = readSDLGamepad({ button: () => false, axis: (_pad,i) => values[i], name: () => 'Pad', vendor: () => 1, product: () => 2 }, {}, 1);
  assert.deepEqual(pad.axes, [-1,1,0,0]);
  assert.ok(pad.buttons[6] > 0.5 && pad.buttons[6] < 0.51);
  assert.equal(pad.buttons[7], 1);
});

test('packaged native input uses only its bundled SDL library', () => {
  const candidates = sdlLibraryCandidates('/tmp/resources', true);
  assert.equal(candidates.length, 1);
  assert.ok(candidates[0].includes('native-input'));
});

function child() {
  const process = new EventEmitter();
  process.messages = [];
  process.postMessage = message => {
    process.messages.push(message);
    if (message.type === 'stop') queueMicrotask(() => process.emit('exit', 0));
  };
  process.kill = () => process.emit('exit', 1);
  return process;
}

test('native bridge forwards state, follows focus and releases the utility process on shutdown', async () => {
  const worker = child(), states = [];
  const input = new NativeInput('/tmp/resources', true, state => states.push(state), () => worker);
  input.setActive(true); input.start(); worker.emit('spawn');
  assert.deepEqual(worker.messages[0], { type:'active', active:true });
  const state = { available:true, active:true, controllers:[] };
  worker.emit('message', state); assert.equal(input.state, state);
  input.setActive(false); assert.deepEqual(worker.messages.at(-1), {type:'active',active:false});
  await input.stop();
  assert.equal(worker.messages.at(-1).type, 'stop');
  assert.equal(states.length, 1);
});

test('a native worker exit publishes fallback state instead of leaving a ghost controller', async () => {
  const worker = child(), states = [];
  const input = new NativeInput('/tmp/resources', false, state => states.push(state), () => worker);
  input.start(); worker.emit('exit', 0);
  assert.equal(states.at(-1).available, false);
  assert.deepEqual(states.at(-1).controllers, []);
  await input.stop();
});
