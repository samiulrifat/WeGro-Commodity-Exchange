import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  type PipeTransform,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { ApiPaged } from '../../common/swagger/envelope';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { CODE_PATTERN } from '../catalog/catalog.enums';
import { Role } from '../users/roles';
import {
  CreateProductDto,
  ListProductsQueryDto,
  ProductDto,
  ProductVersionDto,
  UpdateProductDto,
} from './dto/product.dto';
import { ProductStatus } from './product.enums';
import { ProductsService } from './products.service';

/** A malformed code can never exist: answer 404 without a lookup. */
class ProductCodePipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!CODE_PATTERN.test(value))
      throw new NotFoundException({
        message: 'Product not found',
        code: ErrorCode.PRODUCT_NOT_FOUND,
        details: { code: value },
      });
    return value;
  }
}
const code = new ProductCodePipe();

/** Standard products: everyone signed in reads them; admins define and change them. */
@ApiTags('Products')
@ApiBearerAuth()
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ApiPaged()
  @ApiOkResponse({ type: [ProductDto] })
  list(@Query() query: ListProductsQueryDto): Promise<Paginated<ProductDto>> {
    return this.products.list(query);
  }

  @Get(':code')
  @ApiOkResponse({ type: ProductDto })
  one(@Param('code', code) c: string): Promise<ProductDto> {
    return this.products.one(c);
  }

  @Get(':code/versions')
  @ApiOkResponse({
    type: [ProductVersionDto],
    description: 'The ledger’s versions of the terms, newest first',
  })
  versions(@Param('code', code) c: string): Promise<ProductVersionDto[]> {
    return this.products.history(c);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiCreatedResponse({
    type: ProductDto,
    description: 'Kept here and registered on the ledger as version 1',
  })
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateProductDto,
  ): Promise<ProductDto> {
    return this.products.create(actor, dto);
  }

  @Patch(':code')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: ProductDto,
    description:
      'New names or terms: a new version on the ledger; the crop, quality and site never change',
  })
  update(
    @CurrentUser() actor: AuthUser,
    @Param('code', code) c: string,
    @Body() dto: UpdateProductDto,
  ): Promise<ProductDto> {
    return this.products.update(actor, c, dto);
  }

  @Post(':code/pause')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ProductDto,
    description: 'No new orders until resumed',
  })
  pause(
    @CurrentUser() actor: AuthUser,
    @Param('code', code) c: string,
  ): Promise<ProductDto> {
    return this.products.setStatus(actor, c, ProductStatus.PAUSED);
  }

  @Post(':code/resume')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ProductDto })
  resume(
    @CurrentUser() actor: AuthUser,
    @Param('code', code) c: string,
  ): Promise<ProductDto> {
    return this.products.setStatus(actor, c, ProductStatus.ACTIVE);
  }
}
