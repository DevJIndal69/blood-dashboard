// Fake bloodcamp registration DB seeder for local dev.
import { MongoClient } from 'mongodb';
import 'dotenv/config';

const { MONGODB_URI, BLOODCAMP_DB = 'bloodcamp', BLOODCAMP_MEMBERS = 'members' } = process.env;
if (!MONGODB_URI) { console.error('Set MONGODB_URI'); process.exit(1); }

const first = ['Aarav','Vivaan','Aditya','Ishaan','Anaya','Diya','Kavya','Riya','Rohan','Priya','Aditi','Karan','Neha','Meera','Arjun'];
const last  = ['Sharma','Verma','Gupta','Iyer','Rao','Nair','Patel','Reddy','Khan','Das','Bose','Shah'];
const groups = ['O+','O-','A+','A-','B+','B-','AB+','AB-'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rDob = () => { const y = 1965 + Math.floor(Math.random() * 45); return new Date(y, Math.floor(Math.random()*12), 1 + Math.floor(Math.random()*28)); };

const c = new MongoClient(MONGODB_URI); await c.connect();
const col = c.db(BLOODCAMP_DB).collection(BLOODCAMP_MEMBERS);
await col.deleteMany({});
const docs = Array.from({ length: 40 }, (_, i) => ({
  name: `${pick(first)} ${pick(last)}`,
  gender: Math.random() < 0.5 ? 'male' : 'female',
  dateOfBirth: rDob(),
  bloodGroup: pick(groups),
  phone: '9' + Math.floor(1e9 + Math.random() * 9e9),
  address: `Camp #${1 + Math.floor(Math.random() * 10)}`,
  createdAt: new Date(),
}));
await col.insertMany(docs);
console.log(`seeded ${docs.length} members into ${BLOODCAMP_DB}.${BLOODCAMP_MEMBERS}`);
await c.close();
