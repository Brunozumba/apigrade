import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules exists and enforces all Eight Pillars & Dirty Dozen guards', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

  // Pillar 0: Default deny safety net
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);

  // Every collection in firebase-blueprint.json has an explicit match block
  for (const collectionPath of Object.keys(blueprint.firestore)) {
    assert.ok(
      rules.includes(`match ${collectionPath}`),
      `Missing security rule match block for collection ${collectionPath}`
    );
  }

  // Dirty Dozen #1 & #10: ownerId enforced on create and immutable on update
  assert.match(rules, /incoming\(\)\.ownerId == request\.auth\.uid/);
  assert.match(rules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);

  // Dirty Dozen #2 & #3: No self-privilege escalation on user signup or update
  assert.match(rules, /incoming\(\)\.role == 'user'/);
  assert.match(rules, /incoming\(\)\.planId == 'starter'/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['fullName', 'updatedAt'\]\)/);

  // Dirty Dozen #4: Shadow fields blocked via hasOnly on every entity blueprint
  assert.ok((rules.match(/data\.keys\(\)\.hasOnly\(/g) || []).length >= 8);

  // Dirty Dozen #5: Secondary API enforces parent primary API ownership via exists() + get()
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/primary_apis\/\$\(incoming\(\)\.primaryApiId\)\)/);
  assert.match(rules, /get\(\/databases\/\$\(database\)\/documents\/primary_apis\/\$\(incoming\(\)\.primaryApiId\)\)\.data\.ownerId == request\.auth\.uid/);

  // Dirty Dozen #6: Path variable ID poisoning guard
  assert.match(rules, /function isValidId\(id\)/);
  assert.match(rules, /id\.size\(\) <= 128/);

  // Dirty Dozen #7: PII isolation on /users/{userId}
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*allow get: if isSignedIn\(\) && isValidId\(userId\) && \(isOwner\(userId\) \|\| isAdmin\(\)\);/);
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*allow list: if isAdmin\(\);/);

  // Dirty Dozen #8: Email verification gate enforced
  assert.match(rules, /request\.auth\.token\.email_verified == true/);

  // Dirty Dozen #9: Bounded event arrays with element type guard
  assert.match(rules, /arr\.size\(\) <= 25/);
  assert.match(rules, /arr\[0\] is string/);

  // Dirty Dozen #11: Temporal integrity via request.time
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);

  // Dirty Dozen #12: Terminal state locks on resolved tickets and delivered logs
  assert.match(rules, /existing\(\)\.status != 'resolved'/);
  assert.match(rules, /existing\(\)\.status != 'delivered'/);
});
