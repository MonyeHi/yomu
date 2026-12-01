// Video rendering for yomu-audio: burn the .ass subtitles onto a plain
// background with the audio, via ffmpeg. The video is the same length as the
// audio. Default 720p (1280x720), dark slate background, libx264.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const FFMPEG = process.env.FFMPEG || "ffmpeg";

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-2000)}`))));
  });
}

export async function renderVideo({ audio, ass, out, width = 1280, height = 720, crf = 23, duration, bg = "0x1a1a2e" }) {
  if (!existsSync(audio)) throw new Error(`audio not found: ${audio}`);
  if (!existsSync(ass)) throw new Error(`ass not found: ${ass}`);
  const args = [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", `color=c=${bg}:s=${width}x${height}:r=30:d=${duration.toFixed(2)}`,
    "-i", audio,
    "-vf", `ass=${ass.replace(/:/g, "\\:")}`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf),
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
    "-t", duration.toFixed(2), "-shortest", out,
  ];
  await run(FFMPEG, args);
  return out;
}

/** Extract one frame as a PNG (for verifying the burn-in looks right). */
export async function extractFrame(video, seconds, outPng) {
  await run(FFMPEG, ["-y", "-v", "error", "-ss", String(seconds), "-i", video, "-frames:v", "1", outPng]);
  return outPng;
}
