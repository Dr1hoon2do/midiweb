// run: node tests/wav.test.js   Encodes a fake AudioBuffer to .wav and checks the header and samples.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const c = { Blob: class { constructor(p) { this.bytes = Buffer.from(p[0].buffer); } } };
vm.createContext(c); vm.runInContext(fs.readFileSync(__dirname + '/../js/wav-file.js', 'utf8') + ';this.WavFile=WavFile;', c);
const L = new Float32Array([0, 1, -1, 2]), R = new Float32Array([0.5, -0.5, 0, -2]);
const b = c.WavFile.encode({ numberOfChannels: 2, length: 4, sampleRate: 44100, getChannelData: i => [L, R][i] }).bytes;
assert.equal(b.toString('latin1', 0, 4), 'RIFF'); assert.equal(b.toString('latin1', 8, 16), 'WAVEfmt ');
assert.equal(b.readUInt32LE(4), b.length - 8); assert.equal(b.readUInt16LE(22), 2); assert.equal(b.readUInt32LE(24), 44100); assert.equal(b.readUInt32LE(40), 16);
assert.deepEqual([0, 2, 4, 6, 8, 10, 12, 14].map(i => b.readInt16LE(44 + i)), [0, 16383, 32767, -16384, -32768, 0, 32767, -32768]);   // clipped at full scale
console.log('wav tests OK');
