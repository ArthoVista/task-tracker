import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

describe('Google Ads manual sync idempotency retry safety', () => {
  const srcPath = path.resolve(
    process.cwd(),
    'features/marketing/services/integrations.service.ts'
  );
  const src = fs.readFileSync(srcPath, 'utf8');

  it('preserves COMPLETED and RUNNING duplicate protection', () => {
    assert.match(
      src,
      /existingSync\.status === 'COMPLETED' \|\| existingSync\.status === 'RUNNING'/
    );
  });

  it('atomically claims FAILED sync logs with workspaceId scoping instead of calling create()', () => {
    assert.match(src, /if \(existingSync\.status === 'FAILED'\)/);
    assert.match(src, /prisma\.marketingSyncLog\.updateMany\(/);
    assert.match(src, /workspaceId: context\.workspaceId/);
    assert.match(src, /status: 'FAILED'/);
    assert.match(src, /status: 'RUNNING'/);
    assert.match(src, /errorSummary: ''/);
    assert.match(src, /completedAt: null/);
    assert.match(src, /if \(claimed\.count === 0\)/);
  });

  it('creates a new sync log only when no existing record was claimed', () => {
    assert.match(src, /if \(!syncLogId\) \{\s*const syncLog = await prisma\.marketingSyncLog\.create\(/);
  });

  it('never references out-of-scope syncLog.id when updating sync status', () => {
    assert.doesNotMatch(src, /where:\s*\{\s*id:\s*syncLog\.id\s*\}/);
  });
});
