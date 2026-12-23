/**
 * import-budgets-2027.ts
 * ----------------------
 * Reads GKE_Pastors_2027_Budgets.xlsx (must be in the project root) and
 * creates Budget + BudgetLineItem records for each WHM location.
 *
 * Both INCOME rows (mapped to Y-codes) and EXPENDITURE rows (E-codes) with a
 * non-zero budgeted amount are imported. Income items use a fixed
 * description→Y-code lookup because the sheets carry no code in col1 for
 * the income section. Idempotent: skips any (tenant, groupId, fiscalYear=2027)
 * that already exists.
 *
 * Run (dry-run first to verify):
 *   npm run import:whm:budgets:2027 -- --dry-run
 *   npm run import:whm:budgets:2027
 *   npm run import:whm:budgets:2027 -- --tenant-id=2
 *   npm run import:whm:budgets:2027 -- --only=52        (single location by groupId)
 */

import 'reflect-metadata';
import * as path from 'path';
import * as ExcelJS from 'exceljs';
import { NestFactory } from '@nestjs/core';
import { Connection, In } from 'typeorm';
import { AppModule } from '../app.module';
import { Budget } from '../budgeting/entities/budget.entity';
import { BudgetLineItem } from '../budgeting/entities/budget-line-item.entity';
import { BudgetStatus } from '../budgeting/enums/budget.enum';
import { Tenant } from '../tenants/entities/tenant.entity';
import Group from '../groups/entities/group.entity';
import { parseWhmSheet } from '../budgeting/sheet-templates/whm-standard.template';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const EXCEL_PATH = path.resolve(process.cwd(), 'GKE_Pastors_2027_Budgets.xlsx');
const FISCAL_YEAR = 2027;

/**
 * Maps WHM group IDs to the exact sheet name in GKE_Pastors_2027_Budgets.xlsx.
 * Only "Details" sheets are included; Summary sheets are skipped.
 *
 * Missing from this map (no sheet found, or no matching group ID):
 *   31  WH Mukono Central  → no budget sheet in workbook
 *   43  WH Kungu           → no budget sheet in workbook
 *   WH Nagalama            → sheet exists but group not found in Groups lookup
 *   WH Kiwanga (49)        → sheet exists but all expenditure amounts are 0
 */
const LOCATION_SHEET_MAP: Record<number, string> = {
  6: 'WH Kabembe Budget 2027',
  7: 'WH KAYUNGA 2027 Budget Details',
  8: 'WH KITO KISOOBA Budget Details ',
  9: 'WH LUGAZI Budget 2027 Details',
  10: 'WH MUKONO 2027 Budget Details ',
  11: 'WH Mukono City Budget Details 2',
  13: 'WH NTAWO Budget Detail 2027',
  15: 'Sheet6_conflict2091763134',
  16: 'WH KIJABIJJO - 2027 ',
  17: 'WH KITUKUTWE - 2027 Budget Deta',
  18: 'WH NABUSUGWE - 2027 ',
  19: 'WH Nakasajja - 2027 Budget Deta',
  20: 'WH NAKWERO - 2027 ',
  21: 'WH Nsasa - 2027 Budget Details',
  22: 'WH Kimwanyi - 2027 Budget Detai',
  24: 'WHKasubi',
  26: 'WH Mengo',
  28: 'WH Nkumba',
  30: 'WH Kisoga',
  32: 'WH Namataba',
  33: 'WH Nkokonjeru',
  34: 'WH Kyetume ',
  36: 'WH Kira - 2027',
  37: '2027 Budget Details - Kulambiro',
  38: 'WH KYANJA',
  39: 'WHNajjera - 2027 Budget Details',
  40: 'WHBuwambo - 2027 Budget Details',
  42: 'WH Kitikifumba - 2027 Budget De',
  44: '44. WHMawandaRoad',
  45: 'WH Namafresh - 2027 Budget',
  46: 'WH SEETA MAGERE 2027 Budget Det',
  48: 'WH Bweyogerere 2027',
  50: 'WH Misindye 2027',
  51: 'WH Ntinda 2027',
  52: 'WH SONDE - 2027 Budget Details',
  53: 'WH Seeta 2027',
  54: 'WH Bulindo 2027',
  164: 'WH MASANAFU ',
  537: 'WH Kitetika ',
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function run() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  const tenantArg = args.find((a) => a.startsWith('--tenant-id='));
  const tenantIdRaw = tenantArg ? parseInt(tenantArg.split('=')[1], 10) : 1;
  if (isNaN(tenantIdRaw) || tenantIdRaw <= 0) {
    console.error('  ✗ --tenant-id must be a positive integer');
    process.exit(1);
  }
  const tenantId = tenantIdRaw;

  const onlyArg = args.find((a) => a.startsWith('--only='));
  const onlyGroupId = onlyArg ? parseInt(onlyArg.split('=')[1], 10) : null;
  if (onlyGroupId !== null && (isNaN(onlyGroupId) || onlyGroupId <= 0)) {
    console.error('  ✗ --only must be a positive integer');
    process.exit(1);
  }

  console.log(`📊 Budget import 2027 | tenant=${tenantId} | dry-run=${dryRun}`);
  if (onlyGroupId) console.log(`   → Filtering to groupId=${onlyGroupId}`);

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const conn = app.get(Connection);
  const budgetRepo = conn.getRepository(Budget);
  const lineItemRepo = conn.getRepository(BudgetLineItem);
  const groupRepo = conn.getRepository(Group);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(EXCEL_PATH);
  console.log(`📂 Loaded workbook: ${EXCEL_PATH}`);

  const sheetNames = new Set(wb.worksheets.map((ws) => ws.name));
  const locations = Object.entries(LOCATION_SHEET_MAP)
    .map(([gid, sheet]) => ({ groupId: parseInt(gid, 10), sheet }))
    .filter((e) => !onlyGroupId || e.groupId === onlyGroupId);

  // Verify all group IDs belong to the target tenant before importing anything
  const locationGroupIds = locations.map((l) => l.groupId);
  const ownedGroups = await groupRepo.find({
    where: { id: In(locationGroupIds), tenant: { id: tenantId } },
    select: ['id'],
  });
  const ownedGroupIds = new Set(ownedGroups.map((g) => g.id));
  const unownedGroupIds = locationGroupIds.filter(
    (id) => !ownedGroupIds.has(id),
  );
  if (unownedGroupIds.length > 0) {
    console.error(
      `  ✗ Group IDs [${unownedGroupIds.join(
        ', ',
      )}] do not belong to tenant ${tenantId}.`,
    );
    console.error('  Aborting — check LOCATION_SHEET_MAP or use --tenant-id.');
    await app.close();
    process.exit(1);
  }

  let created = 0;
  let skipped = 0;
  let empty = 0;
  let errors = 0;

  for (const { groupId, sheet } of locations) {
    if (!sheetNames.has(sheet)) {
      console.warn(
        `  ⚠  groupId=${groupId}: sheet "${sheet}" not found — skipping`,
      );
      errors++;
      continue;
    }

    const ws = wb.getWorksheet(sheet);
    const { lineItems: items } = parseWhmSheet(ws);

    if (items.length === 0) {
      console.log(
        `  ○  groupId=${groupId} (${sheet}): 0 non-zero items — skipping`,
      );
      empty++;
      continue;
    }

    // Idempotency check
    const existing = await budgetRepo.findOne({
      where: { tenant: { id: tenantId }, groupId, fiscalYear: FISCAL_YEAR },
    });
    if (existing) {
      console.log(
        `  ⏭  groupId=${groupId} (${sheet}): budget already exists (id=${existing.id}) — skipping`,
      );
      skipped++;
      continue;
    }

    console.log(
      `  ${dryRun ? '[DRY]' : '+'} groupId=${groupId} (${sheet}): ${
        items.length
      } line items`,
    );

    if (!dryRun) {
      await conn.transaction(async (manager) => {
        const budget = new Budget();
        budget.tenant = { id: tenantId } as Tenant;
        budget.groupId = groupId;
        budget.fiscalYear = FISCAL_YEAR;
        budget.fiscalYearStartMonth = 1;
        budget.currency = 'UGX';
        budget.status = BudgetStatus.DRAFT;

        const savedBudget = await manager.save(budget);

        const lineItems = items.map((item, idx) => {
          const li = new BudgetLineItem();
          li.budget = savedBudget;
          li.accountCode = item.accountCode;
          li.description = item.description;
          li.unitType = item.unitType;
          li.quantity = item.quantity;
          li.unitCost = item.unitCost;
          li.budgetedAmount = item.budgetedAmount;
          li.previousYearExpenditure = item.previousYearExpenditure;
          li.assumptions = item.assumptions;
          li.sortOrder = idx;
          return li;
        });

        await manager.save(lineItems);
      });
    }

    created++;
  }

  console.log('');
  console.log('=== Import complete ===');
  console.log(
    `  Created : ${created} budgets${
      dryRun ? ' (dry run — nothing written)' : ''
    }`,
  );
  console.log(`  Skipped : ${skipped} already exist`);
  console.log(`  Empty   : ${empty} had 0 non-zero items`);
  console.log(`  Errors  : ${errors} sheet not found`);

  await app.close();
}

run().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
