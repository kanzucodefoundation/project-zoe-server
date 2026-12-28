import {
  ReportType,
  ReportFieldType,
  ReportSubmissionFrequency,
} from '../enums/report.enum';

export class ReportFieldDto {
  name: string;
  type: ReportFieldType;
  label: string;
  required: boolean;
  options?: OptionDto[]; // Optional property for radio or checkbox options
  sumOf?: string[] | null; // Fields added up to calculate this one
}

export class OptionDto {
  label: string;
  value: string;
}

export interface ReportDto {
  id: number;
  name: string;
  description: string;
  viewType: ReportType;
  fields: Record<string, any>;
  displayColumns: Record<string, any>;
  footer: string[];
  submissionFrequency: ReportSubmissionFrequency;
}

interface ReportColumn {
  name: string;
  label: string;
}
