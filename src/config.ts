import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import * as path from 'path';
import { usersEntities } from './users/users.helpers';
import { crmEntities } from './crm/crm.helpers';
import { groupEntities } from './groups/groups.helpers';
import { eventEntities } from './events/events.helpers';
import { helpEntities } from './help/help.helpers';
import { reportsEntities } from './reports/reports.helpers';
import { botEntities } from './bot/bot.helpers';
import { financeEntities } from './finance/finance.helpers';
import { tasksEntities } from './tasks/tasks.helpers';
import { attendanceEntities } from './attendance/attendance.helpers';
import { notificationsEntities } from './notifications/notifications.helpers';
import { auditEntities } from './audit/audit.helpers';
import { makerCheckerEntities } from './maker-checker/maker-checker.helpers';
import { chartOfAccountsEntities } from './chart-of-accounts/chart-of-accounts.helpers';
import { budgetEntities } from './budgeting/budget.helpers';
import { authorizationEntities } from './authorization/authorization.helpers';

require('dotenv').config();

export function normalizePort(val: any) {
  const port = parseInt(val, 10);
  if (isNaN(port)) {
    // named pipe
    return val;
  }
  if (port >= 0) {
    // port number
    return port;
  }
  return false;
}

const database: TypeOrmModuleOptions = {
  type: 'postgres',
  host: process.env.DB_HOST,
  port: normalizePort(process.env.DB_PORT),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  ssl:
    process.env.DB_PORT === '25060'
      ? {
          rejectUnauthorized: false,
        }
      : undefined,
  database: process.env.DB_DATABASE,
  synchronize: process.env.DB_SYNCHRONIZE === 'true',
  migrations: [path.join(__dirname, 'migrations', '*.js')],
  migrationsRun: process.env.DB_MIGRATIONS_RUN === 'true',
  cache: true,
  logging: process.env.DB_LOGGING === 'true',
};

const config = {
  app: {
    port: normalizePort(process.env.PORT),
  },
  database: database,
};

export default config;

export const appEntities: any[] = [
  ...usersEntities,
  ...crmEntities,
  ...groupEntities,
  ...eventEntities,
  ...reportsEntities,
  ...helpEntities,
  ...botEntities,
  ...financeEntities,
  ...tasksEntities,
  ...attendanceEntities,
  ...notificationsEntities,
  ...auditEntities,
  ...makerCheckerEntities,
  ...chartOfAccountsEntities,
  ...budgetEntities,
  ...authorizationEntities,
];
console.log('#################appEntities#########', appEntities);
