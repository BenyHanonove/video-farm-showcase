// The nine services of the system in deployment order, one SST app each
export const SERVICE_NAMES = [
  "core",
  "account",
  "ai",
  "styles",
  "channels",
  "pitches",
  "videos",
  "render",
  "youtube",
] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

// One Lambda an owner exposes to other services, its ops and the only services allowed to invoke it
export interface ServiceCall {
  readonly owner: ServiceName;
  readonly fn: string;
  readonly ops: readonly string[];
  readonly callers: readonly ServiceName[];
}

// The whole list of calls between services; invoke grants and clients are derived from it
export const SERVICE_CALLS: readonly ServiceCall[] = [
  { owner: "account", fn: "openrouterkey", ops: ["secret.openRouterKey"], callers: ["channels", "pitches", "videos"] },
  { owner: "account", fn: "drivetoken", ops: ["secret.driveAccessToken"], callers: ["videos"] },
  { owner: "ai", fn: "internal", ops: ["ai.resolve"], callers: ["channels", "pitches", "videos"] },
  { owner: "styles", fn: "internal", ops: ["style.get"], callers: ["channels", "pitches", "videos"] },
  {
    owner: "channels",
    fn: "internal",
    ops: ["channel.get", "channel.countByArtStyle"],
    callers: ["ai", "styles", "pitches", "videos", "youtube"],
  },
  { owner: "pitches", fn: "internal", ops: ["pitch.get"], callers: ["videos"] },
  // Invoked by the render worker machine only
  { owner: "videos", fn: "render", ops: ["render.inputs", "render.outputUrl"], callers: ["render"] },
  // Invoked by the videos state machine only; waits for a task token
  { owner: "render", fn: "request", ops: ["render.request"], callers: ["videos"] },
];
