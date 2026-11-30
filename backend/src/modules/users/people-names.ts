import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { PersonalDetails } from './entities/personal-details.entity';
import { PersonalDetailsCodec } from './personal-details.codec';

/** People's names, decrypted for a whole page with one query. */
@Injectable()
export class PeopleNames {
  constructor(
    private readonly codec: PersonalDetailsCodec,
    @InjectRepository(PersonalDetails)
    private readonly details: Repository<PersonalDetails>,
  ) {}

  /** Each known person's full name by user id; unknown ids are left out. */
  async names(userIds: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return new Map();
    const rows = await this.details.find({
      where: { userId: In(unique) },
      select: { userId: true, fullNameEnc: true },
    });
    return new Map(rows.map((r) => [r.userId, this.codec.openName(r)]));
  }
}
