import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserApiKey } from './entities/user-api-key.entity';
import * as crypto from 'crypto';

@Injectable()
export class UserApiKeyService {
  constructor(
    @InjectRepository(UserApiKey)
    private readonly repo: Repository<UserApiKey>,
  ) {}

  private hashKey(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  async issue(
    userId: number,
    tenantId: number,
    label?: string,
  ): Promise<{ key: string; id: number }> {
    const raw = 'zoe_pk_' + crypto.randomBytes(32).toString('hex');
    const record = this.repo.create({
      userId,
      tenantId,
      keyHash: this.hashKey(raw),
      label: label ?? null,
      createdAt: new Date(),
      lastUsedAt: null,
      revokedAt: null,
    });
    const saved = await this.repo.save(record);
    return { key: raw, id: saved.id };
  }

  async list(userId: number): Promise<Omit<UserApiKey, 'keyHash'>[]> {
    const keys = await this.repo.find({ where: { userId } });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    return keys.map(({ keyHash: _hash, ...rest }) => rest);
  }

  async revoke(id: number, userId: number): Promise<void> {
    const key = await this.repo.findOne({ where: { id, userId } });
    if (!key) throw new NotFoundException('API key not found');
    key.revokedAt = new Date();
    await this.repo.save(key);
  }

  async validate(
    rawKey: string,
  ): Promise<{ userId: number; tenantId: number }> {
    const hash = this.hashKey(rawKey);
    const key = await this.repo.findOne({ where: { keyHash: hash } });
    if (!key || key.revokedAt) {
      throw new UnauthorizedException('Invalid or revoked API key');
    }
    key.lastUsedAt = new Date();
    await this.repo.save(key);
    return { userId: key.userId, tenantId: key.tenantId };
  }
}
