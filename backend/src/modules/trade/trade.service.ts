import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import { randomUUID } from 'node:crypto';
import {
  Brackets,
  In,
  IsNull,
  Not,
  QueryFailedError,
  Repository,
  type SelectQueryBuilder,
} from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { TradeLedger } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { codeToBytes32 } from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import {
  hashPaymentRef,
  normalisePaymentRef,
} from '../../blockchain/utils/payment-ref';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { matchesWord, searchWords } from '../../common/search/words';
import {
  BD_DISTRICTS,
  isDistrictCode,
} from '../../common/reference/bd-districts';
import { hasContactDetails } from '../../common/text/contact-details';
import { isPastDay } from '../../common/time/bd-dates';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { CatalogService } from '../catalog/catalog.service';
import type { Photo } from '../photos/entities/photo.entity';
import { photoHash, PhotosService } from '../photos/photos.service';
import type { ProduceRefDto } from '../../common/dto/refs.dto';
import { PeopleNames } from '../users/people-names';
import { User } from '../users/entities/user.entity';
import { PersonSearch } from '../users/person-search';
import { actsAs, holdsRole, Role } from '../users/roles';
import { WarehouseOperator } from '../warehouse/entities/warehouse-operator.entity';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { ReceiptStatus } from '../warehouse/warehouse.enums';
import type {
  ConfirmDeliveryDto,
  DeliveryViewDto,
  FeeScheduleDto,
  ListExternalDto,
  ListingDto,
  ListListingsQueryDto,
  ListOffersQueryDto,
  ListReceiptDto,
  MakeOfferDto,
  OfferDto,
  SellerDto,
  SetFeeSlabsDto,
} from './dto/trade.dto';
import { Delivery } from './entities/delivery.entity';
import { Listing } from './entities/listing.entity';
import {
  ListingDetails,
  type ListingPhoto,
} from './entities/listing-details.entity';
import { Offer } from './entities/offer.entity';
import {
  DeliverySide,
  ListingStatus,
  OfferSide,
  OfferStatus,
} from './trade.enums';
import { ErrorCode } from '../../common/errors/error-code';

const STAFF: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);
/** Listing statuses only staff and the listing's own seller see. */
const HIDDEN: ReadonlySet<ListingStatus> = new Set([
  ListingStatus.PENDING,
  ListingStatus.REJECTED,
]);
/**
 * WeGro's people handing goods over know every buyer; a buyer knows only
 * themselves, and the seller's side never does.
 */
const SEES_BUYERS: ReadonlySet<Role> = new Set([...STAFF, Role.WAREHOUSE]);
const SEES_PAYMENTS: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/**
 * The marketplace (TradeLedger): listings, offers and deals, buyer payment
 * and delivery. Each action checks the ledger's rules first for a precise
 * error; the contract checks again and has the final word.
 */
@Injectable()
export class TradeService {
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    @InjectRepository(Listing) private readonly listings: Repository<Listing>,
    @InjectRepository(ListingDetails)
    private readonly details: Repository<ListingDetails>,
    @InjectRepository(Offer) private readonly offers: Repository<Offer>,
    @InjectRepository(Delivery)
    private readonly deliveries: Repository<Delivery>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(WarehouseOperator)
    private readonly operators: Repository<WarehouseOperator>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    private readonly catalog: CatalogService,
    private readonly people: PeopleNames,
    private readonly photos: PhotosService,
    private readonly crypto: IdentityCryptoService,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly contracts: ContractsRegistry,
    private readonly clock: ChainClock,
    private readonly search: PersonSearch,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- Listings ---

  /** A seller lists a warehouse receipt they own: the whole of it. */
  async listReceipt(actor: AuthUser, dto: ListReceiptDto): Promise<ListingDto> {
    const receiptId = dto.receiptId.toLowerCase();
    const receipt = await this.receipts.findOneBy({ id: receiptId });
    if (!receipt || receipt.status === ReceiptStatus.SUBMITTED) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    if (!holdsRole(actor, Role.SELLER) || receipt.ownerId !== actor.id)
      throw new ForbiddenException({
        message: 'Only the seller who owns the receipt can list it',
        code: ErrorCode.NOT_RECEIPT_OWNER,
      });
    if (receipt.status !== ReceiptStatus.ISSUED) {
      throw new ConflictException({
        message: `Only an issued receipt can be listed; this one is ${receipt.status}`,
        code: ErrorCode.RECEIPT_NOT_ISSUED,
        details: { status: receipt.status },
      });
    }
    if (isPastDay(receipt.expiresOn, await this.clock.now())) {
      throw new ConflictException({
        message:
          'This receipt has expired; the site must re-check and extend it first',
        code: ErrorCode.RECEIPT_EXPIRED,
      });
    }
    const result = await this.send(actor, (c) =>
      c.listReceipt.populateTransaction(
        receiptId,
        takaToPoisha(dto.askingUnitPrice),
      ),
    );
    return this.listingOne(
      Number(
        result.events.find((e) => e.name === 'ListingCreated')!.args.listingId,
      ),
      actor,
    );
  }

  /**
   * An external seller lists produce of their own: saved here with its
   * photos and description, its fingerprint on the ledger. Buyers see it
   * once an admin approves it.
   */
  async listExternal(
    actor: AuthUser,
    dto: ListExternalDto,
  ): Promise<ListingDto> {
    this.catalog.produceTypes.requireActive(dto.produceCode);
    if (dto.description) refuseContactDetails(dto.description);
    const photos: ListingPhoto[] = [];
    for (const id of dto.photoIds) {
      const photo = await this.photos.find(id).catch(() => null);
      if (!photo || photo.uploadedById !== actor.id) {
        throw new UnprocessableEntityException({
          message: 'photoIds must be photos you uploaded',
          code: ErrorCode.PHOTO_NOT_YOURS,
        });
      }
      photos.push({ id: photo.id, hash: photoHash(photo.sha256) });
    }
    const row = this.details.create({
      id: randomUUID(),
      sellerId: actor.id,
      produceCode: dto.produceCode,
      quantity: dto.quantity,
      askingUnitPrice: takaToPoisha(dto.askingUnitPrice),
      districtCode: dto.districtCode,
      description: dto.description ?? null,
      photos,
      listingId: null,
    });
    row.detailsHash = listingFingerprint(row);
    await this.details.insert(row);
    let result: Awaited<ReturnType<TradeService['send']>>;
    try {
      result = await this.send(actor, (c) =>
        c.listExternal.populateTransaction(
          codeToBytes32(dto.produceCode),
          dto.quantity,
          row.askingUnitPrice,
          row.detailsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.details.delete({ id: row.id });
      throw error;
    }
    return this.listingOne(
      Number(
        result.events.find((e) => e.name === 'ListingCreated')!.args.listingId,
      ),
      actor,
    );
  }

  /** An admin lets an external seller's listing go live. */
  async approveListing(actor: AuthUser, id: number): Promise<ListingDto> {
    await this.pendingListing(id);
    await this.send(actor, (c) => c.approveListing.populateTransaction(id));
    return this.listingOne(id, actor);
  }

  /** An admin turns an external seller's listing down, saying why. */
  async rejectListing(
    actor: AuthUser,
    id: number,
    reason: string,
  ): Promise<ListingDto> {
    await this.pendingListing(id);
    await this.send(actor, (c) => c.rejectListing.populateTransaction(id));
    await this.listings.update({ id }, { rejectReason: reason });
    return this.listingOne(id, actor);
  }

  /** Stops selling what is left; unpaid deals must be cancelled or expire first. */
  async cancelListing(actor: AuthUser, id: number): Promise<ListingDto> {
    const listing = await this.listingIn(id, [
      ListingStatus.OPEN,
      ListingStatus.PENDING,
    ]);
    if (
      !actsAs(actor.role, Role.ADMIN) &&
      !this.isSellerSide(actor, listing)
    ) {
      throw new ForbiddenException({
        message: 'Only the seller side or an admin can cancel this listing',
        code: ErrorCode.LISTING_CANCEL_NOT_ALLOWED,
      });
    }
    if (listing.unpaidDeals > 0) {
      throw new ConflictException({
        message: `${listing.unpaidDeals} approved deal(s) are waiting for payment`,
        code: ErrorCode.DEALS_PENDING,
        details: { unpaidDeals: listing.unpaidDeals },
      });
    }
    await this.send(actor, (c) => c.cancelListing.populateTransaction(id));
    return this.listingOne(id, actor);
  }

  /**
   * Open listings for everyone; a seller's own in every status (`mine`);
   * those waiting for approval or turned down only for staff. Searched by
   * produce words, or the seller as a person.
   */
  async listListings(
    actor: AuthUser,
    q: ListListingsQueryDto,
  ): Promise<Paginated<ListingDto>> {
    const qb = this.listings
      .createQueryBuilder('l')
      .where('l.status IS NOT NULL');
    if (q.mine) {
      qb.andWhere('l.seller_id = :me', { me: actor.id });
      if (q.status) qb.andWhere('l.status = :st', { st: q.status });
    } else {
      const status = q.status ?? ListingStatus.OPEN;
      if (HIDDEN.has(status) && !STAFF.has(actor.role)) {
        qb.andWhere('FALSE');
      }
      qb.andWhere('l.status = :st', { st: status });
    }
    if (q.produceCode)
      qb.andWhere('l.produce_code = :pc', { pc: q.produceCode });
    if (q.source === 'warehouse') qb.andWhere('l.receipt_id IS NOT NULL');
    if (q.source === 'seller') qb.andWhere('l.receipt_id IS NULL');
    if (q.districtCode) {
      qb.andWhere(
        `(EXISTS (SELECT 1 FROM warehouse_receipts r JOIN warehouse_sites s ON s.id = r.site_id
                   WHERE r.id = l.receipt_id AND s.district_code = :dc)
          OR EXISTS (SELECT 1 FROM listing_details d WHERE d.id = l.details_id AND d.district_code = :dc))`,
        { dc: q.districtCode },
      );
    }
    this.searchListings(actor, qb, q.q);
    const [rows, total] = await qb
      .orderBy('l.created_at', 'DESC')
      .addOrderBy('l.id', 'DESC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.listingDtos(actor, rows), total, q);
  }

  /** A listing; one waiting for approval or turned down only for staff and its seller. */
  async listingOne(id: number, actor: AuthUser): Promise<ListingDto> {
    return (
      await this.listingDtos(actor, [await this.visibleListing(id, actor)])
    )[0];
  }

  /** A photo of an external listing, for whoever may see the listing. */
  async listingPhoto(
    actor: AuthUser,
    id: number,
    index: number,
  ): Promise<Photo> {
    const listing = await this.visibleListing(id, actor);
    const details = listing.detailsId
      ? await this.details.findOneBy({ id: listing.detailsId })
      : null;
    const photo = details?.photos[index];
    if (!photo)
      throw new NotFoundException({
        message: 'No such photo',
        code: ErrorCode.LISTING_NOT_FOUND,
      });
    return this.photos.find(photo.id);
  }

  // --- Platform fees ---

  /** The slabs as the ledger has them now: one read, always current. */
  async feeSchedule(): Promise<FeeScheduleDto> {
    const [caps, fees] = await this.ledger().getFeeSlabs();
    return {
      slabs: fees.map((fee, i) => ({
        upTo: i < caps.length ? poishaToTaka(caps[i]) : null,
        fee: poishaToTaka(fee),
      })),
    };
  }

  /** The super admin sets the slabs; deals already approved keep their fees. */
  async setFeeSchedule(
    actor: AuthUser,
    dto: SetFeeSlabsDto,
  ): Promise<FeeScheduleDto> {
    const last = dto.slabs[dto.slabs.length - 1];
    const caps = dto.slabs
      .slice(0, -1)
      .map((x) => (x.upTo ? takaToPoisha(x.upTo) : 0n));
    const rising = caps.every((c, i) => c > 0n && (i === 0 || c > caps[i - 1]));
    if (!rising || (last.upTo !== undefined && last.upTo !== null)) {
      throw new UnprocessableEntityException({
        message:
          'Each slab but the last needs a cap above the one before; the last has none',
        code: ErrorCode.FEE_SLABS_INVALID,
      });
    }
    const fees = dto.slabs.map((x) => takaToPoisha(x.fee));
    await this.send(actor, (c) =>
      c.setFeeSlabs.populateTransaction(caps, fees),
    );
    return this.feeSchedule();
  }

  // --- Offers and deals ---

  async makeOffer(
    actor: AuthUser,
    listingId: number,
    dto: MakeOfferDto,
  ): Promise<OfferDto> {
    const listing = await this.openListing(listingId);
    if (listing.sellerId === actor.id) {
      throw new ConflictException({
        message: 'This is your own listing',
        code: ErrorCode.OWN_LISTING,
      });
    }
    if (dto.quantity > listing.available) {
      throw new ConflictException({
        message: `Only ${listing.available} available`,
        code: ErrorCode.EXCEEDS_AVAILABLE,
        details: { available: listing.available },
      });
    }
    const result = await this.send(actor, (c) =>
      c.makeOffer.populateTransaction(
        listingId,
        dto.quantity,
        takaToPoisha(dto.unitPrice),
      ),
    );
    return this.offerOne(
      actor,
      Number(result.events.find((e) => e.name === 'OfferMade')!.args.offerId),
    );
  }

  async withdrawOffer(actor: AuthUser, id: number): Promise<OfferDto> {
    const offer = await this.offerIn(id, [OfferStatus.PENDING]);
    if (offer.buyerId !== actor.id)
      throw new NotFoundException({
        message: 'Offer not found',
        code: ErrorCode.OFFER_NOT_FOUND,
      });
    await this.send(actor, (c) => c.withdrawOffer.populateTransaction(id));
    return this.offerOne(actor, id);
  }

  async rejectOffer(actor: AuthUser, id: number): Promise<OfferDto> {
    const offer = await this.offerIn(id, [OfferStatus.PENDING]);
    this.requireDecider(
      actor,
      await this.listings.findOneByOrFail({ id: offer.listingId }),
    );
    await this.send(actor, (c) => c.rejectOffer.populateTransaction(id));
    return this.offerOne(actor, id);
  }

  /** The offer becomes a deal: its quantity is reserved until paid or past its deadline. */
  async approveOffer(actor: AuthUser, id: number): Promise<OfferDto> {
    const offer = await this.offerIn(id, [OfferStatus.PENDING]);
    const listing = await this.openListing(offer.listingId);
    this.requireDecider(actor, listing);
    if (offer.quantity > listing.available) {
      throw new ConflictException({
        message: `Only ${listing.available} still available`,
        code: ErrorCode.EXCEEDS_AVAILABLE,
        details: { available: listing.available },
      });
    }
    await this.send(actor, (c) => c.approveOffer.populateTransaction(id));
    return this.offerOne(actor, id);
  }

  async cancelDeal(actor: AuthUser, id: number): Promise<OfferDto> {
    await this.offerIn(id, [OfferStatus.APPROVED]);
    await this.send(actor, (c) => c.cancelDeal.populateTransaction(id));
    return this.offerOne(actor, id);
  }

  /**
   * Accounts confirms a deal paid without proofs in the app (proofs are
   * accepted one by one instead, which confirms the deal when they add up).
   */
  async confirmPayment(
    actor: AuthUser,
    id: number,
    paymentReference: string,
  ): Promise<OfferDto> {
    let ref: string;
    try {
      ref = normalisePaymentRef(paymentReference);
    } catch (error) {
      throw new UnprocessableEntityException({
        message: (error as Error).message,
        code: ErrorCode.PAYMENT_REF_INVALID,
      });
    }
    const { paid, underReview } = (await this.payments([id])).get(id) ?? NONE;
    if (paid > 0n || underReview > 0n) {
      throw new ConflictException({
        message: 'This deal has payment proofs: review them instead',
        code: ErrorCode.DEAL_PROOFS_TO_REVIEW,
      });
    }
    return this.confirmWith(actor, id, ref);
  }

  /**
   * The buyer paid, before the deadline or with the clock stopped. The
   * reference (already normalised; several proofs' are combined by the
   * caller) is saved encrypted first, with only one confirmation in flight
   * per deal; the ledger gets its keyed hash and refuses to accept it twice.
   * For a receipt, the bought quantity splits off to the buyer.
   */
  async confirmWith(
    actor: AuthUser,
    id: number,
    ref: string,
  ): Promise<OfferDto> {
    const hash = hashPaymentRef(ref, this.paymentRefSecret);
    const offer = await this.offerIn(id, [OfferStatus.APPROVED]);
    if (
      offer.pausedRemaining === null &&
      offer.paymentDueAt &&
      offer.paymentDueAt <= (await this.clock.now())
    ) {
      throw new ConflictException({
        message: 'The payment deadline for this deal has passed',
        code: ErrorCode.PAYMENT_OVERDUE,
      });
    }
    try {
      const saved = await this.offers
        .createQueryBuilder()
        .update()
        .set({
          paymentRefEnc: this.crypto.encrypt(ref, offerContext(id)),
          paymentRefHash: hash,
          paidConfirmedById: actor.id,
        })
        .where("id = :id AND status = 'approved'", { id })
        .andWhere('(payment_ref_hash IS NULL OR payment_ref_hash = :hash)', {
          hash,
        })
        .execute();
      if (saved.affected !== 1)
        throw new ConflictException({
          message: 'This deal is already being confirmed',
          code: ErrorCode.DEAL_CONFIRMING,
        });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        throw new ConflictException({
          message: 'This payment reference was already used',
          code: ErrorCode.PAYMENT_REF_ALREADY_USED,
        });
      }
      throw error;
    }
    try {
      await this.send(actor, (c) =>
        c.confirmBuyerPayment.populateTransaction(id, hash),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.offers.update(
          { id, paymentRefHash: hash, status: OfferStatus.APPROVED },
          {
            paymentRefEnc: null,
            paymentRefHash: null,
            paidConfirmedById: null,
          },
        );
      }
      throw error;
    }
    return this.offerOne(actor, id);
  }

  /** Accepted and under-review money per deal, in one query. */
  async payments(
    ids: number[],
  ): Promise<Map<number, { paid: bigint; underReview: bigint }>> {
    if (ids.length === 0) return new Map();
    const rows: Array<{
      offer_id: string;
      paid: string;
      review: string;
    }> = await this.offers.query(
      `SELECT offer_id,
                COALESCE(SUM(amount) FILTER (WHERE status = 'accepted'), 0) AS paid,
                COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0) AS review
           FROM deal_proofs
          WHERE offer_id = ANY($1::bigint[])
          GROUP BY offer_id`,
      [ids],
    );
    return new Map(
      rows.map((r) => [
        Number(r.offer_id),
        { paid: BigInt(r.paid), underReview: BigInt(r.review) },
      ]),
    );
  }

  /** Stops the clock with the buyer's own key, as their proof arrives. */
  async pauseOnLedger(actor: AuthUser, id: number): Promise<void> {
    await this.send(actor, (c) => c.pauseDeal.populateTransaction(id));
  }

  /** Accounts restarts the clock once no proof is under review. */
  async resumeOnLedger(actor: AuthUser, id: number): Promise<void> {
    await this.send(actor, (c) => c.resumeDeal.populateTransaction(id));
  }

  /**
   * Accounts paid the seller for a delivered deal: the amount less the
   * seller fee. The reference is kept encrypted; the ledger gets its
   * keyed hash and refuses one used before.
   */
  async recordSellerPayout(
    actor: AuthUser,
    id: number,
    paymentReference: string,
  ): Promise<OfferDto> {
    let ref: string;
    try {
      ref = normalisePaymentRef(paymentReference);
    } catch (error) {
      throw new UnprocessableEntityException({
        message: (error as Error).message,
        code: ErrorCode.PAYMENT_REF_INVALID,
      });
    }
    const hash = hashPaymentRef(ref, this.paymentRefSecret);
    await this.offerIn(id, [OfferStatus.DELIVERED]);
    try {
      const saved = await this.offers
        .createQueryBuilder()
        .update()
        .set({
          sellerPayoutRefEnc: this.crypto.encrypt(ref, payoutContext(id)),
          sellerPayoutRefHash: hash,
          sellerPaidById: actor.id,
        })
        .where("id = :id AND status = 'delivered'", { id })
        .andWhere(
          '(seller_payout_ref_hash IS NULL OR seller_payout_ref_hash = :hash)',
          { hash },
        )
        .execute();
      if (saved.affected !== 1)
        throw new ConflictException({
          message: 'This payout is already being recorded',
          code: ErrorCode.DEAL_CONFIRMING,
        });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        throw new ConflictException({
          message: 'This payment reference was already used',
          code: ErrorCode.PAYMENT_REF_ALREADY_USED,
        });
      }
      throw error;
    }
    try {
      await this.send(actor, (c) =>
        c.recordSellerPayout.populateTransaction(id, hash),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.offers.update(
          { id, sellerPayoutRefHash: hash, status: OfferStatus.DELIVERED },
          {
            sellerPayoutRefEnc: null,
            sellerPayoutRefHash: null,
            sellerPaidById: null,
          },
        );
      }
      throw error;
    }
    return this.offerOne(actor, id);
  }

  /**
   * The buyer, or the handler (an operator of the receipt's warehouse site,
   * or the external seller), confirms quantity and
   * condition. Both recorded: delivered. Mismatching quantities are recorded
   * as given and flagged; the ledger counts the deal at its agreed quantity.
   */
  async confirmDelivery(
    actor: AuthUser,
    id: number,
    dto: ConfirmDeliveryDto,
  ): Promise<OfferDto> {
    if (dto.notes) refuseContactDetails(dto.notes);
    const offer = await this.offerIn(id, [OfferStatus.PAID]);
    const listing = await this.listings.findOneByOrFail({
      id: offer.listingId,
    });
    const side =
      holdsRole(actor, Role.BUYER) && offer.buyerId === actor.id
        ? DeliverySide.BUYER
        : (await this.isHandler(actor, listing))
          ? DeliverySide.HANDLER
          : null;
    if (!side)
      throw new ForbiddenException({
        message: 'Only the buyer or the handler confirms delivery',
        code: ErrorCode.DELIVERY_CONFIRM_NOT_ALLOWED,
      });
    if (
      await this.deliveries.exists({
        where: { offerId: id, side, status: 'recorded' },
      })
    ) {
      throw new ConflictException({
        message: `The ${side} has already confirmed this delivery`,
        code: ErrorCode.DELIVERY_ALREADY_CONFIRMED,
        details: { side },
      });
    }

    let photo: Photo | null = null;
    if (dto.photoId) {
      photo = await this.photos.find(dto.photoId).catch(() => null);
      if (!photo || photo.uploadedById !== actor.id) {
        throw new UnprocessableEntityException({
          message: 'photoId must be a photo you uploaded',
          code: ErrorCode.PHOTO_NOT_YOURS,
        });
      }
    }
    const delivery = this.deliveries.create({
      offerId: id,
      side,
      quantity: dto.quantity,
      notes: dto.notes ?? null,
      photoId: photo?.id ?? null,
      photoHash: photo ? photoHash(photo.sha256) : null,
      confirmedById: actor.id,
      status: 'submitted',
      recordedAt: null,
    });
    delivery.qualityHash = deliveryFingerprint(delivery);
    // A previous attempt that never reached the ledger is replaced.
    await this.deliveries.delete({ offerId: id, side, status: 'submitted' });
    await this.deliveries.insert(delivery);
    try {
      await this.send(actor, (c) =>
        c.confirmDelivery.populateTransaction(
          id,
          dto.quantity,
          delivery.qualityHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.deliveries.delete({
          offerId: id,
          side,
          status: 'submitted',
        });
      }
      throw error;
    }
    return this.offerOne(actor, id);
  }

  async listOffers(
    actor: AuthUser,
    q: ListOffersQueryDto,
  ): Promise<Paginated<OfferDto>> {
    const qb = this.offers
      .createQueryBuilder('o')
      .innerJoin(Listing, 'l', 'l.id = o.listing_id')
      .where('o.status IS NOT NULL');
    await this.scopeOffers(actor, qb, q.side);
    if (q.listingId) qb.andWhere('o.listing_id = :lid', { lid: q.listingId });
    if (q.status) qb.andWhere('o.status = :st', { st: q.status });
    if (q.discrepancy) {
      // Both sides agree with the deal exactly when neither differs from it.
      qb.andWhere(
        'EXISTS (SELECT 1 FROM deliveries d WHERE d.offer_id = o.id AND d.quantity <> o.quantity)',
      );
    }
    if (q.payoutDue) {
      qb.andWhere("o.status = 'delivered'");
    }
    this.searchOffers(actor, qb, q.q);
    const [rows, total] = await qb
      .orderBy('o.id', 'DESC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.offerDtos(actor, rows), total, q);
  }

  async offerOne(actor: AuthUser, id: number): Promise<OfferDto> {
    const qb = this.offers
      .createQueryBuilder('o')
      .innerJoin(Listing, 'l', 'l.id = o.listing_id')
      .where('o.id = :id AND o.status IS NOT NULL', { id });
    await this.scopeOffers(actor, qb);
    const offer = await qb.getOne();
    if (!offer)
      throw new NotFoundException({
        message: 'Offer not found',
        code: ErrorCode.OFFER_NOT_FOUND,
      });
    return (await this.offerDtos(actor, [offer]))[0];
  }

  /** The photo a side attached to its delivery confirmation. */
  async deliveryPhoto(
    actor: AuthUser,
    id: number,
    side: DeliverySide,
  ): Promise<Photo> {
    await this.offerOne(actor, id);
    const delivery = await this.deliveries.findOneBy({ offerId: id, side });
    if (!delivery?.photoId)
      throw new NotFoundException({
        message: 'No photo for this delivery',
        code: ErrorCode.DELIVERY_HAS_NO_PHOTO,
      });
    return this.photos.find(delivery.photoId);
  }

  // --- Rules ---

  private async openListing(id: number): Promise<Listing> {
    return this.listingIn(id, [ListingStatus.OPEN]);
  }

  private async pendingListing(id: number): Promise<Listing> {
    return this.listingIn(id, [ListingStatus.PENDING]);
  }

  private async listingIn(
    id: number,
    allowed: ListingStatus[],
  ): Promise<Listing> {
    const listing = await this.listings.findOneBy({ id });
    if (!listing || listing.status === null)
      throw new NotFoundException({
        message: 'Listing not found',
        code: ErrorCode.LISTING_NOT_FOUND,
      });
    if (!allowed.includes(listing.status)) {
      throw new ConflictException({
        message: `This listing is ${listing.status}`,
        code: ErrorCode.LISTING_WRONG_STATUS,
        details: { status: listing.status },
      });
    }
    return listing;
  }

  /** Waiting for approval or turned down: only staff and its own seller see it. */
  private async visibleListing(id: number, actor: AuthUser): Promise<Listing> {
    const listing = await this.listings.findOneBy({ id });
    const hidden =
      !!listing?.status &&
      HIDDEN.has(listing.status) &&
      !STAFF.has(actor.role) &&
      listing.sellerId !== actor.id;
    if (!listing || listing.status === null || hidden)
      throw new NotFoundException({
        message: 'Listing not found',
        code: ErrorCode.LISTING_NOT_FOUND,
      });
    return listing;
  }

  /** Offers are decided by the listing's seller, receipt or own produce alike. */
  private requireDecider(actor: AuthUser, l: Listing): void {
    if (!this.isSellerSide(actor, l))
      throw new ForbiddenException({
        message: 'Offers are decided by the seller on their own listing',
        code: ErrorCode.OFFER_DECIDE_NOT_ALLOWED,
      });
  }

  /**
   * Produce words for everyone; the seller as a person only for WeGro's
   * side (a match would tell a buyer who a seller is).
   */
  private searchListings(
    actor: AuthUser,
    qb: SelectQueryBuilder<Listing>,
    q?: string,
  ): void {
    const text = (q ?? '').trim();
    if (!text) return;
    const office = STAFF.has(actor.role);
    const words = searchWords(text);
    const codes = this.catalog.produceTypes
      .list(true)
      .filter((p) =>
        words.every((w) => matchesWord(p.name, w) || matchesWord(p.nameBn, w)),
      )
      .map((p) => p.code);
    const seller = office
      ? this.search.condition('l.seller_id', text, 'Seller')
      : null;
    qb.andWhere(
      new Brackets((b) => {
        b.where('1 = 0');
        if (words.length > 0 && codes.length > 0) {
          b.orWhere('l.produce_code IN (:...qcodes)', { qcodes: codes });
        }
        if (seller) b.orWhere(seller.sql, seller.params);
      }),
    );
  }

  /**
   * The offer number (#12) and produce words for everyone; the buyer or
   * seller as a person only for those who may know them (a match would
   * otherwise confirm who the other side is).
   */
  private searchOffers(
    actor: AuthUser,
    qb: SelectQueryBuilder<Offer>,
    q?: string,
  ): void {
    const text = (q ?? '').trim();
    if (!text) return;
    const number = /^#?(\d{1,12})$/.exec(text);
    const words = searchWords(text);
    const codes = this.catalog.produceTypes
      .list(true)
      .filter((p) =>
        words.every((w) => matchesWord(p.name, w) || matchesWord(p.nameBn, w)),
      )
      .map((p) => p.code);
    const buyer = SEES_BUYERS.has(actor.role)
      ? this.search.condition('o.buyer_id', text, 'Buyer')
      : null;
    const seller = STAFF.has(actor.role)
      ? this.search.condition('l.seller_id', text, 'Seller')
      : null;
    qb.andWhere(
      new Brackets((b) => {
        b.where('1 = 0');
        if (number) b.orWhere('o.id = :ono', { ono: Number(number[1]) });
        if (words.length > 0 && codes.length > 0) {
          b.orWhere('l.produce_code IN (:...ocodes)', { ocodes: codes });
        }
        if (buyer) b.orWhere(buyer.sql, buyer.params);
        if (seller) b.orWhere(seller.sql, seller.params);
      }),
    );
  }

  private async offerIn(id: number, allowed: OfferStatus[]): Promise<Offer> {
    const offer = await this.offers.findOneBy({ id });
    if (!offer || offer.status === null)
      throw new NotFoundException({
        message: 'Offer not found',
        code: ErrorCode.OFFER_NOT_FOUND,
      });
    if (!allowed.includes(offer.status))
      throw new ConflictException({
        message: `This offer is ${offer.status}`,
        code: ErrorCode.OFFER_WRONG_STATUS,
        details: { status: offer.status },
      });
    return offer;
  }

  /** The listing's seller: the owner of its receipt, or of the produce. */
  private isSellerSide(actor: AuthUser, l: Listing): boolean {
    return holdsRole(actor, Role.SELLER) && l.sellerId === actor.id;
  }

  /** Receipt: an operator of the issuing site. External: the seller. */
  private async isHandler(actor: AuthUser, l: Listing): Promise<boolean> {
    if (l.receiptId === null) {
      return holdsRole(actor, Role.SELLER) && l.sellerId === actor.id;
    }
    if (actor.role !== Role.WAREHOUSE) return false;
    const [receipt, operator] = await Promise.all([
      this.receipts.findOne({
        where: { id: l.receiptId },
        select: { id: true, siteId: true },
      }),
      this.operators.findOne({
        where: { operatorId: actor.id, siteId: Not(IsNull()) },
      }),
    ]);
    return !!receipt && operator?.siteId === receipt.siteId;
  }

  /**
   * Staff see every offer; buyers their own; sellers' sides and handlers the
   * offers on listings they sell or hand over. Someone who both buys and sells
   * sees both, or the one `side` asked for.
   */
  private async scopeOffers(
    actor: AuthUser,
    qb: SelectQueryBuilder<Offer>,
    side?: OfferSide,
  ): Promise<void> {
    if (STAFF.has(actor.role)) return;
    const buyer = holdsRole(actor, Role.BUYER);
    const seller = holdsRole(actor, Role.SELLER);
    if (buyer || seller) {
      const mine = [
        ...(buyer && side !== OfferSide.SELLING ? ['o.buyer_id = :me'] : []),
        ...(seller && side !== OfferSide.BUYING ? ['l.seller_id = :me'] : []),
      ];
      qb.andWhere(mine.length ? `(${mine.join(' OR ')})` : 'FALSE', {
        me: actor.id,
      });
      return;
    }
    switch (actor.role) {
      case Role.WAREHOUSE:
        qb.andWhere(
          `EXISTS (SELECT 1 FROM warehouse_receipts r JOIN warehouse_operators w ON w.site_id = r.site_id
                    WHERE r.id = l.receipt_id AND w.operator_id = :me)`,
          { me: actor.id },
        );
        return;
      default:
        qb.andWhere('FALSE');
    }
  }

  private ledger(): TradeLedger {
    return this.contracts.get('TradeLedger');
  }

  private async send(
    actor: AuthUser,
    build: (c: TradeLedger) => Promise<ContractTransaction>,
  ) {
    const result = await this.tx.send(actor.keyIndex, 'TradeLedger', build);
    await this.applier.apply(result);
    return result;
  }

  // --- Views ---

  produceRef(code: string): ProduceRefDto {
    const produce = this.catalog.produceTypes.get(code);
    const unit = produce ? this.catalog.units.get(produce.unitCode) : undefined;
    return {
      code,
      name: produce?.name ?? code,
      nameBn: produce?.nameBn ?? code,
      unit: unit?.symbol ?? '',
      unitBn: unit?.symbolBn ?? '',
    };
  }

  /** One query each for receipts' sites, details and names, whatever the page size. */
  private async listingDtos(
    actor: AuthUser,
    rows: Listing[],
  ): Promise<ListingDto[]> {
    if (rows.length === 0) return [];
    const receiptIds = rows.flatMap((l) => (l.receiptId ? [l.receiptId] : []));
    const detailIds = rows.flatMap((l) => (l.detailsId ? [l.detailsId] : []));
    const [receipts, details] = await Promise.all([
      receiptIds.length
        ? this.receipts.find({
            where: { id: In(receiptIds) },
            select: { id: true, siteId: true },
          })
        : [],
      detailIds.length ? this.details.findBy({ id: In(detailIds) }) : [],
    ]);
    const siteIds = [...new Set(receipts.map((r) => r.siteId))];
    const sites = siteIds.length
      ? await this.sites.find({
          where: { id: In(siteIds) },
          select: { id: true, districtCode: true },
        })
      : [];
    const siteOf = new Map(receipts.map((r) => [r.id, r.siteId]));
    const districtOfSite = new Map(sites.map((s) => [s.id, s.districtCode]));
    const detailsOf = new Map(details.map((d) => [d.id, d]));
    const sellers = await this.sellerRefs(actor, rows);
    return rows.map((l) => {
      const d = l.detailsId ? detailsOf.get(l.detailsId) : undefined;
      // Where the goods are: the receipt's warehouse, or the seller's district.
      const district =
        (l.receiptId
          ? districtOfSite.get(siteOf.get(l.receiptId) ?? '')
          : d?.districtCode) ?? '';
      return {
        id: l.id,
        district: {
          code: district,
          name: isDistrictCode(district)
            ? BD_DISTRICTS[district].name
            : district,
        },
        produce: this.produceRef(l.produceCode),
        source: l.receiptId ? ('warehouse' as const) : ('seller' as const),
        receiptId: l.receiptId,
        seller: sellers(l),
        quantity: l.quantity,
        available: l.available,
        askingUnitPrice: poishaToTaka(l.askingUnitPrice),
        unpaidDeals: l.unpaidDeals,
        status: l.status!,
        createdAt: l.createdAt,
        closedAt: l.closedAt,
        description: d?.description ?? null,
        photos: (d?.photos ?? []).map(
          (_, i) => `/api/listings/${l.id}/photos/${i}`,
        ),
        rejectReason: l.rejectReason,
        decidedAt: l.decidedAt,
      };
    });
  }

  /**
   * Who sells each listing (names in one query). Only WeGro's staff and the
   * seller themselves learn who it is; to anyone else the seller has no id
   * or name at all, so buyers cannot go around the platform to reach them.
   */
  private async sellerRefs(
    actor: AuthUser,
    rows: Pick<Listing, 'receiptId' | 'sellerId'>[],
  ): Promise<(l: Pick<Listing, 'receiptId' | 'sellerId'>) => SellerDto> {
    const knows = (id: string): boolean =>
      STAFF.has(actor.role) || id === actor.id;
    const names = await this.people.names(
      rows.flatMap((l) => (knows(l.sellerId) ? [l.sellerId] : [])),
    );
    return (l) =>
      knows(l.sellerId)
        ? { id: l.sellerId, name: names.get(l.sellerId) ?? '' }
        : { id: null, name: null };
  }

  /** One query each for listings, deliveries and names, whatever the page size. */
  private async offerDtos(actor: AuthUser, rows: Offer[]): Promise<OfferDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((o) => o.id);
    const [listings, deliveries, now] = await Promise.all([
      this.listings.find({
        where: { id: In([...new Set(rows.map((o) => o.listingId))]) },
        select: {
          id: true,
          produceCode: true,
          receiptId: true,
          sellerId: true,
        },
      }),
      this.deliveries.findBy({ offerId: In(ids) }),
      this.clock.now(),
    ]);
    const listingOf = new Map(listings.map((l) => [l.id, l]));
    // Those who may know the buyer: never the seller's side of the sale. Each
    // deal on its own, for someone who is the buyer on one and the seller on another.
    const seesBuyer = (o: Offer): boolean =>
      SEES_BUYERS.has(actor.role) || o.buyerId === actor.id;
    const [names, sellerOf] = await Promise.all([
      this.people.names(rows.filter(seesBuyer).map((o) => o.buyerId)),
      this.sellerRefs(actor, listings),
    ]);
    const bySide = new Map(
      deliveries.map((d) => [`${d.offerId}:${d.side}`, d]),
    );
    const seesPayments = SEES_PAYMENTS.has(actor.role);
    // What was sent is between the buyer and those who check payments.
    const seesMoney = (o: Offer): boolean =>
      seesPayments || o.buyerId === actor.id;
    const moneyIds = rows.filter(seesMoney).map((o) => o.id);
    const money = moneyIds.length
      ? await this.payments(moneyIds)
      : new Map<number, typeof NONE>();
    const view = (o: Offer, side: DeliverySide): DeliveryViewDto | null => {
      const d = bySide.get(`${o.id}:${side}`);
      return d
        ? {
            quantity: d.quantity,
            notes: d.notes,
            photoUrl: d.photoId
              ? `/api/offers/${o.id}/deliveries/${side}/photo`
              : null,
            status: d.status,
            recordedAt: d.recordedAt,
          }
        : null;
    };
    return rows.map((o) => {
      const buyerDelivery = view(o, DeliverySide.BUYER);
      const handlerDelivery = view(o, DeliverySide.HANDLER);
      const listing = listingOf.get(o.listingId);
      const external = !!listing && listing.receiptId === null;
      const amount = o.unitPrice * BigInt(o.quantity);
      const { paid, underReview } = money.get(o.id) ?? NONE;
      const onHold = o.pausedRemaining !== null;
      return {
        id: o.id,
        listingId: o.listingId,
        produce: this.produceRef(listing?.produceCode ?? ''),
        buyer: seesBuyer(o)
          ? { id: o.buyerId, name: names.get(o.buyerId) ?? '' }
          : { id: null, name: null },
        quantity: o.quantity,
        unitPrice: poishaToTaka(o.unitPrice),
        amount: poishaToTaka(o.unitPrice * BigInt(o.quantity)),
        status: o.status!,
        madeAt: o.madeAt,
        paymentDueAt: o.paymentDueAt,
        overdue:
          o.status === OfferStatus.APPROVED &&
          !onHold &&
          !!o.paymentDueAt &&
          o.paymentDueAt <= now,
        onHold,
        pausedRemainingSeconds: o.pausedRemaining,
        ...(seesMoney(o) && {
          paid: poishaToTaka(paid),
          underReview: poishaToTaka(underReview),
          remaining:
            o.buyerFee == null
              ? null
              : poishaToTaka(leftToPay(amount + o.buyerFee, paid, underReview)),
        }),
        paidAt: o.paidAt,
        receiptPartId: o.receiptPartId,
        buyerDelivery,
        handlerDelivery,
        discrepancy: [buyerDelivery, handlerDelivery].some(
          (d) => d && d.quantity !== o.quantity,
        ),
        deliveredAt: o.deliveredAt,
        seller: listing
          ? sellerOf(listing)
          : { id: null, name: null },
        external,
        buyerFee: o.buyerFee == null ? null : poishaToTaka(o.buyerFee),
        sellerFee: o.sellerFee == null ? null : poishaToTaka(o.sellerFee),
        buyerPays:
          o.buyerFee == null ? null : poishaToTaka(amount + o.buyerFee),
        sellerReceives:
          o.sellerFee == null ? null : poishaToTaka(amount - o.sellerFee),
        sellerPaidAt: o.sellerPaidAt ?? null,
        ...(seesPayments && {
          paymentReference: o.paymentRefEnc
            ? this.crypto.decrypt(o.paymentRefEnc, offerContext(o.id))
            : null,
          sellerPayoutReference: o.sellerPayoutRefEnc
            ? this.crypto.decrypt(o.sellerPayoutRefEnc, payoutContext(o.id))
            : null,
        }),
      };
    });
  }
}

const NONE = { paid: 0n, underReview: 0n };

/** Free text the other side of a sale reads must not say how to reach its writer. */
function refuseContactDetails(text: string): void {
  if (hasContactDetails(text)) {
    throw new UnprocessableEntityException({
      message:
        'Remove phone numbers, email addresses and links: WeGro arranges every handover',
      code: ErrorCode.CONTACT_DETAILS_NOT_ALLOWED,
    });
  }
}

/** What the buyer still has to send; never below nothing. */
function leftToPay(total: bigint, paid: bigint, underReview: bigint): bigint {
  const left = total - paid - underReview;
  return left > 0n ? left : 0n;
}

const offerContext = (id: number) => `offers.payment_ref:${id}`;
const payoutContext = (id: number) => `offers.seller_payout_ref:${id}`;

/** The ledger's detailsHash of an external listing: everything the seller wrote, bound to its id. */
export function listingFingerprint(
  d: Pick<
    ListingDetails,
    | 'id'
    | 'sellerId'
    | 'produceCode'
    | 'quantity'
    | 'askingUnitPrice'
    | 'districtCode'
    | 'description'
    | 'photos'
  >,
): string {
  return fingerprint('trade.external_listing', {
    v: 1,
    detailsId: d.id,
    sellerId: d.sellerId,
    produceCode: d.produceCode,
    quantity: d.quantity,
    askingUnitPrice: d.askingUnitPrice.toString(),
    districtCode: d.districtCode,
    description: d.description,
    photoHashes: d.photos.map((p) => p.hash),
  });
}

/** The ledger's qualityHash: what this side confirmed, bound to the deal and side. */
export function deliveryFingerprint(
  d: Pick<Delivery, 'offerId' | 'side' | 'quantity' | 'notes' | 'photoHash'>,
): string {
  return fingerprint('trade.delivery', {
    v: 1,
    offerId: d.offerId,
    side: d.side,
    quantity: d.quantity,
    notes: d.notes,
    photoHash: d.photoHash,
  });
}
