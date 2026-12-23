// Shared invoker port and response helpers
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Domain types
import type { ManifestSceneInput } from "@vf/production/domain/video.domain";

// Internal build input type
import type { BuildInput } from "@vf/production/application/types/production.types";

// Step 7: build render manifest with summed audio durations
export async function stepBuildManifest(invoker: Invoker, input: BuildInput, ctx: RequestContext) {
  const info = await invoker.call<{ scenes: ManifestSceneInput[] }>(
    "infrastructure",
    "build.loadManifestInputs",
    input,
    ctx,
  );
  if (!info.ok) return info;
  const manifest = await invoker.call("domain", "video.buildManifest", {
    videoId: input.videoId,
    channelId: input.channelId,
    scenes: info.data.scenes,
  }, ctx);
  if (!manifest.ok) return manifest;
  const saved = await invoker.call("infrastructure", "build.saveManifest", { ...input, manifest: manifest.data }, ctx);
  if (!saved.ok) return saved;
  return ok(input);
}
