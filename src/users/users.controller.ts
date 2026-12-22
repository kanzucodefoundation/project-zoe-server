import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
  Request,
} from '@nestjs/common';
import { UsersService } from './users.service';
import SearchDto from '../shared/dto/search.dto';
import { ApiTags } from '@nestjs/swagger';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserListDto } from './dto/user.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SentryInterceptor } from 'src/utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { UserApiKeyService } from './user-api-key.service';
import {
  ApiKeyResponseDto,
  IssueApiKeyDto,
  IssueApiKeyResponseDto,
} from './dto/api-key.dto';
import { GroupsService } from '../groups/services/groups.service';
import { MembershipType } from '../groups/enums/membership-type.enum';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@UseGuards(JwtAuthGuard)
@ApiTags('Users')
@Controller('api/users')
export class UsersController {
  constructor(
    private readonly service: UsersService,
    private readonly apiKeyService: UserApiKeyService,
    private readonly groupsService: GroupsService,
  ) {}

  @Get('me/groups')
  async getMyGroups(
    @Query('role', new ParseEnumPipe(MembershipType, { optional: true }))
    role: MembershipType | undefined,
    @Request() req: any,
  ): Promise<{ id: number; name: string }[]> {
    return this.groupsService.getGroupsByMembership(req.user, role);
  }

  @Get('api-keys')
  async listApiKeys(@Request() req: any): Promise<ApiKeyResponseDto[]> {
    const keys = await this.apiKeyService.list(req.user.sub, req.tenantId);
    return keys.map(({ id, label, createdAt, lastUsedAt, revokedAt }) => ({
      id,
      label,
      createdAt,
      lastUsedAt,
      revokedAt,
    }));
  }

  @Post('api-keys')
  async issueApiKey(
    @Request() req: any,
    @Body() body: IssueApiKeyDto,
  ): Promise<IssueApiKeyResponseDto> {
    const tenantId = req.tenantId as number;
    const { key, id } = await this.apiKeyService.issue(
      req.user.sub,
      tenantId,
      body.label,
    );
    const keys = await this.apiKeyService.list(req.user.sub, tenantId);
    const record = keys.find((k) => k.id === id);
    return {
      id: record!.id,
      label: record!.label,
      createdAt: record!.createdAt,
      lastUsedAt: record!.lastUsedAt,
      revokedAt: record!.revokedAt,
      key,
    };
  }

  @Delete('api-keys/:id')
  async revokeApiKey(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: any,
  ): Promise<void> {
    await this.apiKeyService.revoke(id, req.user.sub, req.tenantId);
  }

  @Get()
  async findAll(@Query() req: SearchDto): Promise<UserListDto[]> {
    return this.service.findAll(req);
  }

  @Get('by-location/:groupId')
  async findByLocationGroup(
    @Param('groupId', ParseIntPipe) groupId: number,
    @Request() rawRequest: any,
  ): Promise<UserListDto[]> {
    return this.service.findUsersInGroup(groupId, rawRequest.user);
  }

  @Post()
  async create(@Body() data: CreateUserDto): Promise<UserListDto> {
    return await this.service.createUser(data);
  }

  @Put()
  async update(@Body() data: UpdateUserDto): Promise<UserListDto> {
    return await this.service.update(data);
  }

  @Patch(':id')
  async patch(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: UpdateUserDto,
  ): Promise<UserListDto> {
    return await this.service.update(data);
  }

  @Get(':id')
  async findOne(@Param('id') id: number): Promise<UserListDto> {
    return await this.service.findOne(id);
  }

  @Delete(':id')
  async remove(@Param('id') id: number): Promise<void> {
    await this.service.remove(id);
  }
}
