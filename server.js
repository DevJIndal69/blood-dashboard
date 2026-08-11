// Blood-donation dashboard. One file. Reads from bloodcamp.members (read-only),
// writes donation events to blooddashboard.donations. Eligibility computed on the fly.

import express from 'express';
import cookieParser from 'cookie-parser';
import { MongoClient, ObjectId } from 'mongodb';
import 'dotenv/config';
import { fileURLToPath } from 'url';
import { randomBytes } from 'crypto';
import path from 'path';

const {
  MONGODB_URI,
  ADMIN_USER = 'admin',
  ADMIN_PASS = 'admin',
  PORT = 3000,
  BLOODCAMP_DB = 'bloodcamp',
  BLOODCAMP_MEMBERS = 'members',
  DASHBOARD_DB = 'blooddashboard',
} = process.env;

if (!MONGODB_URI) { console.error('Set MONGODB_URI in .env'); process.exit(1); }

// ponytail: fresh random secret each boot -> re-login after restart. Move to env
// only if you need sessions to survive restarts.
const SESSION_SECRET = randomBytes(32).toString('hex');

const client = new MongoClient(MONGODB_URI);
await client.connect();
const camp = client.db(BLOODCAMP_DB).collection(BLOODCAMP_MEMBERS);   // read-only
const donations = client.db(DASHBOARD_DB).collection('donations');
await donations.createIndex({ memberId: 1, donatedAt: -1 });
await donations.createIndex({ donatedAt: -1 });

// ---------- eligibility ----------
// User spec: males 3 months, females 6 months. ponytail: males 50+ use the
// same 3mo rule since spec didn't distinguish — change GAP_MONTHS if it should.
const GAP_MONTHS = { male: 3, female: 6 };

const ageFromDob = (dob) => {
  if (!dob) return null;
  const d = new Date(dob), n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a;
};

const nextEligibleAt = (lastDonatedAt, gender) => {
  if (!lastDonatedAt) return null;                  // never donated -> eligible now
  const months = GAP_MONTHS[(gender || '').toLowerCase()] ?? 3;
  const d = new Date(lastDonatedAt);
  d.setMonth(d.getMonth() + months);
  return d;
};

const isEligible = (next) => !next || new Date(next) <= new Date();

// ---------- auth ----------
const app = express();
app.use(express.json());
app.use(cookieParser(SESSION_SECRET));

const requireAuth = (req, res, next) => {
  if (req.signedCookies.auth === 'ok') return next();
  res.status(401).json({ error: 'unauthorized' });
};

app.post('/api/login', (req, res) => {
  const { user, pass } = req.body || {};
  if (user === ADMIN_USER && pass === ADMIN_PASS) {
    res.cookie('auth', 'ok', { signed: true, httpOnly: true, sameSite: 'lax', maxAge: 7 * 864e5 });
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'bad credentials' });
});

app.post('/api/logout', (req, res) => { res.clearCookie('auth'); res.json({ ok: true }); });
app.get('/api/me', (req, res) => res.json({ user: req.signedCookies.auth === 'ok' ? ADMIN_USER : null }));

// ---------- members ----------
// Attach donation stats (count, last, next-eligible) computed in JS. For camp-scale
// membership (thousands, not millions) this is fine. Add pagination if it grows.
async function attachDonationStats(members) {
  const ids = members.map(m => m._id);
  const agg = await donations.aggregate([
    { $match: { memberId: { $in: ids }, skipped: { $ne: true } } },
    { $sort: { donatedAt: -1 } },
    { $group: { _id: '$memberId', count: { $sum: 1 }, last: { $first: '$donatedAt' } } },
  ]).toArray();
  const byId = new Map(agg.map(a => [String(a._id), a]));
  return members.map(m => {
    const s = byId.get(String(m._id));
    const next = nextEligibleAt(s?.last, m.gender);
    return {
      ...m,
      age: ageFromDob(m.dob ?? m.dateOfBirth),
      donationCount: s?.count || 0,
      lastDonatedAt: s?.last || null,
      nextEligibleAt: next,
      isEligible: isEligible(next),
    };
  });
}

app.get('/api/members', requireAuth, async (req, res) => {
  const { filter = 'all', search = '', bloodGroup = '', gender = '' } = req.query;
  const q = {};
  if (search) q.$or = [{ name: new RegExp(search, 'i') }, { mobile: new RegExp(search, 'i') }, { phone: new RegExp(search, 'i') }];
  if (bloodGroup) q.bloodGroup = bloodGroup;
  if (gender) q.gender = gender;
  const raw = await camp.find(q).limit(2000).toArray();       // ponytail: hard cap; add paging if you hit it
  let list = await attachDonationStats(raw);
  if (filter === 'eligible') list = list.filter(m => m.isEligible);
  if (filter === 'ineligible') list = list.filter(m => !m.isEligible);
  list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  res.json(list);
});

app.get('/api/members/:id', requireAuth, async (req, res) => {
  let _id; try { _id = new ObjectId(req.params.id); } catch { return res.status(400).json({ error: 'bad id' }); }
  const member = await camp.findOne({ _id });
  if (!member) return res.status(404).json({ error: 'not found' });
  const history = await donations.find({ memberId: _id }).sort({ donatedAt: -1 }).toArray();
  const last = history[0]?.donatedAt || null;
  const next = nextEligibleAt(last, member.gender);
  res.json({
    ...member,
    age: ageFromDob(member.dob ?? member.dateOfBirth),
    donationCount: history.length,
    lastDonatedAt: last,
    nextEligibleAt: next,
    isEligible: isEligible(next),
    history,
  });
});

// ---------- donations CRUD ----------
app.post('/api/donations', requireAuth, async (req, res) => {
  const { memberId, donatedAt, notes = '' } = req.body || {};
  let mId; try { mId = new ObjectId(memberId); } catch { return res.status(400).json({ error: 'bad memberId' }); }
  const exists = await camp.findOne({ _id: mId }, { projection: { _id: 1 } });
  if (!exists) return res.status(404).json({ error: 'member not found' });
  const { skipped = false } = req.body || {};
  const doc = {
    memberId: mId,
    donatedAt: donatedAt ? new Date(donatedAt) : new Date(),
    notes: String(notes).slice(0, 500),
    skipped: !!skipped,   // ponytail: true = marked ineligible/skipped, excluded from donation counts
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const r = await donations.insertOne(doc);
  res.json({ _id: r.insertedId, ...doc });
});

app.patch('/api/donations/:id', requireAuth, async (req, res) => {
  let _id; try { _id = new ObjectId(req.params.id); } catch { return res.status(400).json({ error: 'bad id' }); }
  const set = { updatedAt: new Date() };
  if (req.body.donatedAt) set.donatedAt = new Date(req.body.donatedAt);
  if (req.body.notes !== undefined) set.notes = String(req.body.notes).slice(0, 500);
  const r = await donations.findOneAndUpdate({ _id }, { $set: set }, { returnDocument: 'after' });
  if (!r) return res.status(404).json({ error: 'not found' });
  res.json(r);
});

app.delete('/api/donations/:id', requireAuth, async (req, res) => {
  let _id; try { _id = new ObjectId(req.params.id); } catch { return res.status(400).json({ error: 'bad id' }); }
  const r = await donations.deleteOne({ _id });
  res.json({ ok: r.deletedCount === 1 });
});

// ---------- donors by month ----------
app.get('/api/donations/monthly', requireAuth, async (req, res) => {
  const now = new Date();
  const year  = Number(req.query.year)  || now.getFullYear();
  const month = Number(req.query.month) || (now.getMonth() + 1);
  const start = new Date(year, month - 1, 1);
  const end   = new Date(year, month, 1);

  // ponytail: $lookup can't cross databases; fetch members separately
  const rows = await donations.find(
    { donatedAt: { $gte: start, $lt: end } },   // ponytail: include skipped so list shows all records
    { sort: { donatedAt: 1 } }
  ).toArray();

  const memberIds = [...new Set(rows.map(r => String(r.memberId)))];
  const memberDocs = await camp.find(
    { _id: { $in: memberIds.map(id => { try { return new ObjectId(id); } catch { return id; } }) } },
    { projection: { name: 1, bloodGroup: 1, gender: 1 } }
  ).toArray();
  const byId = new Map(memberDocs.map(m => [String(m._id), m]));

  res.json(rows.map(r => ({
    _id: r._id,
    donatedAt: r.donatedAt,
    notes: r.notes,
    skipped: !!r.skipped,
    member: byId.get(String(r.memberId)) || null,
  })));
});

// ---------- stats ----------
app.get('/api/stats', requireAuth, async (req, res) => {
  const now = new Date();
  const year = Number(req.query.year) || now.getFullYear();
  const start = new Date(year, 0, 1), end = new Date(year + 1, 0, 1);

  const monthlyAgg = await donations.aggregate([
    { $match: { donatedAt: { $gte: start, $lt: end } } },
    { $group: {
      _id: { $month: '$donatedAt' },
      donated: { $sum: { $cond: [{ $ne: ['$skipped', true] }, 1, 0] } },
      skipped: { $sum: { $cond: [{ $eq: ['$skipped', true] }, 1, 0] } },
    }},
  ]).toArray();
  const monthly = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, donated: 0, skipped: 0, count: 0 }));
  monthlyAgg.forEach(m => {
    monthly[m._id - 1].donated = m.donated;
    monthly[m._id - 1].skipped = m.skipped;
    monthly[m._id - 1].count = m.donated + m.skipped;
  });

  const yearlyAgg = await donations.aggregate([
    { $group: { _id: { $year: '$donatedAt' }, count: { $sum: 1 } } },
    { $sort: { _id: -1 } },
  ]).toArray();
  const yearly = yearlyAgg.map(y => ({ year: y._id, count: y.count }));

  const [totalDonations, totalMembers] = await Promise.all([
    donations.countDocuments({}),
    camp.countDocuments({}),
  ]);

  res.json({ year, monthly, yearly, totalDonations, totalMembers });
});

// ---------- health ----------
app.get('/api/health', async (req, res) => {
  try {
    await client.db('admin').command({ ping: 1 });
    res.json({ ok: true, db: 'up' });
  } catch {
    res.status(503).json({ ok: false, db: 'down' });
  }
});

// ---------- static ----------
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname, 'public')));

// ponytail: Vercel wraps the app via api/index.js; only listen when run directly
if (!process.env.VERCEL) {
  app.listen(PORT, () => console.log(`blood-dashboard on http://localhost:${PORT}`));
}
export default app;

// exported for the tiny self-check in test.js
export { ageFromDob, nextEligibleAt, isEligible };
