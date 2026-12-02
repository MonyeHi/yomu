// Minimal mono WAV read/write + silence trim, ported from the v0.1.0 drawcast
// src/voice/wav.ts (same behaviour, plain JS so it runs standalone).
import { readFile, writeFile } from "node:fs/promises";

export async function readWav(file) {
  const buf = await readFile(file);
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${file} is not a WAV file.`);
  let format = 1, channels = 1, sampleRate = 0, bits = 16;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      format = buf.readUInt16LE(body);
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
      if (format === 0xfffe) format = buf.readUInt16LE(body + 24);
    } else if (id === "data") {
      const bytes = bits / 8;
      const frames = Math.floor(Math.min(size, buf.length - body) / (bytes * channels));
      const read =
        format === 3 && bits === 32 ? (o) => buf.readFloatLE(o)
        : format === 1 && bits === 16 ? (o) => buf.readInt16LE(o) / 32768
        : format === 1 && bits === 24 ? (o) => buf.readIntLE(o, 3) / 8388608
        : format === 1 && bits === 32 ? (o) => buf.readInt32LE(o) / 2147483648
        : () => { throw new Error(`${file}: unsupported WAV encoding (format ${format}, ${bits} bit).`); };
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += read(body + (i * channels + c) * bytes);
        samples[i] = sum / channels;
      }
      return { samples, sampleRate };
    }
    at = body + size + (size % 2);
  }
  throw new Error(`${file} has no audio data.`);
}

export function encodeWav({ samples, sampleRate }) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}

export const writeWav = (file, audio) => writeFile(file, encodeWav(audio));

export function trimSilence(audio, keep = 0.03, threshold = 0.01) {
  const { samples, sampleRate } = audio;
  let start = 0, end = samples.length;
  while (start < end && Math.abs(samples[start]) < threshold) start++;
  while (end > start && Math.abs(samples[end - 1]) < threshold) end--;
  const pad = Math.round(keep * sampleRate);
  return { samples: samples.subarray(Math.max(0, start - pad), Math.min(samples.length, end + pad)), sampleRate };
}
