import { MongoClient } from 'mongodb';
import 'dotenv/config';
const c = new MongoClient(process.env.MONGODB_URI);
await c.connect();
const db = c.db('bloodcamp');
const collections = await db.listCollections().toArray();
console.log('Collections in bloodcamp DB:', collections.map(x => x.name));
for (const col of collections) {
  const n = await db.collection(col.name).countDocuments();
  console.log(`  ${col.name}: ${n} docs`);
  const sample = await db.collection(col.name).findOne();
  console.log('  sample doc:', JSON.stringify(sample, null, 2)?.slice(0, 800));
}
await c.close();
