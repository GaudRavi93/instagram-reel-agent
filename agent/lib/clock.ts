/** H5 — every agent step asks this for "now" so IMA_NOW can move the clock in tests. */
import { env } from "../config.js";

export function now(): Date {
  const override = env().IMA_NOW;
  if (override) {
    const d = new Date(override);
    if (Number.isNaN(d.getTime())) throw new Error(`IMA_NOW is not a valid ISO date: ${override}`);
    return d;
  }
  return new Date();
}

export function hoursBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / 3_600_000;
}

export function addHours(d: Date, h: number): Date {
  return new Date(d.getTime() + h * 3_600_000);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
