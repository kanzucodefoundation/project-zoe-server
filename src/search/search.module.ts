import { Module } from '@nestjs/common';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { GroupsModule } from '../groups/groups.module';
import { AuthorizationModule } from '../authorization/authorization.module';

@Module({
  imports: [GroupsModule, AuthorizationModule],
  controllers: [SearchController],
  providers: [SearchService],
  exports: [SearchService],
})
export class SearchModule {}
