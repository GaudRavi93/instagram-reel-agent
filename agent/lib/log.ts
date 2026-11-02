/**
 * Step logger. Lines look like `12:04:31 ✔ tts  scene 3/6 (4.2 s)` on stderr and are collected
 * so a run can store them in run_logs.log_text (G3). stdout stays free for JSON output.
 */
const lines: string[] = [];

function stamp(): string {
  return new Date().toISOString().slice(11, 19);
}

function emit(symbol: string, step: string, msg: string): void {
  const line = `${stamp()} ${symbol} ${step.padEnd(9)} ${msg}`;
  lines.push(line);
  process.stderr.write(line + "\n");
}

export const log = {
  step: (step: string, msg: string) => emit("·", step, msg),
  ok: (step: string, msg: string) => emit("✔", step, msg),
  warn: (step: string, msg: string) => emit("!", step, msg),
  fail: (step: string, msg: string) => emit("✖", step, msg),
  text: () => lines.join("\n"),
  reset: () => {
    lines.length = 0;
  },
};

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
