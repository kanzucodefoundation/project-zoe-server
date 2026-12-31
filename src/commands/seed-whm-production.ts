/**
 * Production reset + seed for Worship Harvest.
 *
 * Steps:
 *   1. Clears ALL data (groups, users, contacts, reports, roles, categories)
 *   2. Seeds baseline: tenant → roles → group categories
 *   3. Seeds WHM group tree: Worship Harvest (Movement) → 6 Regions → 37 FOBs → locations
 *   4. Creates your personal admin account (prompted at runtime — nothing hardcoded)
 *
 * Usage:
 *   npm run seed:whm:production
 *   npm run seed:whm:production -- --no-clear   (skip wipe; add/update on top of existing data)
 *   npm run seed:whm:production -- --no-admin   (skip admin account creation)
 */

import * as readline from 'readline';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { ComprehensiveSeedService } from '../seed/comprehensive-seed.service';
import { WhmGroupTreeSeedService } from '../seed/whm/whm-group-tree.seed';
import { SeedService } from '../seed/seed.service';
import { Logger } from '@nestjs/common';
import { Connection } from 'typeorm';

async function promptAdminCredentials(): Promise<{
  email: string;
  firstName: string;
  lastName: string;
  password: string;
}> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const ask = (q: string): Promise<string> =>
    new Promise((resolve) => rl.question(q, (a) => resolve(a.trim())));

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(' Create your admin account');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const firstName = await ask('  First name  : ');
  const lastName = await ask('  Last name   : ');
  const email = await ask('  Email       : ');
  const password = await ask('  Password    : ');

  rl.close();
  console.log('');

  if (!firstName || !lastName || !email || !password) {
    throw new Error('All admin fields are required');
  }
  return { firstName, lastName, email, password };
}

async function run() {
  const noClear = process.argv.includes('--no-clear');
  const skipAdmin = process.argv.includes('--no-admin');

  // Collect admin credentials before starting the app (keeps stdin clean)
  let adminCredentials: Awaited<
    ReturnType<typeof promptAdminCredentials>
  > | null = null;
  if (!skipAdmin) {
    adminCredentials = await promptAdminCredentials();
  }

  const app = await NestFactory.createApplicationContext(AppModule);
  const comprehensiveSeed = app.get(ComprehensiveSeedService);
  const groupTreeSeed = app.get(WhmGroupTreeSeedService);

  try {
    if (noClear) {
      Logger.log(
        '⏭️  --no-clear: skipping database wipe, adding/updating on top of existing data',
      );
    } else {
      Logger.log('🧹 Clearing all existing data...');
      await comprehensiveSeed.clearAll();
      Logger.log('✅ Database cleared');
    }

    Logger.log('🏢 Seeding tenant...');
    const tenant = await comprehensiveSeed.ensureDefaultTenant();

    Logger.log('🔐 Seeding roles...');
    await comprehensiveSeed.seedRoles();

    Logger.log('📂 Seeding group categories...');
    await comprehensiveSeed.seedGroupCategories();

    Logger.log(
      '🌲 Seeding group tree (Movement → Regions → FOBs → Locations)...',
    );
    await groupTreeSeed.seedGroupTree();

    if (adminCredentials) {
      Logger.log('👤 Creating admin account...');
      await comprehensiveSeed.seedAdminUser(adminCredentials);
      await groupTreeSeed.assignAdminToMovement(adminCredentials.email);
    }

    Logger.log('🛡️  Seeding starter roles and Tenant Admin assignments...');
    await app
      .get(SeedService)
      .seedAuthorization(app.get(Connection), tenant.id);

    Logger.log('\n✅ Production seed complete.');
    Logger.log('   Worship Harvest → 6 Regions → 37 FOBs → locations');
    if (adminCredentials) {
      Logger.log(
        '   Admin account ready — use the credentials you entered to log in.',
      );
    }
  } catch (error) {
    Logger.error('❌ Production seed failed:', error);
    process.exitCode = 1; // let finally run so app.close() still executes
  } finally {
    await app.close();
  }
}

run();
