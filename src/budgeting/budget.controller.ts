import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Request,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import * as ExcelJS from 'exceljs';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { BudgetService } from './budget.service';
import {
  BudgetActionDto,
  BudgetGapsQueryDto,
  BudgetSheetTemplateQueryDto,
  CreateBudgetDto,
  SearchBudgetDto,
  UpdateBudgetDto,
} from './dto/budget.dto';
import {
  parseWhmSheet,
  generateWhmTemplate,
} from './sheet-templates/whm-standard.template';

const MAX_XLSX_BYTES = 10 * 1024 * 1024; // 10 MB

function xlsxFileFilter(
  _req: any,
  file: Express.Multer.File,
  cb: (err: Error | null, accept: boolean) => void,
) {
  const isXlsx =
    file.originalname.toLowerCase().endsWith('.xlsx') ||
    file.mimetype ===
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  cb(
    isXlsx ? null : new BadRequestException('Only .xlsx files are accepted.'),
    isXlsx,
  );
}

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Budgeting')
@Controller('api/budgeting/budgets')
export class BudgetController {
  constructor(private readonly service: BudgetService) {}

  @Get()
  findAll(@Query() query: SearchBudgetDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  @Get('gaps')
  findGaps(@Query() query: BudgetGapsQueryDto, @Request() req: any) {
    return this.service.findGaps(query, req.user);
  }

  @Get('sheet-template')
  async downloadTemplate(
    @Query() query: BudgetSheetTemplateQueryDto,
    @Res() res: any,
  ) {
    const fiscalYear = query.fiscalYear ?? new Date().getFullYear();
    const wb = generateWhmTemplate(fiscalYear);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="WHM-Budget-Template-${fiscalYear}.xlsx"`,
    );
    await wb.xlsx.write(res);
    res.end();
  }

  @Post('parse-sheet')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_XLSX_BYTES },
      fileFilter: xlsxFileFilter,
    }),
  )
  async parseSheet(
    @UploadedFile() file: Express.Multer.File,
    @Query('sheetName') sheetName?: string,
  ) {
    if (!file) throw new BadRequestException('No file uploaded.');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer);

    const sheetNames = wb.worksheets.map((ws) => ws.name);
    if (sheetNames.length === 0) {
      throw new BadRequestException('The workbook contains no sheets.');
    }

    if (sheetNames.length > 1 && !sheetName) {
      return { sheets: sheetNames };
    }

    const targetName = sheetName ?? sheetNames[0];
    const ws = wb.getWorksheet(targetName);
    if (!ws) {
      throw new BadRequestException(`Sheet "${targetName}" not found.`);
    }

    const { lineItems, warnings } = parseWhmSheet(ws);
    return { lineItems, warnings, sheetName: targetName };
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOneDisplay(id);
  }

  @Post()
  create(@Body() dto: CreateBudgetDto, @Request() req: any) {
    return this.service.create(dto, req.user);
  }

  @Put(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateBudgetDto,
    @Request() req: any,
  ) {
    return this.service.update(id, dto, req.user);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.remove(id, req.user);
  }

  @Post(':id/submit')
  submit(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.submitForApproval(id, req.user, dto.notes);
  }

  @Post(':id/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.review(id, req.user, dto.notes);
  }

  @Post(':id/approve')
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.approve(id, req.user, dto.notes);
  }

  @Post(':id/reject')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.reject(id, req.user, dto.notes);
  }

  @Post(':id/return')
  returnForRevision(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.returnForRevision(id, req.user, dto.notes);
  }

  @Post(':id/close')
  close(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.close(id, req.user);
  }

  @Get(':id/summary')
  summary(@Param('id', ParseIntPipe) id: number) {
    return this.service.computeSummary(id);
  }

  @Get(':id/history')
  history(@Param('id', ParseIntPipe) id: number) {
    return this.service.getHistory(id);
  }
}
