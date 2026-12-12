import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogModule } from '../catalog/catalog.module';
import { UsersModule } from '../users/users.module';
import { ReceiptRecheck } from './entities/receipt-recheck.entity';
import { WarehouseInspector } from './entities/warehouse-inspector.entity';
import { WarehouseOperator } from './entities/warehouse-operator.entity';
import { LotUnit } from './entities/lot-unit.entity';
import { QualityCheck } from './entities/quality-check.entity';
import { WarehouseReceipt } from './entities/warehouse-receipt.entity';
import { Product } from '../products/entities/product.entity';
import { WarehouseSite } from './entities/warehouse-site.entity';
import {
  ReceiptVerifyController,
  WarehouseController,
} from './warehouse.controller';
import { QualityChecksController } from './quality-checks.controller';
import { QualityChecksService } from './quality-checks.service';
import { WarehouseLedgerSync } from './warehouse-ledger.sync';
import { WarehouseService } from './warehouse.service';

/** Warehouse sites, their operators and inspectors, quality certificates, and receipts with public QR verification (WarehouseReceipt). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      WarehouseSite,
      WarehouseOperator,
      WarehouseInspector,
      WarehouseReceipt,
      ReceiptRecheck,
      LotUnit,
      QualityCheck,
      Product,
    ]),
    CatalogModule,
    UsersModule,
  ],
  controllers: [
    WarehouseController,
    QualityChecksController,
    ReceiptVerifyController,
  ],
  providers: [WarehouseService, QualityChecksService, WarehouseLedgerSync],
  exports: [WarehouseService, QualityChecksService],
})
export class WarehouseModule {}
