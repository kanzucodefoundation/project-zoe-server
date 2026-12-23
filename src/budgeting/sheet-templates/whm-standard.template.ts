/**
 * WHM-specific budget sheet template.
 *
 * Parses the standard column layout used across WHM location budget sheets:
 *   col A — account code (blank for income/capex rows; "E110" etc. for section headers)
 *   col B — description / section header
 *   col C — unit type (Monthly, Annual, etc.)
 *   col D — quantity
 *   col E — unit cost
 *   col F — total / budgeted amount (or computed from D×E)
 *   col G — previous year's expenditure, e.g. "2026 EXPENDITURE" on a 2027 budget
 *           (reference only; rows with just this figure import with a budget of 0)
 *   col H — assumptions / notes
 *
 * Older sheets have no previous-year column and keep assumptions in col G; the
 * parser tells the two layouts apart by the col G header.
 *
 * INCOME_CODE_MAP and CAPITAL_CODE_MAP are derived from WHM's chart of accounts
 * (Y-codes = income, A-codes = assets/capex). They are intentionally hardcoded here
 * rather than queried from the DB because WHM's CoA is stable and the mapping is a
 * template concern, not a runtime one.
 *
 * To support a second tenant's template format:
 *   1. Create a sibling file (e.g. `xyz-standard.template.ts`) exporting
 *      `parseXyzSheet()` and `generateXyzTemplate()` with the same signatures.
 *   2. Extract a shared `BudgetSheetTemplate` interface from the two concrete
 *      shapes and add a registry map in `index.ts`.
 *   3. The parse-sheet and sheet-template endpoints accept a `templateName`
 *      param — wire it to the registry lookup.
 *   4. A future implementation could query the tenant's live CoA instead of
 *      hardcoding the maps — `ChartOfAccount` is already tenant-scoped.
 */

import * as ExcelJS from 'exceljs';
import { BudgetLineItemUnitType } from '../enums/budget.enum';

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export interface ParsedLineItem {
  accountCode: string;
  description: string;
  unitType: BudgetLineItemUnitType;
  quantity: number | null;
  unitCost: number | null;
  budgetedAmount: number;
  previousYearExpenditure: number | null;
  assumptions: string | null;
}

export interface ParseSheetResult {
  lineItems: ParsedLineItem[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// WHM account code maps
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Cell helpers
// ---------------------------------------------------------------------------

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

/** Like extractNumber, but blank or non-numeric cells are null rather than 0. */
function extractOptionalNumber(cell: ExcelJS.Cell): number | null {
  const n = extractNumber(cell);
  if (n !== 0) return n;
  const s = extractString(cell);
  return s === '-' || (s !== null && Number(s) === 0) ? 0 : null;
}

function extractString(cell: ExcelJS.Cell): string | null {
  const v = cell.value;
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const fv = v as ExcelJS.CellFormulaValue;
    if (fv.result !== undefined && fv.result !== null)
      return String(fv.result).trim() || null;
  }
  return null;
}

function shouldSkipDescription(desc: string): boolean {
  const lower = desc.toLowerCase().trim();
  if (SKIP_DESCRIPTIONS.has(lower)) return true;
  if (lower.startsWith('total ')) return true;
  if (lower.startsWith('sub-total')) return true;
  return false;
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
    return BudgetLineItemUnitType.ANNUAL;
  return BudgetLineItemUnitType.ANNUAL;
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

const PREVIOUS_YEAR_HEADER = /^\d{4}\s+expenditure$/i;

/** Whether col G is "<year> EXPENDITURE" (assumptions in H) or, on older sheets, assumptions. */
function hasPreviousYearColumn(ws: ExcelJS.Worksheet): boolean {
  for (let r = 1; r <= ws.rowCount; r++) {
    const header = extractString(ws.getRow(r).getCell(7));
    if (header && PREVIOUS_YEAR_HEADER.test(header)) return true;
  }
  return false;
}

export function parseWhmSheet(ws: ExcelJS.Worksheet): ParseSheetResult {
  const items: ParsedLineItem[] = [];
  const warnings: string[] = [];
  let currentCode: string | null = null;
  let inCapitalExpenditure = false;
  let inIncome = false;
  let inExpenditure = false;

  const hasPreviousYear = hasPreviousYearColumn(ws);
  const assumptionsColumn = hasPreviousYear ? 8 : 7;
  const negativePreviousYearDescriptions: string[] = [];
  const skippedIncomeDescriptions: string[] = [];
  const skippedCapexDescriptions: string[] = [];

  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const col1 = row.getCell(1).value;
    const col2 = extractString(row.getCell(2));
    const col3 = row.getCell(3).value;
    const col4 = extractNumber(row.getCell(4));
    const col5 = extractNumber(row.getCell(5));
    const col6 = extractNumber(row.getCell(6));
    const assumptions = extractString(row.getCell(assumptionsColumn));

    if (col2 && col2.toLowerCase().trim() === 'capital expenditure') {
      inCapitalExpenditure = true;
      inIncome = false;
      inExpenditure = false;
      continue;
    }
    if (!col1 && col2 && col2.toLowerCase().trim() === 'income') {
      inCapitalExpenditure = false;
      inIncome = true;
      inExpenditure = false;
      continue;
    }
    if (!col1 && col2 && col2.toLowerCase().trim() === 'expenditure') {
      inCapitalExpenditure = false;
      inIncome = false;
      inExpenditure = true;
      continue;
    }
    if (typeof col1 === 'string' && /^E\d+$/.test(col1.trim())) {
      currentCode = col1.trim();
      inCapitalExpenditure = false;
      inIncome = false;
      inExpenditure = true;
      continue;
    }
    if (typeof col1 === 'number' && col1 >= 100 && col1 < 10000) {
      currentCode = `E${col1}`;
      inCapitalExpenditure = false;
      inIncome = false;
      inExpenditure = true;
      continue;
    }

    if (!inCapitalExpenditure && !inIncome && !inExpenditure) continue;
    if (!col2) continue;
    if (shouldSkipDescription(col2)) continue;

    let previousYearExpenditure = hasPreviousYear
      ? extractOptionalNumber(row.getCell(7))
      : null;
    if (previousYearExpenditure < 0) {
      negativePreviousYearDescriptions.push(col2);
      previousYearExpenditure = null;
    }

    if (inCapitalExpenditure) {
      const aCode = CAPITAL_CODE_MAP[col2.toLowerCase().trim()];
      if (!aCode) {
        skippedCapexDescriptions.push(col2);
        continue;
      }
      const amount = col6 !== 0 ? col6 : col4 * col5;
      if (amount === 0 && !previousYearExpenditure) continue;
      items.push({
        accountCode: aCode,
        description: col2,
        unitType: normalizeUnitType(
          typeof col3 === 'number' || typeof col3 === 'string' ? col3 : null,
        ),
        quantity: col4 > 0 ? col4 : null,
        unitCost: col5 > 0 ? col5 : null,
        budgetedAmount: amount,
        previousYearExpenditure,
        assumptions,
      });
    } else if (inIncome) {
      const yCode = INCOME_CODE_MAP[col2.toLowerCase().trim()];
      if (!yCode) {
        skippedIncomeDescriptions.push(col2);
        continue;
      }
      const amount = col6 !== 0 ? col6 : col4 * col5;
      if (amount === 0 && !previousYearExpenditure) continue;
      items.push({
        accountCode: yCode,
        description: col2,
        unitType: BudgetLineItemUnitType.ANNUAL,
        quantity: null,
        unitCost: null,
        budgetedAmount: amount,
        previousYearExpenditure,
        assumptions,
      });
    } else {
      // Skip section summary rows: non-zero total but no qty and no unit cost
      if (col4 === 0 && col5 === 0 && col6 > 0) continue;
      const computedAmount = col6 !== 0 ? col6 : col4 * col5;
      if (computedAmount === 0 && !previousYearExpenditure) continue;
      items.push({
        accountCode: currentCode ?? 'E100',
        description: col2,
        unitType: normalizeUnitType(
          typeof col3 === 'number' || typeof col3 === 'string' ? col3 : null,
        ),
        quantity: col4 > 0 ? col4 : null,
        unitCost: col5 > 0 ? col5 : null,
        budgetedAmount: computedAmount,
        previousYearExpenditure,
        assumptions,
      });
    }
  }

  if (skippedIncomeDescriptions.length > 0) {
    warnings.push(
      `${
        skippedIncomeDescriptions.length
      } income row(s) skipped — descriptions not recognised: ${skippedIncomeDescriptions
        .map((d) => `"${d}"`)
        .join(', ')}`,
    );
  }
  if (skippedCapexDescriptions.length > 0) {
    warnings.push(
      `${
        skippedCapexDescriptions.length
      } capital expenditure row(s) skipped — descriptions not recognised: ${skippedCapexDescriptions
        .map((d) => `"${d}"`)
        .join(', ')}`,
    );
  }
  if (negativePreviousYearDescriptions.length > 0) {
    warnings.push(
      `${
        negativePreviousYearDescriptions.length
      } negative previous-year figure(s) ignored: ${negativePreviousYearDescriptions
        .map((d) => `"${d}"`)
        .join(', ')}`,
    );
  }
  if (items.length === 0) {
    warnings.push(
      'No items could be parsed. Check that the sheet follows the WHM budget template format ' +
        '(INCOME / EXPENDITURE / CAPITAL EXPENDITURE section headers in column B).',
    );
  }

  return { lineItems: items, warnings };
}

// ---------------------------------------------------------------------------
// Template generator
// ---------------------------------------------------------------------------

const INCOME_ROWS = [
  'Tithes',
  'Offertory',
  'Arise and Build',
  'Donations',
  'Buy The Land',
  'Products & Services',
  'Investment Income',
  'Other Income',
];

const EXPENDITURE_GROUPS: {
  code: string;
  label: string;
  examples: string[];
}[] = [
  {
    code: 'E110',
    label: 'Garage',
    examples: ['Garage Rent', 'Communication', 'Cleaning & Bathroom Supplies'],
  },
  {
    code: 'E120',
    label: 'Audio Visual',
    examples: [
      'Equipment Hire',
      'Equipment Spares & Repairs',
      'Generator Fuel',
    ],
  },
  {
    code: 'E130',
    label: 'Pulpit',
    examples: ["Preacher's Honorarium"],
  },
  {
    code: 'E140',
    label: 'Oikos',
    examples: ['Garage Bussing', 'Garage Drinks & Snacks', 'Holy Communion'],
  },
  {
    code: 'E150',
    label: 'Next Generation',
    examples: ["Harvest Kids' Study Materials"],
  },
  {
    code: 'E210',
    label: 'Next Steps & Alpha',
    examples: ['Meals & Refreshments'],
  },
  { code: 'E300', label: 'Baptism', examples: ['Baptism Pool'] },
  {
    code: 'E410',
    label: 'Family & Care',
    examples: ['Home Care Visits', 'Support to Church Members'],
  },
  {
    code: 'E510',
    label: 'Events',
    examples: ["Harvest Kids' Christmas Party"],
  },
  {
    code: 'E610',
    label: 'Administration',
    examples: ['Electricity', 'Internet Service', 'Garbage Collection'],
  },
  {
    code: 'E630',
    label: 'Transport',
    examples: ['Other Transport Costs (Boda, Taxi, Uber)'],
  },
  {
    code: 'E650',
    label: "Pastor's Office",
    examples: ['Appreciation Breakfast/Dinner'],
  },
  {
    code: 'E900',
    label: 'Media & Comms',
    examples: ['Printed Materials and Products'],
  },
];

const CAPEX_ROWS = [
  'Land',
  'Buildings',
  'Equipment',
  'Computers & Data Handling',
  'Furniture & Fittings',
  'Motor Vehicles',
  'Investments',
];

export function generateWhmTemplate(fiscalYear: number): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Project Zoe';
  const ws = wb.addWorksheet('Budget');

  ws.columns = [
    { key: 'a', width: 10 },
    { key: 'b', width: 42 },
    { key: 'c', width: 14 },
    { key: 'd', width: 10 },
    { key: 'e', width: 14 },
    { key: 'f', width: 16 },
    { key: 'g', width: 20 },
    { key: 'h', width: 36 },
  ];

  const HEADER_FILL: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1F3864' },
  };
  const SECTION_FILL: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFD6E4F0' },
  };
  const GROUP_FILL: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEFF7FB' },
  };

  let r = 1;

  // Title row
  const titleRow = ws.getRow(r++);
  titleRow.getCell(1).value = 'WHM Budget Template';
  titleRow.getCell(1).font = {
    bold: true,
    size: 14,
    color: { argb: 'FF1F3864' },
  };
  ws.mergeCells(`A${r - 1}:H${r - 1}`);

  // Instruction row
  const instrRow = ws.getRow(r++);
  instrRow.getCell(1).value =
    'Income & Capital Expenditure: enter amount in the Total column. ' +
    'Expenditure: enter Qty and Unit Cost (Total auto-calculates). Delete unused rows before uploading.';
  instrRow.getCell(1).font = {
    italic: true,
    size: 9,
    color: { argb: 'FF666666' },
  };
  ws.mergeCells(`A${r - 1}:H${r - 1}`);

  r++; // blank spacer

  // Column headers
  const colHeaderRow = ws.getRow(r++);
  [
    'Code',
    'Description',
    'Unit Type',
    'Qty',
    'Unit Cost',
    'Total',
    `${fiscalYear - 1} EXPENDITURE`,
    'Assumptions',
  ].forEach((h, i) => {
    const cell = colHeaderRow.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = HEADER_FILL;
    cell.alignment = { horizontal: i > 1 ? 'center' : 'left' };
  });

  r++; // blank spacer

  // ── INCOME ──────────────────────────────────────────────────────────────
  const incomeHeaderRow = ws.getRow(r++);
  incomeHeaderRow.getCell(2).value = 'INCOME';
  incomeHeaderRow.getCell(2).font = { bold: true };
  incomeHeaderRow.getCell(2).fill = SECTION_FILL;
  for (let c = 1; c <= 8; c++) {
    ws.getRow(r - 1).getCell(c).fill = SECTION_FILL;
  }

  for (const desc of INCOME_ROWS) {
    const row = ws.getRow(r++);
    row.getCell(2).value = desc;
    row.getCell(3).value = 'Annual';
    row.getCell(3).alignment = { horizontal: 'center' };
    row.getCell(6).numFmt = '#,##0';
    row.getCell(7).numFmt = '#,##0';
  }

  r++; // blank spacer

  // ── EXPENDITURE ─────────────────────────────────────────────────────────
  const expHeaderRow = ws.getRow(r++);
  expHeaderRow.getCell(2).value = 'EXPENDITURE';
  expHeaderRow.getCell(2).font = { bold: true };
  for (let c = 1; c <= 8; c++) {
    ws.getRow(r - 1).getCell(c).fill = SECTION_FILL;
  }

  for (const group of EXPENDITURE_GROUPS) {
    // E-code group header row
    const groupRow = ws.getRow(r++);
    groupRow.getCell(1).value = group.code;
    groupRow.getCell(1).font = { bold: true, color: { argb: 'FF1F3864' } };
    groupRow.getCell(2).value = group.label;
    groupRow.getCell(2).font = { bold: true };
    for (let c = 1; c <= 8; c++) {
      groupRow.getCell(c).fill = GROUP_FILL;
    }

    // Example item rows
    for (const example of group.examples) {
      const row = ws.getRow(r++);
      row.getCell(2).value = example;
      row.getCell(3).value = 'Monthly';
      row.getCell(3).alignment = { horizontal: 'center' };
      row.getCell(4).value = 12;
      row.getCell(4).alignment = { horizontal: 'center' };
      row.getCell(5).numFmt = '#,##0';
      row.getCell(6).value = { formula: `D${r - 1}*E${r - 1}` };
      row.getCell(6).numFmt = '#,##0';
      row.getCell(7).numFmt = '#,##0';
    }

    // One blank item row per group for adding more items
    const blankRow = ws.getRow(r++);
    blankRow.getCell(3).value = 'Monthly';
    blankRow.getCell(3).alignment = { horizontal: 'center' };
    blankRow.getCell(4).value = 12;
    blankRow.getCell(4).alignment = { horizontal: 'center' };
    blankRow.getCell(5).numFmt = '#,##0';
    blankRow.getCell(6).value = { formula: `D${r - 1}*E${r - 1}` };
    blankRow.getCell(6).numFmt = '#,##0';
    blankRow.getCell(7).numFmt = '#,##0';
  }

  r++; // blank spacer

  // ── CAPITAL EXPENDITURE ─────────────────────────────────────────────────
  const capexHeaderRow = ws.getRow(r++);
  capexHeaderRow.getCell(2).value = 'CAPITAL EXPENDITURE';
  capexHeaderRow.getCell(2).font = { bold: true };
  for (let c = 1; c <= 8; c++) {
    ws.getRow(r - 1).getCell(c).fill = SECTION_FILL;
  }

  for (const desc of CAPEX_ROWS) {
    const row = ws.getRow(r++);
    row.getCell(2).value = desc;
    row.getCell(3).value = 'Annual';
    row.getCell(3).alignment = { horizontal: 'center' };
    row.getCell(6).numFmt = '#,##0';
    row.getCell(7).numFmt = '#,##0';
  }

  return wb;
}
