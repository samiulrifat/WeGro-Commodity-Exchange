import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  NotFoundException,
  Param,
  type PipeTransform,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotModifiedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import { CODE_PATTERN } from './catalog.enums';
import { CatalogService } from './catalog.service';
import {
  CatalogQueryDto,
  CreateProduceTypeDto,
  CreateUnitDto,
  UpdateProduceTypeDto,
  UpdateUnitDto,
} from './dto/catalog-request.dto';
import {
  CatalogDto,
  ProduceTypeDto,
  UnitDto,
} from './dto/catalog-response.dto';
import { ErrorCode } from '../../common/errors/error-code';

/** A malformed code can never exist: answer 404 without a lookup. */
class CodePipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!CODE_PATTERN.test(value))
      throw new NotFoundException({
        message: 'Not found',
        code: ErrorCode.CATALOG_ENTRY_NOT_FOUND,
        details: { code: value },
      });
    return value;
  }
}

const EDITORS = [Role.SUPER_ADMIN, Role.ADMIN];

@ApiTags('Catalog')
@ApiBearerAuth()
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /**
   * The whole catalog for dropdowns. Send the last ETag as If-None-Match:
   * an unchanged catalog answers 304 with no body, so phones re-download it
   * only when something changed.
   */
  @Get()
  @ApiOkResponse({ type: CatalogDto })
  @ApiNotModifiedResponse({ description: 'Unchanged since the ETag sent' })
  get(
    @Query() query: CatalogQueryDto,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): CatalogDto | undefined {
    const bundle = this.catalog.bundle(query.includeInactive === true);
    const etag = `"${bundle.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (ifNoneMatch?.split(',').some((t) => t.trim() === etag)) {
      res.status(HttpStatus.NOT_MODIFIED);
      return undefined;
    }
    return bundle;
  }

  @Post('units')
  @Roles(...EDITORS)
  @ApiCreatedResponse({ type: UnitDto })
  createUnit(@Body() dto: CreateUnitDto): Promise<UnitDto> {
    return this.catalog.createUnit(dto);
  }

  @Patch('units/:code')
  @Roles(...EDITORS)
  @ApiOkResponse({ type: UnitDto })
  updateUnit(
    @Param('code', CodePipe) code: string,
    @Body() dto: UpdateUnitDto,
  ): Promise<UnitDto> {
    return this.catalog.updateUnit(code, dto);
  }

  @Post('produce-types')
  @Roles(...EDITORS)
  @ApiCreatedResponse({ type: ProduceTypeDto })
  createProduceType(
    @Body() dto: CreateProduceTypeDto,
  ): Promise<ProduceTypeDto> {
    return this.catalog.createProduceType(dto);
  }

  @Patch('produce-types/:code')
  @Roles(...EDITORS)
  @ApiOkResponse({ type: ProduceTypeDto })
  updateProduceType(
    @Param('code', CodePipe) code: string,
    @Body() dto: UpdateProduceTypeDto,
  ): Promise<ProduceTypeDto> {
    return this.catalog.updateProduceType(code, dto);
  }
}
