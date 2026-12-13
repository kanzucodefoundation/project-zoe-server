import {
  Body,
  Controller,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';
import { Public } from '../auth/decorators/public.decorator';
import { UserApiKeyService } from '../users/user-api-key.service';
import { UsersService } from '../users/users.service';
import { AuthService } from '../auth/auth.service';
import { createUserDto } from '../auth/auth.helpers';

class ValidateKeyDto {
  @IsString()
  @IsNotEmpty()
  key: string;
}

@ApiTags('MCP')
@Controller('api/mcp')
export class McpController {
  constructor(
    private readonly apiKeyService: UserApiKeyService,
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
  ) {}

  @Public()
  @Post('validate')
  @HttpCode(200)
  async validate(@Body() body: ValidateKeyDto): Promise<{ token: string }> {
    const { userId } = await this.apiKeyService.validate(body.key);

    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException('User not found');
    if (!user.isActive)
      throw new UnauthorizedException('User account is disabled');

    const tenantName = user.contact?.tenant?.name;
    if (!tenantName) throw new UnauthorizedException('Tenant not found');

    const dto = createUserDto(user);
    const result = await this.authService.generateToken(dto, tenantName);
    return { token: result.token };
  }
}
