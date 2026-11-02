/**
 * C6 — scene start/duration from the real audio lengths (not the script's guessed seconds).
 * Optional B-roll segments (media_usage = broll) are inserted between scenes.
 */
import { RENDER } from "../config.js";

export type MediaUsage = "auto" | "background" | "broll" | "last_scene";

export interface TimelineInput {
  /** measured narration length per scene, seconds */
  audioDurations: number[];
  mediaUsage?: MediaUsage;
  /** number of attached media files (images / clips) */
  mediaCount?: number;
  sceneGap?: number;
  brollSeconds?: number;
}

export interface SceneSlot {
  kind: "scene";
  index: number; // scene index in the script
  start: number;
  duration: number;
  audioStart: number; // when narration begins (== start)
}

export interface BrollSlot {
  kind: "broll";
  mediaIndex: number;
  start: number;
  duration: number;
}

export type Slot = SceneSlot | BrollSlot;

export interface Timeline {
  slots: Slot[];
  scenes: SceneSlot[];
  total: number;
  mediaUsage: MediaUsage;
}

export function buildTimeline(input: TimelineInput): Timeline {
  const gap = input.sceneGap ?? RENDER.sceneGap;
  const broll = input.brollSeconds ?? RENDER.brollSeconds;
  const usage: MediaUsage = input.mediaUsage ?? "auto";
  const mediaCount = input.mediaCount ?? 0;
  const useBroll = usage === "broll" && mediaCount > 0;

  const slots: Slot[] = [];
  const scenes: SceneSlot[] = [];
  let t = 0;
  let mediaCursor = 0;
  input.audioDurations.forEach((dur, i) => {
    if (useBroll && i > 0) {
      slots.push({ kind: "broll", mediaIndex: mediaCursor % mediaCount, start: round3(t), duration: broll });
      mediaCursor++;
      t += broll;
    }
    const duration = round3(dur + gap);
    const slot: SceneSlot = { kind: "scene", index: i, start: round3(t), duration, audioStart: round3(t) };
    slots.push(slot);
    scenes.push(slot);
    t += duration;
  });
  return { slots, scenes, total: round3(t), mediaUsage: usage };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
