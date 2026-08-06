// Ponytail self-check: eligibility math only. Runs offline, no Mongo needed.
import assert from 'node:assert/strict';
import { ageFromDob, nextEligibleAt, isEligible } from './server.js';
// NOTE: importing server.js also boots Express -- for a real project, factor
// eligibility into its own file. For this size, running once at CI is fine.

const male26 = new Date('1999-01-01');
assert.equal(ageFromDob(male26) >= 25, true, 'age from dob');

const donated = new Date('2026-01-15');
const nextMale = nextEligibleAt(donated, 'male');
assert.equal(nextMale.getMonth(), 3, 'male +3mo -> April');
const nextFemale = nextEligibleAt(donated, 'female');
assert.equal(nextFemale.getMonth(), 6, 'female +6mo -> July');

assert.equal(isEligible(null), true, 'never donated is eligible');
assert.equal(isEligible(new Date(Date.now() - 1000)), true, 'past date is eligible');
assert.equal(isEligible(new Date(Date.now() + 86400000)), false, 'future date not eligible');

console.log('ok');
process.exit(0);
