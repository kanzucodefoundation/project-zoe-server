import * as ExcelJS from 'exceljs';
import { generateWhmTemplate, parseWhmSheet } from './whm-standard.template';

const HEADER_ROW = 4;

function findRow(ws: ExcelJS.Worksheet, description: string): ExcelJS.Row {
  for (let r = 1; r <= ws.rowCount; r++) {
    if (ws.getRow(r).getCell(2).value === description) return ws.getRow(r);
  }
  throw new Error(`Row "${description}" not found`);
}

describe('WHM budget sheet template', () => {
  it.each([
    [2027, '2026 EXPENDITURE'],
    [2028, '2027 EXPENDITURE'],
  ])('labels the previous-year column for %i', (fiscalYear, expected) => {
    const ws = generateWhmTemplate(fiscalYear).getWorksheet('Budget');
    const header = ws.getRow(HEADER_ROW);
    expect(header.getCell(6).value).toBe('Total');
    expect(header.getCell(7).value).toBe(expected);
    expect(header.getCell(8).value).toBe('Assumptions');
  });

  it('round-trips a filled template including previous-year figures', async () => {
    const wb = generateWhmTemplate(2027);
    const source = wb.getWorksheet('Budget');
    const tithes = findRow(source, 'Tithes');
    tithes.getCell(6).value = 5000;
    tithes.getCell(7).value = 4000;
    tithes.getCell(8).value = 'Growth';
    // Only last year's figure filled in: kept with a budget of 0
    findRow(source, 'Offertory').getCell(7).value = 900;
    const rent = findRow(source, 'Garage Rent');
    rent.getCell(5).value = 100;
    rent.getCell(7).value = 1100;
    rent.getCell(8).value = 'New lease';

    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(await wb.xlsx.writeBuffer());
    const { lineItems } = parseWhmSheet(loaded.getWorksheet('Budget'));

    expect(lineItems).toHaveLength(3);
    expect(lineItems[0]).toMatchObject({
      accountCode: 'Y100',
      budgetedAmount: 5000,
      previousYearExpenditure: 4000,
      assumptions: 'Growth',
    });
    expect(lineItems[1]).toMatchObject({
      accountCode: 'Y200',
      budgetedAmount: 0,
      previousYearExpenditure: 900,
    });
    expect(lineItems[2]).toMatchObject({
      accountCode: 'E110',
      budgetedAmount: 1200,
      previousYearExpenditure: 1100,
      assumptions: 'New lease',
    });
  });

  it('still reads assumptions from column G on older sheets', () => {
    const ws = new ExcelJS.Workbook().addWorksheet('Budget');
    ws.addRow([
      'Code',
      'Description',
      'Unit Type',
      'Qty',
      'Unit Cost',
      'Total',
      'Assumptions',
    ]);
    ws.addRow([null, 'INCOME']);
    ws.addRow([null, 'Tithes', 'Annual', null, null, 5000, 'Old note']);
    expect(parseWhmSheet(ws).lineItems[0]).toMatchObject({
      assumptions: 'Old note',
      previousYearExpenditure: null,
    });
  });

  it('distinguishes blank from zero and warns about negative figures', () => {
    const ws = generateWhmTemplate(2027).getWorksheet('Budget');
    const fill = (description: string, previous?: number) => {
      const row = findRow(ws, description);
      row.getCell(6).value = 100;
      if (previous !== undefined) row.getCell(7).value = previous;
    };
    fill('Tithes');
    fill('Offertory', 0);
    fill('Donations', -50);

    const { lineItems, warnings } = parseWhmSheet(ws);
    expect(lineItems.map((i) => i.previousYearExpenditure)).toEqual([
      null,
      0,
      null,
    ]);
    expect(warnings).toEqual([
      '1 negative previous-year figure(s) ignored: "Donations"',
    ]);
  });
});
