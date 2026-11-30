import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankListModule } from '../bank-list/bank-list.module';
import { CatalogModule } from '../catalog/catalog.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentProofsModule } from '../payment-proofs/payment-proofs.module';
import { PhotosModule } from '../photos/photos.module';
import { UsersModule } from '../users/users.module';
import { WarehouseOperator } from '../warehouse/entities/warehouse-operator.entity';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { DealExpiryJob } from './deal-expiry.job';
import { DealProofsController } from './deal-proofs.controller';
import { DealProofsService } from './deal-proofs.service';
import { BuyerRequest } from './entities/buyer-request.entity';
import { DealProof } from './entities/deal-proof.entity';
import { DealProofFile } from './entities/deal-proof-file.entity';
import { Delivery } from './entities/delivery.entity';
import { Listing } from './entities/listing.entity';
import { ListingDetails } from './entities/listing-details.entity';
import { Offer } from './entities/offer.entity';
import { RequestsService } from './requests.service';
import { TradeController } from './trade.controller';
import { TradeLedgerSync } from './trade-ledger.sync';
import { TradeService } from './trade.service';

/** The marketplace (TradeLedger): listings, offers, deals, payment proofs, delivery and buyer requests. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Listing,
      ListingDetails,
      Offer,
      DealProof,
      DealProofFile,
      Delivery,
      BuyerRequest,
      WarehouseReceipt,
      WarehouseOperator,
      WarehouseSite,
    ]),
    CatalogModule,
    UsersModule,
    PhotosModule,
    PaymentProofsModule,
    BankListModule,
    NotificationsModule,
  ],
  controllers: [TradeController, DealProofsController],
  providers: [
    TradeService,
    RequestsService,
    DealProofsService,
    TradeLedgerSync,
    DealExpiryJob,
  ],
})
export class TradeModule {}
