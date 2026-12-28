// Shared response helpers and types
import { err, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain rules, contracts and keys
import { workKey } from "@vf/production/domain/keys.domain";
import type { SceneEdit, ScriptDto, VideoRecordContract } from "@vf/production/domain/production.contract";
import { applyScriptEdit, type SavedScript } from "@vf/production/domain/scriptEdit.domain";
import type { RawScene } from "@vf/production/domain/video.domain";

// Video repositories and shared build-step helpers
import { findVideoRecord, type VideoScanClient } from "@vf/production/infrastructure/video/read.repository";
import { transitionVideo } from "@vf/production/infrastructure/video/write.repository";
import {
  getJson,
  loadChannelAndPitch,
  putJson,
  resolveArtStyle,
  s3ObjectExists,
  type BuildDeps,
} from "@vf/production/infrastructure/build/build.ops";

const EDITABLE_STATUS = "awaiting_script_approval";

type Files = { script: SavedScript; scenes: RawScene[] };

const fileKey = (video: VideoRecordContract, file: "script.json" | "scenes.json") => workKey(video.channelId, video.id, file);

async function loadVideo(deps: BuildDeps, id: string, ctx: RequestContext): Promise<LayerResponse<VideoRecordContract>> {
  const found = await findVideoRecord(deps.doc as VideoScanClient, deps.videoTable, id, ctx);
  if (!found.ok) return found;
  return found.data ? ok(found.data) : err("NotFound", `Video "${id}" not found`);
}

// The saved script and scenes; the work files of a video are deleted some days after they were written
async function loadFiles(deps: BuildDeps, video: VideoRecordContract): Promise<LayerResponse<Files>> {
  if (!video.scenesKey) return err("NotFound", "The script is not written yet");
  const [scriptKey, scenesKey] = [fileKey(video, "script.json"), fileKey(video, "scenes.json")];
  const present = await Promise.all([scriptKey, scenesKey].map((key) => s3ObjectExists(deps.s3, deps.assetsBucket, key)));
  if (present.includes(false)) return err("Conflict", "The script files have expired; ask for a rewrite to write the script again");
  const [script, scenes] = await Promise.all([
    getJson<SavedScript>(deps.s3, deps.assetsBucket, scriptKey),
    getJson<RawScene[]>(deps.s3, deps.assetsBucket, scenesKey),
  ]);
  return ok({ script, scenes });
}

function toScriptDto(video: VideoRecordContract, { script, scenes }: Files): ScriptDto {
  return {
    videoId: video.id,
    status: video.status,
    timestamp: video.timestamp,
    editable: video.status === EDITABLE_STATUS && scenes.every((scene) => scene.picture !== undefined),
    chapters: (script.chapters ?? []).map(({ title }) => ({ title })),
    scenes: scenes.map((scene) => ({
      no: scene.no,
      ...(scene.chapter !== undefined ? { chapter: scene.chapter } : {}),
      speech: scene.speech,
      overlayText: scene.overlayText ?? "",
      visual: scene.visual ?? "image",
      ...(scene.picture !== undefined ? { picture: scene.picture } : {}),
      visualPrompt: scene.visualPrompt,
      pause: scene.pause === true,
      estSeconds: scene.estSeconds,
    })),
  };
}

// The script of a video as the owner reads it
export async function getScript(deps: BuildDeps, input: { id: string }, ctx: RequestContext): Promise<LayerResponse<ScriptDto>> {
  const video = await loadVideo(deps, input.id, ctx);
  if (!video.ok) return video;
  const files = await loadFiles(deps, video.data);
  return files.ok ? ok(toScriptDto(video.data, files.data)) : files;
}

// Save the owner's scene list; both files are rewritten, because a retry drops scenes that do not tell the script
export async function saveScript(
  deps: BuildDeps,
  input: { id: string; scenes: SceneEdit[]; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ScriptDto>> {
  const video = await loadVideo(deps, input.id, ctx);
  if (!video.ok) return video;
  const { channelId, id, status, visuals } = video.data;
  if (status !== EDITABLE_STATUS) return err("Conflict", `Only a script that waits for approval can be edited (status is "${status}")`);
  const files = await loadFiles(deps, video.data);
  if (!files.ok) return files;
  const loaded = await loadChannelAndPitch(deps, { channelId, videoId: id }, ctx);
  if (!loaded.ok) return loaded;
  const style = await resolveArtStyle(deps, loaded.data.channel, ctx.ownerId);
  if (!style.ok) return style;
  const edited = applyScriptEdit({
    ...files.data,
    ...style.data,
    edits: input.scenes,
    visuals: visuals ?? "images",
    maxSecondsPerImage: loaded.data.pitch.maxSecondsPerImage,
  });
  if (!edited.ok) return edited;

  // The fence comes first: a stale save or one that lost to an approval writes no file
  const fenced = await transitionVideo(deps.doc, deps.videoTable, { channelId, id }, {
    to: EDITABLE_STATUS,
    from: [EDITABLE_STATUS],
    expectedTimestamp: input.timestamp,
    lastEditor: "api",
    set: ["sceneCount = :sc"],
    values: { ":sc": edited.data.scenes.length },
  });
  if (!fenced.ok) return fenced;
  await putJson(deps.s3, deps.assetsBucket, fileKey(video.data, "script.json"), edited.data.script);
  await putJson(deps.s3, deps.assetsBucket, fileKey(video.data, "scenes.json"), edited.data.scenes);
  return ok(toScriptDto(fenced.data, edited.data));
}
