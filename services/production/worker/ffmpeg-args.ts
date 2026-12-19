// Escape overlay text for FFmpeg drawtext filter
function escapeDrawtext(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

// Build FFmpeg arguments for a single 1920x1080 30fps H.264/AAC scene clip
export function buildFfmpegArgs(input: {
  imagePath: string;
  audioPath: string;
  outputPath: string;
  durationSec: number;
  overlayText?: string;
}): string[] {
  const frames = Math.max(1, Math.round(input.durationSec * 30));
  const filters = [
    `scale=1920:1080:force_original_aspect_ratio=increase`,
    `crop=1920:1080`,
    `zoompan=z='min(zoom+0.0005,1.08)':d=${frames}:s=1920x1080:fps=30`,
  ];
  if (input.overlayText && input.overlayText.trim().length > 0) {
    filters.push(
      `drawtext=text='${escapeDrawtext(input.overlayText.trim())}':fontcolor=white:fontsize=56:box=1:boxcolor=black@0.45:x=(w-text_w)/2:y=h-140`,
    );
  }

  return [
    "-y",
    "-loop",
    "1",
    "-i",
    input.imagePath,
    "-i",
    input.audioPath,
    "-vf",
    filters.join(","),
    "-t",
    String(input.durationSec),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-shortest",
    input.outputPath,
  ];
}
