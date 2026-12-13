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
import {
  BudgetStatus,
  BudgetLineItemUnitType,
} from '../budgeting/enums/budget.enum';
import { Tenant } from '../tenants/entities/tenant.entity';
import Group from '../groups/entities/group.entity';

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
 *   15  WH Kalagi          → no budget sheet in workbook
 *   31  WH Mukono Central  → no budget sheet in workbook
 *   43  WH Kungu           → no budget sheet in workbook
 *   45  WH Namafresh       → no budget sheet in workbook
 *   WH Kitetika            → sheet exists but group ID unresolved in Names sheet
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
  16: 'WH KIJABIJJO - 2027 ',
  372: 'WH KITUKUTWE - 2027 Budget Deta',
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
  393: 'WH KYANJA',
  39: 'WHNajjera - 2027 Budget Details',
  40: 'WHBuwambo - 2027 Budget Details',
  42: 'WH Kitikifumba - 2027 Budget De',
  44: '44. WHMawandaRoad',
  46: 'WH SEETA MAGERE 2027 Budget Det',
  48: 'WH Bweyogerere 2027',
  50: 'WH Misindye 2027',
  51: 'WH Ntinda 2027',
  52: 'WH SONDE - 2027 Budget Details',
  53: 'WH Seeta 2027',
  54: 'WH Bulindo 2027',
  164: 'WH MASANAFU ',
};

// ---------------------------------------------------------------------------
// Excel parsing helpers
// ---------------------------------------------------------------------------

interface ParsedLineItem {
  accountCode: string;
  description: string;
  unitType: BudgetLineItemUnitType;
  quantity: number | null;
  unitCost: number | null;
  budgetedAmount: number;
  assumptions: string | null;
}

function extractNumber(cell: ExcelJS.Cell): number {
  const v = cell.value;
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '-' || s === '') return 0;
    return parseFloat(s.replace(/,/g, '')) || 0;
  }
  if (typeof v === 'object') {
    // Formula cell — use result if available
    const fv = v as ExcelJS.CellFormulaValue;
    if (fv.result !== undefined && fv.result !== null) {
      if (typeof fv.result === 'number') return fv.result;
      if (typeof fv.result === 'string') {
        const s = (fv.result as string).trim();
        if (s === '-' || s === '') return 0;
        return parseFloat(s.replace(/,/g, '')) || 0;
      }
    }
    return 0;
  }
  return 0;
}

function extractString(cell: ExcelJS.Cell): string | null {
  const v = cell.value;
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const fv = v as ExcelJS.CellFormulaValue;
    if (fv.result !== undefined && fv.result !== null) {
      return String(fv.result).trim() || null;
    }
  }
  return null;
}

function normalizeUnitType(
  raw: string | number | null,
): BudgetLineItemUnitType {
  if (raw === null || raw === undefined) return BudgetLineItemUnitType.ANNUAL;
  const s = String(raw).toLowerCase().trim();
  if (s.includes('week')) return BudgetLineItemUnitType.WEEKLY;
  if (s.includes('month')) return BudgetLineItemUnitType.MONTHLY;
  if (s.includes('quarter')) return BudgetLineItemUnitType.QUARTERLY;
  if (s.includes('annual') || s.includes('yearly'))
    return BudgetLineItemUnitType.ANNUAL;
  if (s.includes('one') || s.includes('off') || s.includes('once'))
    return BudgetLineItemUnitType.ANNUAL; // ONE_OFF requires expectedMonth which can't be derived from Excel
  return BudgetLineItemUnitType.ANNUAL;
}

/**
 * Maps capital expenditure item descriptions to their A-codes. The budget
 * template treats capex as planned spend (budgeting perspective) but uses
 * asset account codes so purchases can be categorised correctly as assets.
 * "Equipment" is intentionally broad — the template uses a single generic
 * line, so A204 (Music Gear & Equipment) is the closest match for a church.
 */
const CAPITAL_CODE_MAP: Record<string, string> = {
  land: 'A201',
  buildings: 'A202',
  equipment: 'A204',
  'computers & data handling': 'A207',
  'computers and data handling': 'A207',
  'computers & data handling equip': 'A207',
  'computers & data handling equipment': 'A207',
  'furniture & fittings': 'A203',
  'furniture and fittings': 'A203',
  'motor vehicles': 'A213',
  investments: 'A300',
};

/**
 * Maps the fixed income item descriptions used in WHM budget sheets to their
 * Y-codes in the chart of accounts. Income rows carry no code in col1, so
 * matching by normalised description is the only option.
 */
const INCOME_CODE_MAP: Record<string, string> = {
  tithes: 'Y100',
  offertory: 'Y200',
  'arise and build': 'Y400',
  'buy the land': 'Y800',
  donations: 'Y600',
  'other income': 'Y700',
  'investment income': 'Y900',
  'products & services': 'Y500',
  'products and services': 'Y500',
};

const SKIP_DESCRIPTIONS = new Set([
  'sub-total',
  'total assets',
  'total income',
  'total garage',
  'total oikos',
  'total baptism',
  'total  baptism',
  'total family & care',
  'total next generation',
  'total administration',
  'total staff costs',
  "total pastor's office",
  'total media & comms',
  'total events',
  'total gifts to other ministries',
  'total expenditure',
  'grand total',
  'capital expenditure',
  'income',
  'expenditure',
  'garage',
  'oikos',
  'next steps & alpha',
  'family & care',
  'next generation',
  'administration',
  'staff costs',
  "pastor's office",
  'media & comms',
  'events',
  'gifts to other ministries',
]);

function shouldSkipDescription(desc: string): boolean {
  const lower = desc.toLowerCase().trim();
  if (SKIP_DESCRIPTIONS.has(lower)) return true;
  if (lower.startsWith('total ')) return true;
  if (lower.startsWith('sub-total')) return true;
  return false;
}

function parseBudgetSheet(ws: ExcelJS.Worksheet): ParsedLineItem[] {
  const items: ParsedLineItem[] = [];
  let currentCode: string | null = null;
  let inCapitalExpenditure = false;
  let inIncome = false;
  let inExpenditure = false;
  let sortOrder = 0;

  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const col1 = row.getCell(1).value;
    const col2 = extractString(row.getCell(2));
    const col3 = row.getCell(3).value; // unit type (string or number)
    const col4 = extractNumber(row.getCell(4)); // quantity
    const col5 = extractNumber(row.getCell(5)); // unit cost
    const col6 = extractNumber(row.getCell(6)); // total cost
    const col7 = extractString(row.getCell(7)); // assumptions

    // Detect CAPITAL EXPENDITURE section header (col1 varies across sheets)
    if (col2 && col2.toLowerCase().trim() === 'capital expenditure') {
      inCapitalExpenditure = true;
      inIncome = false;
      inExpenditure = false;
      continue;
    }

    // Detect INCOME section header: blank col1, col2 = "INCOME"
    if (!col1 && col2 && col2.toLowerCase().trim() === 'income') {
      inCapitalExpenditure = false;
      inIncome = true;
      inExpenditure = false;
      continue;
    }

    // Detect EXPENDITURE section header: blank col1, col2 = "EXPENDITURE"
    if (!col1 && col2 && col2.toLowerCase().trim() === 'expenditure') {
      inCapitalExpenditure = false;
      inIncome = false;
      inExpenditure = true;
      continue;
    }

    // Detect E-code section header: col1 is a string like "E100", "E200"
    if (typeof col1 === 'string' && /^E\d+$/.test(col1.trim())) {
      currentCode = col1.trim();
      inCapitalExpenditure = false;
      inIncome = false;
      inExpenditure = true;
      continue;
    }

    // Detect E-code sub-section header: col1 is a number >= 100 (like 110, 120)
    if (typeof col1 === 'number' && col1 >= 100 && col1 < 10000) {
      currentCode = `E${col1}`;
      inCapitalExpenditure = false;
      inIncome = false;
      inExpenditure = true;
      continue;
    }

    // Skip until we enter a known section
    if (!inCapitalExpenditure && !inIncome && !inExpenditure) continue;

    // Skip rows with no description
    if (!col2) continue;

    // Skip section/total/subtotal labels
    if (shouldSkipDescription(col2)) continue;

    if (inCapitalExpenditure) {
      // Capital expenditure rows carry no A-code in col1; map by description.
      // These are budgeted as spend but use asset codes so actual purchases
      // can be categorised correctly on the chart of accounts.
      const aCode = CAPITAL_CODE_MAP[col2.toLowerCase().trim()];
      if (!aCode) continue; // unknown description — CAPITAL_CODE_MAP filters summary labels

      const amount = col6 !== 0 ? col6 : col4 * col5;
      if (amount === 0) continue;

      items.push({
        accountCode: aCode,
        description: col2,
        unitType: normalizeUnitType(
          typeof col3 === 'number' || typeof col3 === 'string' ? col3 : null,
        ),
        quantity: col4 > 0 ? col4 : null,
        unitCost: col5 > 0 ? col5 : null,
        budgetedAmount: amount,
        assumptions: col7,
      });
      sortOrder++;
    } else if (inIncome) {
      // Income rows carry no account code in col1; map by description.
      const yCode = INCOME_CODE_MAP[col2.toLowerCase().trim()];
      if (!yCode) continue; // unknown description (e.g. "Total Income")

      // Some sheets put amount only in col6; Sonde-style sheets use col4*col5.
      const amount = col6 !== 0 ? col6 : col4 * col5;
      if (amount === 0) continue;

      items.push({
        accountCode: yCode,
        description: col2,
        unitType: BudgetLineItemUnitType.ANNUAL,
        quantity: null,
        unitCost: null,
        budgetedAmount: amount,
        assumptions: col7,
      });
      sortOrder++;
    } else {
      // Skip section summary rows: non-zero total but no qty and no unit_cost.
      // This catches Sub-totals, "Total Garage", section-name summaries, and
      // "UNALLOCATED INCOME / (DEFICIT)" rows that share that shape.
      if (col4 === 0 && col5 === 0 && col6 > 0) continue;

      // Skip items with zero budgeted amount (line not filled in)
      const computedAmount = col6 !== 0 ? col6 : col4 * col5;
      if (computedAmount === 0) continue;

      items.push({
        accountCode: currentCode ?? 'E100',
        description: col2,
        unitType: normalizeUnitType(
          typeof col3 === 'number' || typeof col3 === 'string' ? col3 : null,
        ),
        quantity: col4 > 0 ? col4 : null,
        unitCost: col5 > 0 ? col5 : null,
        budgetedAmount: computedAmount,
        assumptions: col7,
      });
      sortOrder++;
    }
  }

  return items;
}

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
    const items = parseBudgetSheet(ws);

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
