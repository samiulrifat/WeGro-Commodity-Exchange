import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogModule } from '../catalog/catalog.module';
import { UsersModule } from '../users/users.module';
import { ReceiptRecheck } from './entities/receipt-recheck.entity';
import { WarehouseInspector } from './entities/warehouse-inspector.entity';
import { WarehouseOperator } from './entities/warehouse-operator.entity';
import { LotUnit } from './entities/lot-unit.entity';
import { WarehouseReceipt } from './entities/warehouse-receipt.entity';
import { Product } from '../products/entities/product.entity';
import { WarehouseSite } from './entities/warehouse-site.entity';
import {
  ReceiptVerifyController,
  WarehouseController,
} from './warehouse.controller';
import { WarehouseLedgerSync } from './warehouse-ledger.sync';
import { WarehouseService } from './warehouse.service';

/** Warehouse sites, their operators and inspectors, and receipts with public QR verification (WarehouseReceipt). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      WarehouseSite,
      WarehouseOperator,
      WarehouseInspector,
      WarehouseReceipt,
      ReceiptRecheck,
      LotUnit,
      Product,
    ]),
    CatalogModule,
    UsersModule,
  ],
  controllers: [WarehouseController, ReceiptVerifyController],
  providers: [WarehouseService, WarehouseLedgerSync],
  exports: [WarehouseService],
})
export class WarehouseModule {}
