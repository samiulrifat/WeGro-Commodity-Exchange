import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogModule } from '../catalog/catalog.module';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { Product } from './entities/product.entity';
import { ProductVersion } from './entities/product-version.entity';
import { ProductLedgerSync } from './product-ledger.sync';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

/** Standard products and their terms on the ledger (ProductRegistry). */
@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductVersion, WarehouseSite]),
    CatalogModule,
  ],
  controllers: [ProductsController],
  providers: [ProductsService, ProductLedgerSync],
  exports: [ProductsService],
})
export class ProductsModule {}
