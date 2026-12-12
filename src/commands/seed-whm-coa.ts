/**
 * Seeds the WHM Chart of Accounts for the default tenant.
 * Safe to re-run — existing accounts are skipped.
 *
 * Usage:
 *   npm run seed:whm:coa
 *   npm run seed:whm:coa -- --tenant-id=2   (for a non-default tenant)
 */

import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { ComprehensiveSeedService } from '../seed/comprehensive-seed.service';
import { Logger } from '@nestjs/common';

async function run() {
  const tenantArg = process.argv.find((a) => a.startsWith('--tenant-id='));
  const tenantId = tenantArg ? parseInt(tenantArg.split('=')[1], 10) : 1;

  const app = await NestFactory.createApplicationContext(AppModule);
  const seed = app.get(ComprehensiveSeedService);

  try {
    await seed.seedWhmChartOfAccounts(tenantId);
    Logger.log('✅ WHM Chart of Accounts seed complete.');
  } catch (error) {
    Logger.error('❌ COA seed failed:', error);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

run();
