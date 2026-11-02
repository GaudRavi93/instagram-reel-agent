/**
 * C7a — composition validator (R14). Runs before the slow render and fails fast with readable reasons.
 *   · root has data-composition-id, 1080×1920, data-duration == timeline total
 *   · one .scene per timeline scene with matching start/duration; one <audio> per scene
 *   · every timed element has a positive duration and ends inside the composition
 *   · no external network assets at all (GSAP is bundled in <work>/vendor); fonts bundled or system
 *   · a paused timeline is registered on window.__timelines
 */
import { stat } from "node:fs/promises";
import path from "node:path";
import { parse, type HTMLElement } from "node-html-parser";
import { RENDER } from "../config.js";
import type { Timeline } from "./timeline.js";

export interface CompositionCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/** No remote assets at all: GSAP is copied into <work>/vendor by produce.ts. */
const ALLOWED_EXTERNAL: RegExp[] = [];
const TOL = 0.011;

export async function validateComposition(html: string, timeline: Timeline, workDir: string): Promise<CompositionCheck> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const root = parse(html);

  const comp = root.querySelector("[data-composition-id]");
  if (!comp) {
    errors.push("missing root element with data-composition-id");
    return { ok: false, errors, warnings };
  }
  const total = num(comp.getAttribute("data-duration"));
  if (total === null) errors.push("root: data-duration missing");
  else if (Math.abs(total - timeline.total) > 0.05) errors.push(`root: data-duration ${total} ≠ timeline total ${timeline.total}`);
  if (num(comp.getAttribute("data-width")) !== RENDER.width || num(comp.getAttribute("data-height")) !== RENDER.height) {
    errors.push(`root: must be ${RENDER.width}×${RENDER.height} (data-width/data-height)`);
  }

  // scenes
  const scenes = root.querySelectorAll(".scene[data-scene]");
  if (scenes.length !== timeline.scenes.length) errors.push(`scenes: ${scenes.length} .scene elements, timeline has ${timeline.scenes.length}`);
  for (const s of timeline.scenes) {
    const el = scenes.find((e) => e.getAttribute("data-scene") === String(s.index));
    if (!el) {
      errors.push(`scene ${s.index}: element missing`);
      continue;
    }
    checkTiming(el, `scene ${s.index}`, s.start, s.duration, errors);
    if (!el.classList.contains("clip")) warnings.push(`scene ${s.index}: missing class "clip"`);
    if (!el.querySelector(".headline")?.text.trim()) errors.push(`scene ${s.index}: empty headline`);
  }

  // b-roll
  const brollSlots = timeline.slots.filter((s) => s.kind === "broll");
  const brollEls = root.querySelectorAll(".broll");
  if (brollEls.length !== brollSlots.length) errors.push(`broll: ${brollEls.length} elements, timeline has ${brollSlots.length}`);

  // audio
  const audios = root.querySelectorAll("audio[data-start]");
  if (audios.length !== timeline.scenes.length) errors.push(`audio: ${audios.length} <audio> clips, expected ${timeline.scenes.length} (one per scene)`);
  for (const [i, a] of audios.entries()) {
    const src = a.getAttribute("src") ?? "";
    if (!a.getAttribute("id")) errors.push(`audio ${i}: missing id — HyperFrames only mixes media elements that have an id (renders silent otherwise)`);
    if (!src) errors.push(`audio ${i}: no src`);
    else if (!(await fileExists(path.join(workDir, src)))) errors.push(`audio ${i}: file not found ${src}`);
    const start = num(a.getAttribute("data-start"));
    const slot = timeline.scenes[i];
    if (slot && start !== null && Math.abs(start - slot.audioStart) > TOL) errors.push(`audio ${i}: starts at ${start}, scene starts at ${slot.audioStart}`);
  }

  // every timed element
  for (const el of root.querySelectorAll("[data-start]")) {
    if (el === comp) continue;
    const start = num(el.getAttribute("data-start"));
    const dur = num(el.getAttribute("data-duration"));
    const label = describe(el);
    if (start === null || start < 0) errors.push(`${label}: bad data-start`);
    if (dur === null || dur <= 0) errors.push(`${label}: data-duration must be > 0`);
    else if (start !== null && total !== null && start + dur > total + 0.05) errors.push(`${label}: ends at ${round3(start + dur)}, after the composition (${total})`);
    if (el.tagName !== "AUDIO" && !el.classList.contains("clip")) warnings.push(`${label}: timed visual without class "clip"`);
    if (!el.getAttribute("id")) warnings.push(`${label}: no id (HyperFrames Studio/lint wants a stable id on timed elements)`);
  }

  // external assets
  for (const el of root.querySelectorAll("[src], link[href]")) {
    const url = el.getAttribute("src") ?? el.getAttribute("href") ?? "";
    if (/^(https?:)?\/\//i.test(url)) {
      const allowed = el.tagName === "SCRIPT" && ALLOWED_EXTERNAL.some((re) => re.test(url));
      if (!allowed) errors.push(`${describe(el)}: external asset not allowed (${url.slice(0, 80)}) — bundle it in the work folder`);
    } else if (url && el.tagName !== "AUDIO") {
      if (!(await fileExists(path.join(workDir, url)))) errors.push(`${describe(el)}: file not found ${url}`);
    }
  }
  if (/@import\s+url\(\s*["']?https?:/i.test(html) || /url\(\s*["']?https?:\/\//i.test(html)) {
    errors.push("stylesheet loads a remote URL (fonts/images must be local)");
  }

  // timeline registration
  if (!/window\.__timelines\s*\[\s*["'][^"']+["']\s*\]\s*=/.test(html) && !/window\.__timelines\.\w+\s*=/.test(html)) {
    errors.push("no timeline registered on window.__timelines");
  }
  if (!/gsap\.timeline\(\s*\{[^}]*paused\s*:\s*true/.test(html)) warnings.push("root timeline should be created with { paused: true }");

  return { ok: errors.length === 0, errors, warnings };
}

function checkTiming(el: HTMLElement, label: string, start: number, duration: number, errors: string[]): void {
  const s = num(el.getAttribute("data-start"));
  const d = num(el.getAttribute("data-duration"));
  if (s === null || Math.abs(s - start) > TOL) errors.push(`${label}: data-start ${s} ≠ timeline ${start}`);
  if (d === null || Math.abs(d - duration) > TOL) errors.push(`${label}: data-duration ${d} ≠ timeline ${duration}`);
}

function describe(el: HTMLElement): string {
  const cls = el.getAttribute("class");
  const scene = el.getAttribute("data-scene");
  const cap = el.getAttribute("data-cap");
  return `${el.tagName.toLowerCase()}${cls ? "." + cls.split(/\s+/).join(".") : ""}${scene ? `[scene ${scene}]` : ""}${cap ? `[cap ${cap}]` : ""}`;
}

function num(v: string | undefined | null): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
