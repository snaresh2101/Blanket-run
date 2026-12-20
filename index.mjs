// Blanket Run API. AWS Lambda (Node.js) + Amazon S3.
// All state is one JSON file in S3. Every change is an S3 conditional write (If-Match on the ETag),
// so claim + matching + mid-route re-check happen as ONE atomic step. If two people write at once,
// S3 refuses the second write; it re-reads the fresh state and re-decides (so the loser sees "taken").
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

const s3 = new S3Client({});
const Bucket = process.env.BUCKET, Key = "state.json";
const PIN = process.env.ADMIN_PIN || "winter";            // shelter coordinators' PIN. Change it in Lambda settings.
const ITEMS = ["blanket", "jacket", "sweater"];
const HOLD_MS = 4 * 3600 * 1000, MAX_ACTIVE = 3, MAX_BUNDLES = 200, KEEP_DELIVERED = 10;

const seed = () => ({
  delivered: 0,
  bundles: [
    { id: 1, point: "Northside Community Hall", item: "blanket", qty: 40 },
    { id: 2, point: "Northside Community Hall", item: "jacket", qty: 15 },
    { id: 3, point: "Station Road Library", item: "sweater", qty: 25 },
    { id: 4, point: "Station Road Library", item: "blanket", qty: 12 },
    { id: 5, point: "Lakeview Apartments", item: "jacket", qty: 30 },
    { id: 6, point: "Temple Street Hall", item: "blanket", qty: 60 },
  ].map(b => ({ ...b, status: "available", by: "", vid: "", dest: "", reroute: "", at: 0, v: 1 })),
  shelters: [
    { id: "a", name: "Asha Night Shelter", area: "Old Market", need: { blanket: 80, jacket: 20, sweater: 10 } },
    { id: "h", name: "Hope Home", area: "North Colony", need: { blanket: 30, jacket: 35, sweater: 30 } },
    { id: "r", name: "Riverside Shelter", area: "Riverside", need: { blanket: 25, jacket: 10, sweater: 40 } },
  ],
});

async function read() {
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket, Key }));
    return { state: JSON.parse(await r.Body.transformToString()), etag: r.ETag };
  } catch (e) {
    if (e.name === "NoSuchKey") return { state: seed(), etag: null };
    throw e;
  }
}
const write = (state, etag) => s3.send(new PutObjectCommand({
  Bucket, Key, Body: JSON.stringify(state), ContentType: "application/json",
  ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }),
}));

const find = (st, id) => st.bundles.find(b => b.id === id);
const sh = (st, id) => st.shelters.find(s => s.id === id);
// How many more of this item a shelter can still take, not counting bundle b itself.
const gap = (st, s, b) => s.need[b.item] - st.bundles
  .filter(o => o.id !== b.id && o.dest === s.id && o.item === b.item && o.status === "claimed")
  .reduce((a, o) => a + o.qty, 0);
const best = (st, b) => { let id = "", top = -Infinity; for (const s of st.shelters) { const g = gap(st, s, b); if (g > top) { top = g; id = s.id; } } return id; };

// MID-ROUTE CHECK: if a shelter can no longer use a bundle that is already on the road, suggest a better one.
function reconcile(st) {
  for (const b of st.bundles) {
    if (b.status !== "claimed") continue;
    const cur = sh(st, b.dest), alt = sh(st, best(st, b));
    b.reroute = alt.id !== cur.id && gap(st, cur, b) < b.qty && gap(st, alt, b) > gap(st, cur, b) ? alt.id : "";
  }
}
// Claims nobody finishes within 4 hours go back to the pool.
function sweep(st, now) {
  let changed = false;
  for (const b of st.bundles) if (b.status === "claimed" && now - b.at > HOLD_MS) {
    Object.assign(b, { status: "available", by: "", vid: "", dest: "", reroute: "", at: 0, v: b.v + 1 }); changed = true;
  }
  if (changed) reconcile(st);
}

const ACT = {
  claim(st, { id, who, vid, seenV }, now) {
    const b = find(st, id);
    if (!b || b.status !== "available" || b.v !== seenV) return { ok: false, conflict: true, by: b ? b.by : "" };
    if (st.bundles.filter(o => o.status === "claimed" && o.vid === vid).length >= MAX_ACTIVE)
      return { ok: false, error: `You already have ${MAX_ACTIVE} pickups on the go. Deliver one first.` };
    const d = best(st, b);
    if (!d || gap(st, sh(st, d), b) <= 0) return { ok: false, error: "No shelter needs these right now. Please check back soon." };
    Object.assign(b, { status: "claimed", by: who, vid, dest: d, reroute: "", at: now, v: b.v + 1 });
    reconcile(st); return { ok: true };
  },
  deliver(st, { id, vid }) {
    const b = find(st, id);
    if (!b || b.status !== "claimed" || b.vid !== vid) return { ok: false, error: "That pickup is not yours." };
    if (b.reroute) return { ok: false, error: "A shelter's needs changed. Please redirect first." };
    const s = sh(st, b.dest);
    s.need[b.item] = Math.max(0, s.need[b.item] - b.qty);
    Object.assign(b, { status: "delivered", v: b.v + 1 });
    st.delivered = (st.delivered || 0) + b.qty;
    const done = st.bundles.filter(o => o.status === "delivered");
    if (done.length > KEEP_DELIVERED) st.bundles = st.bundles.filter(o => !done.slice(0, done.length - KEEP_DELIVERED).includes(o));
    reconcile(st); return { ok: true };
  },
  drop(st, { id, vid }) {
    const b = find(st, id);
    if (!b || b.status !== "claimed" || b.vid !== vid) return { ok: false, error: "That pickup is not yours." };
    Object.assign(b, { status: "available", by: "", vid: "", dest: "", reroute: "", at: 0, v: b.v + 1 });
    reconcile(st); return { ok: true };
  },
  redirect(st, { id, vid }) {
    const b = find(st, id);
    if (!b || b.vid !== vid || !b.reroute) return { ok: false, error: "Nothing to redirect." };
    Object.assign(b, { dest: b.reroute, reroute: "", v: b.v + 1 });
    reconcile(st); return { ok: true };
  },
  need(st, { shelterId, item, delta }) {
    const s = sh(st, shelterId), d = Number(delta);
    if (!s || !ITEMS.includes(item) || !Number.isInteger(d) || Math.abs(d) > 1000) return { ok: false, error: "Bad request." };
    s.need[item] = Math.max(0, s.need[item] + d);
    reconcile(st); return { ok: true };
  },
  donate(st, { point, item, qty }) {
    const n = Math.floor(Number(qty)), p = String(point || "").trim().slice(0, 60);
    if (!p || !ITEMS.includes(item) || !(n >= 1 && n <= 500)) return { ok: false, error: "Enter a place, an item and a quantity from 1 to 500." };
    if (st.bundles.length >= MAX_BUNDLES) return { ok: false, error: "The board is full right now. Please try again later." };
    st.bundles.push({ id: Math.max(0, ...st.bundles.map(b => b.id)) + 1, point: p, item, qty: n, status: "available", by: "", vid: "", dest: "", reroute: "", at: 0, v: 1 });
    reconcile(st); return { ok: true };
  },
  reset(st) { Object.assign(st, seed()); return { ok: true }; },
};

// Never send volunteers' private ids to the browser; just say which bundles are yours.
const view = (st, vid) => ({
  delivered: st.delivered || 0, shelters: st.shelters,
  bundles: st.bundles.map(({ vid: owner, ...b }) => ({ ...b, mine: !!vid && owner === vid })),
});
const json = (code, obj) => ({ statusCode: code, headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) });

export const handler = async (event) => {
  try {
    let body; try { body = event.body ? JSON.parse(event.body) : {}; } catch { return json(400, { ok: false, error: "Bad request." }); }
    const action = body.action || "state";
    if (action !== "state" && !ACT[action]) return json(400, { ok: false, error: "Unknown action." });
    const vid = typeof body.vid === "string" && /^[\w-]{8,64}$/.test(body.vid) ? body.vid : "";
    if (["claim", "deliver", "drop", "redirect"].includes(action) && !vid) return json(400, { ok: false, error: "Missing volunteer id." });
    if (action === "claim" && body.who === undefined) return json(400, { ok: false, error: "Please enter your name." });
    if (body.who !== undefined) { body.who = String(body.who).trim().slice(0, 40); if (!body.who) return json(400, { ok: false, error: "Please enter your name." }); }
    if (["need", "reset"].includes(action) && body.pin !== PIN) return json(403, { ok: false, error: "Wrong shelter PIN." });
    body.vid = vid;
    for (let i = 0; i < 8; i++) {
      const { state, etag } = await read();
      const now = Date.now();
      sweep(state, now);
      if (action === "state") return json(200, { ok: true, ...view(state, vid) });
      const out = ACT[action](state, body, now);
      if (out.ok === false) return json(200, { ...out, ...view(state, vid) });
      try { await write(state, etag); return json(200, { ...out, ...view(state, vid) }); }
      catch (e) {   // someone else saved first: read the fresh state and decide again
        const c = e.$metadata && e.$metadata.httpStatusCode;
        if (e.name === "PreconditionFailed" || c === 412 || c === 409) continue;
        throw e;
      }
    }
    return json(503, { ok: false, error: "Very busy right now. Please try again." });
  } catch (e) {
    console.error(e);
    return json(500, { ok: false, error: "Something went wrong on our side. Please try again." });
  }
};
