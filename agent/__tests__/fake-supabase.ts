/**
 * In-memory stand-in for the Supabase client, covering the query shapes the agent uses:
 * from(t).select(...).eq/neq/in/not/is/gte/lte/order/limit/single/maybeSingle, .update(...).eq/in,
 * .insert(...).select().single(), .upsert(...). Embedded `projects(...)` selects are resolved by
 * project_id. Enough to drive publish-due, auto-schedule and alerts without a database.
 */
type Row = Record<string, unknown>;

/** Compare like Postgres would: timestamps as instants, otherwise as strings. */
function cmp(a: unknown, b: unknown): number {
  const ta = Date.parse(String(a));
  const tb = Date.parse(String(b));
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && /\d{4}-\d{2}-\d{2}/.test(String(a))) return ta - tb;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

export function fakeSupabase(tables: Record<string, Row[]>) {
  const db = tables;
  let nextId = 1000;

  function builder(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let orderKey: string | null = null;
    let asc = true;
    let limitN: number | null = null;
    let mode: "select" | "update" | "insert" | "upsert" = "select";
    let payload: Row | Row[] = {};
    let selectCols = "*";

    const rows = () => {
      let out = db[table].filter((r) => filters.every((f) => f(r)));
      if (orderKey) out = [...out].sort((a, b) => (String(a[orderKey!] ?? "") < String(b[orderKey!] ?? "") ? (asc ? -1 : 1) : String(a[orderKey!] ?? "") > String(b[orderKey!] ?? "") ? (asc ? 1 : -1) : 0));
      if (limitN !== null) out = out.slice(0, limitN);
      return out;
    };
    const embed = (r: Row) => {
      if (!/projects\(/.test(selectCols) || !r.project_id) return r;
      return { ...r, projects: db.projects.find((p) => p.id === r.project_id) ?? null };
    };
    const exec = () => {
      if (mode === "select") return { data: rows().map(embed), error: null, count: rows().length };
      if (mode === "update") {
        const target = rows();
        for (const r of target) Object.assign(r, payload);
        return { data: target, error: null };
      }
      if (mode === "insert" || mode === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload];
        const inserted: Row[] = [];
        for (const p of list) {
          const row = { id: nextId++, ...p };
          db[table] = db[table] ?? [];
          db[table].push(row);
          inserted.push(row);
        }
        return { data: inserted, error: null };
      }
      return { data: null, error: null };
    };

    const q: Record<string, unknown> = {
      select(cols = "*") {
        if (mode === "select") selectCols = cols;
        return q;
      },
      update(p: Row) {
        mode = "update";
        payload = p;
        return q;
      },
      insert(p: Row | Row[]) {
        mode = "insert";
        payload = p;
        return q;
      },
      upsert(p: Row | Row[]) {
        mode = "upsert";
        payload = p;
        return q;
      },
      eq(k: string, v: unknown) {
        filters.push((r) => r[k] === v);
        return q;
      },
      neq(k: string, v: unknown) {
        filters.push((r) => r[k] !== v);
        return q;
      },
      in(k: string, vs: unknown[]) {
        filters.push((r) => vs.includes(r[k]));
        return q;
      },
      not(k: string, op: string, v: unknown) {
        if (op === "is" && v === null) filters.push((r) => r[k] !== null && r[k] !== undefined);
        return q;
      },
      is(k: string, v: unknown) {
        filters.push((r) => (v === null ? r[k] === null || r[k] === undefined : r[k] === v));
        return q;
      },
      gte(k: string, v: string) {
        filters.push((r) => cmp(r[k], v) >= 0);
        return q;
      },
      lte(k: string, v: string) {
        filters.push((r) => cmp(r[k], v) <= 0);
        return q;
      },
      order(k: string, o?: { ascending?: boolean }) {
        orderKey = k;
        asc = o?.ascending ?? true;
        return q;
      },
      limit(n: number) {
        limitN = n;
        return q;
      },
      single() {
        const r = exec();
        return Promise.resolve({ data: (r.data as Row[] | null)?.[0] ?? null, error: (r.data as Row[] | null)?.[0] ? null : { message: "no rows" } });
      },
      maybeSingle() {
        const r = exec();
        return Promise.resolve({ data: (r.data as Row[] | null)?.[0] ?? null, error: null });
      },
      then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
        return Promise.resolve(exec()).then(res, rej);
      },
    };
    return q;
  }

  return {
    from: (t: string) => builder(t),
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
    _db: db,
  };
}
