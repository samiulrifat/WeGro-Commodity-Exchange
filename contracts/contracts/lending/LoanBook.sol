// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {WarehouseReceipt} from "../warehouse/WarehouseReceipt.sol";
import {ICommissionRate} from "./ICommissionRate.sol";
import {ILenderDesk} from "./ILenderDesk.sol";

/// @title LoanBook
/// @notice Who lends against warehouse receipts. WeGro is a lender from the
/// start, with no staff of its own: Accounts acts for it. The super admin
/// adds partner banks, and puts each lender staff member at one of them, for
/// good. A lender's id is also its ledger account, which can hold crop it
/// takes. A partner bank made inactive takes no new applications; what it
/// already lent carries on.
///
/// A seller applies to a lender against a New Loan receipt, which is held
/// (pledged) for it: one application or loan per receipt at a time. The
/// seller may withdraw while it waits. The lender decides: Accounts for
/// WeGro, a bank's own staff for that bank. Approving records the amount,
/// the yearly rate and when it falls due; the money moves outside the
/// exchange. Marked repaid, the receipt is For Sale again; not repaid by
/// the due moment, the lender may claim the whole receipt.
///
/// A seller who owes WeGro a loan (one running here, or one made outside the
/// exchange) may choose Loan Settlement for a receipt. WeGro's Output team
/// offers terms: the loan, what is owed and a price per kg. The seller
/// accepts, rejects (the receipt is theirs to choose again) or asks a higher
/// price, which Output accepts or answers with a new offer, until one side
/// accepts. Output then confirms it: the price decides how many whole units
/// of the receipt WeGro takes (rounded up) to cover what is owed and WeGro's
/// commission on what it takes (the trade rate, off the value first); the
/// rest stays the seller's, For Sale. Rounding up to whole units leaves an
/// extra, which Accounts pays the seller. Crop worth less than the loan is
/// all taken, and what is still owed is recorded. A loan running here that
/// the crop covers is closed and its pledged receipt is For Sale again; one
/// it doesn't cover keeps running, its receipt still held. A seller who owes
/// WeGro nothing gets the receipt back, to choose again.
contract LoanBook is AccessGuarded, ILenderDesk {
    /// @notice WeGro's id as a lender: shaped as the platform's ids are (a
    /// uuid, 00000000-0000-4000-8000-000000000001, left-padded), so it can own
    /// receipts as anyone's id does.
    bytes32 public constant WEGRO = bytes32(uint256(0x00000000000040008000000000000001));

    struct Lender {
        /// @notice Fingerprint of its details (the bank, its names).
        bytes32 detailsHash;
        bool active;
        /// @notice 0 = never added.
        uint64 addedAt;
    }

    mapping(bytes32 lenderId => Lender) private _lenders;

    /// @notice The lender each lender staff member works for; zero = none.
    mapping(bytes32 staffId => bytes32 lenderId) public lenderOf;

    enum LoanStatus {
        None,
        Applied,
        Withdrawn,
        Declined,
        Active,
        Repaid,
        Defaulted,
        /// @notice A WeGro application Operations recorded: waiting for CRM.
        Recorded,
        /// @notice CRM recommended less than asked: waiting for the seller.
        Recommended,
        /// @notice Terms agreed: waiting for Accounts to disburse.
        Accepted
    }

    struct Loan {
        bytes32 receiptId;
        bytes32 borrower;
        bytes32 lenderId;
        /// @notice Fingerprint of the application (amount asked, term, note).
        bytes32 detailsHash;
        /// @notice Fingerprint of the approval (its terms and payment reference);
        /// for WeGro, of CRM's recommendation.
        bytes32 termsHash;
        /// @notice For WeGro, fingerprint of the disbursement's payment reference.
        bytes32 paymentHash;
        /// @notice Asked for, in poisha.
        uint128 asked;
        /// @notice Lent (for WeGro, recommended), in poisha; 0 until then.
        uint128 amount;
        /// @notice Yearly interest, in basis points.
        uint32 rateBps;
        /// @notice From this moment the loan is overdue and may be claimed.
        uint64 dueAt;
        LoanStatus status;
    }

    enum SettlementStatus {
        None,
        Settled,
        Returned,
        /// @notice Output's terms wait for the seller.
        Offered,
        /// @notice The seller asked a higher price: it waits for Output.
        Countered,
        /// @notice Both sides agree: it waits for Output to confirm.
        Agreed
    }

    struct Settlement {
        bytes32 receiptId;
        bytes32 seller;
        /// @notice The WeGro loan running here it paid towards; zero for a
        /// loan made outside the exchange (or a receipt returned).
        bytes32 loanId;
        /// @notice The receipt WeGro now holds: the same one when all was taken.
        bytes32 takenReceiptId;
        /// @notice Fingerprint of the terms on the table (the loan's reference
        /// among them), or of the reason a receipt was returned.
        bytes32 termsHash;
        /// @notice Fingerprint of the extra paid to the seller (amount and
        /// reference); zero until Accounts pays it.
        bytes32 payoutHash;
        /// @notice Owed, in poisha.
        uint128 owed;
        /// @notice The price per kg on the table, then the one it was settled at, in poisha.
        uint128 pricePerKg;
        /// @notice Owed still after the crop taken, in poisha.
        uint128 stillOwed;
        /// @notice WeGro's commission on the value taken, in poisha.
        uint128 commission;
        /// @notice What the crop taken is worth beyond the commission and what
        /// was owed, in poisha: Accounts pays it to the seller.
        uint128 extra;
        /// @notice Kilograms taken.
        uint64 quantityTaken;
        /// @notice The commission rate when it was confirmed, in basis points.
        uint16 commissionBps;
        SettlementStatus status;
    }

    /// @notice The receipt contract loans are held against.
    WarehouseReceipt public immutable receipts;
    mapping(bytes32 loanId => Loan) private _loans;
    mapping(bytes32 settlementId => Settlement) private _settlements;
    /// @notice The settlement being bargained or agreed for a receipt; zero = none.
    mapping(bytes32 receiptId => bytes32 settlementId) public openSettlementOf;
    /// @notice Where WeGro's commission rate is kept (the order book).
    ICommissionRate public commissionRates;

    event LenderAdded(bytes32 indexed lenderId, bytes32 detailsHash, bytes32 addedBy);
    event LenderUpdated(bytes32 indexed lenderId, bytes32 detailsHash);
    event LenderActiveSet(bytes32 indexed lenderId, bool active);
    event LenderStaffSet(bytes32 indexed staffId, bytes32 indexed lenderId);
    event LoanApplied(
        bytes32 indexed loanId,
        bytes32 indexed receiptId,
        bytes32 indexed lenderId,
        bytes32 borrower,
        bytes32 detailsHash
    );
    event LoanWithdrawn(bytes32 indexed loanId, bytes32 indexed receiptId);
    event LoanDeclined(bytes32 indexed loanId, bytes32 indexed receiptId, bytes32 reasonHash, bytes32 by);
    event LoanApproved(
        bytes32 indexed loanId,
        bytes32 indexed receiptId,
        uint128 amount,
        uint32 rateBps,
        uint64 dueAt,
        bytes32 termsHash,
        bytes32 by
    );
    event LoanRecorded(bytes32 indexed loanId, bytes32 noteHash, bytes32 by);
    /// @notice `full`: all that was asked, straight to Accounts; else to the seller.
    event LoanRecommended(
        bytes32 indexed loanId, uint128 amount, uint32 rateBps, uint64 dueAt, bytes32 termsHash, bool full, bytes32 by
    );
    event LoanTermsAccepted(bytes32 indexed loanId);
    event LoanSentBack(bytes32 indexed loanId, bytes32 reasonHash, bytes32 by);
    event LoanDisbursed(
        bytes32 indexed loanId,
        bytes32 indexed receiptId,
        uint128 amount,
        uint32 rateBps,
        uint64 dueAt,
        bytes32 paymentHash,
        bytes32 by
    );
    event LoanRepaid(bytes32 indexed loanId, bytes32 indexed receiptId, bytes32 by);
    event LoanDefaulted(bytes32 indexed loanId, bytes32 indexed receiptId, bytes32 indexed lenderId, bytes32 by);
    event LoanSettled(
        bytes32 indexed settlementId,
        bytes32 indexed receiptId,
        bytes32 indexed seller,
        bytes32 loanId,
        bytes32 takenReceiptId,
        uint256 quantityTaken,
        uint128 owed,
        uint128 pricePerKg,
        uint128 stillOwed,
        bytes32 termsHash,
        bytes32 by
    );
    event SettlementReturned(
        bytes32 indexed settlementId, bytes32 indexed receiptId, bytes32 indexed seller, bytes32 reasonHash, bytes32 by
    );
    event SettlementOffered(
        bytes32 indexed settlementId,
        bytes32 indexed receiptId,
        bytes32 indexed seller,
        bytes32 loanId,
        uint128 owed,
        uint128 pricePerKg,
        bytes32 termsHash,
        bytes32 by
    );
    event SettlementCountered(bytes32 indexed settlementId, uint128 pricePerKg, bytes32 termsHash, bytes32 by);
    event SettlementAgreed(bytes32 indexed settlementId, uint128 pricePerKg, bytes32 by);
    event SettlementRejected(bytes32 indexed settlementId, bytes32 indexed receiptId, bytes32 by);
    /// @notice What a confirmed settlement leaves: the commission and the extra.
    event SettlementCommission(bytes32 indexed settlementId, uint16 commissionBps, uint128 commission, uint128 extra);
    event SettlementPaidOut(bytes32 indexed settlementId, bytes32 payoutHash, bytes32 refHash, bytes32 by);
    event CommissionRatesSet(address rates);

    error ZeroValue();
    error LenderExists(bytes32 lenderId);
    error LenderNotFound(bytes32 lenderId);
    error NotAPartnerBank(bytes32 lenderId);
    error LenderUnchanged(bytes32 lenderId);
    error NotLenderStaff(bytes32 staffId);
    error StaffAlreadyPlaced(bytes32 staffId, bytes32 lenderId);
    error LenderInactive(bytes32 lenderId);
    error LoanExists(bytes32 loanId);
    error LoanNotFound(bytes32 loanId);
    error WrongLoanStatus(bytes32 loanId, LoanStatus status);
    error NotBorrower(address account);
    error NotLenderSide(address account, bytes32 lenderId);
    /// @notice A step of a WeGro loan taken by someone without its office role.
    error NotYourStep(address account, bytes32 role);
    /// @notice A WeGro-only step on a bank's loan.
    error NotAWeGroLoan(bytes32 loanId);
    error InvalidTerms();
    error NotDueYet(bytes32 loanId, uint64 dueAt);
    error SettlementExists(bytes32 settlementId);
    error NotSellersWeGroLoan(bytes32 loanId);
    error WrongSettlementStatus(bytes32 settlementId, SettlementStatus status);
    /// @notice Another settlement of this receipt is being bargained or agreed.
    error SettlementOpen(bytes32 receiptId, bytes32 settlementId);
    /// @notice Only an issued Loan Settlement receipt a seller holds is settled.
    error ReceiptNotSettleable(bytes32 receiptId);
    error NotTheSeller(address account);
    /// @notice A settlement with no extra, or one already paid.
    error NoPayoutDue(bytes32 settlementId);

    constructor(AccessRegistry registry_, WarehouseReceipt receipts_) AccessGuarded(registry_) {
        if (address(receipts_) == address(0)) revert ZeroValue();
        receipts = receipts_;
        _lenders[WEGRO] = Lender({detailsHash: keccak256("WeGro"), active: true, addedAt: uint64(block.timestamp)});
        emit LenderAdded(WEGRO, keccak256("WeGro"), Roles.SUPER_ADMIN_ID);
    }

    /// @notice Where WeGro's commission rate is read from: the order book.
    function setCommissionRates(ICommissionRate rates) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        commissionRates = rates;
        emit CommissionRatesSet(address(rates));
    }

    /// @notice A partner bank, active from now.
    function addLender(bytes32 lenderId, bytes32 detailsHash) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (lenderId == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
        if (_lenders[lenderId].addedAt != 0) revert LenderExists(lenderId);
        _lenders[lenderId] = Lender({detailsHash: detailsHash, active: true, addedAt: uint64(block.timestamp)});
        emit LenderAdded(lenderId, detailsHash, _callerId());
    }

    /// @notice New details of a partner bank (its names).
    function updateLender(bytes32 lenderId, bytes32 detailsHash) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (detailsHash == bytes32(0)) revert ZeroValue();
        Lender storage l = _partnerBank(lenderId);
        if (l.detailsHash == detailsHash) revert LenderUnchanged(lenderId);
        l.detailsHash = detailsHash;
        emit LenderUpdated(lenderId, detailsHash);
    }

    /// @notice Takes new applications or not; loans already made carry on.
    function setLenderActive(bytes32 lenderId, bool active) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        Lender storage l = _partnerBank(lenderId);
        if (l.active == active) revert LenderUnchanged(lenderId);
        l.active = active;
        emit LenderActiveSet(lenderId, active);
    }

    /// @notice Puts someone registered as lender staff at a partner bank, for good.
    function placeStaff(bytes32 staffId, bytes32 lenderId) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        _partnerBank(lenderId);
        AccessRegistry.Participant memory p = registry.getParticipant(staffId);
        if (p.role != Roles.LENDER) revert NotLenderStaff(staffId);
        bytes32 placed = lenderOf[staffId];
        if (placed != bytes32(0)) revert StaffAlreadyPlaced(staffId, placed);
        lenderOf[staffId] = lenderId;
        emit LenderStaffSet(staffId, lenderId);
    }

    // --- Loans ---

    /// @notice The holder of a New Loan receipt, a verified seller, asks an
    /// active lender for a loan against it.
    function applyForLoan(bytes32 loanId, bytes32 receiptId, bytes32 lenderId, uint128 asked, bytes32 detailsHash)
        external
    {
        if (loanId == bytes32(0) || detailsHash == bytes32(0) || asked == 0) revert ZeroValue();
        if (_loans[loanId].status != LoanStatus.None) revert LoanExists(loanId);
        bytes32 borrower = registry.participantOf(msg.sender);
        if (
            borrower == bytes32(0) || receipts.getReceipt(receiptId).owner != borrower
                || !registry.isVerifiedAs(borrower, Roles.SELLER)
        ) revert NotBorrower(msg.sender);
        Lender storage l = _lenders[lenderId];
        if (l.addedAt == 0) revert LenderNotFound(lenderId);
        if (!l.active) revert LenderInactive(lenderId);
        receipts.pledge(receiptId);
        _loans[loanId] = Loan({
            receiptId: receiptId,
            borrower: borrower,
            lenderId: lenderId,
            detailsHash: detailsHash,
            termsHash: bytes32(0),
            paymentHash: bytes32(0),
            asked: asked,
            amount: 0,
            rateBps: 0,
            dueAt: 0,
            status: LoanStatus.Applied
        });
        emit LoanApplied(loanId, receiptId, lenderId, borrower, detailsHash);
    }

    /// @notice The seller takes back an application not yet paid out: at any
    /// step before Accounts disburses (a lower amount they won't take, say).
    function withdrawLoan(bytes32 loanId) external {
        Loan storage loan = _loans[loanId];
        LoanStatus st = loan.status;
        if (st == LoanStatus.None) revert LoanNotFound(loanId);
        if (
            st != LoanStatus.Applied && st != LoanStatus.Recorded && st != LoanStatus.Recommended
                && st != LoanStatus.Accepted
        ) revert WrongLoanStatus(loanId, st);
        if (registry.participantOf(msg.sender) != loan.borrower) revert NotBorrower(msg.sender);
        loan.status = LoanStatus.Withdrawn;
        receipts.releasePledge(loan.receiptId, false);
        emit LoanWithdrawn(loanId, loan.receiptId);
    }

    /// @notice The lender turns an application down, with a reason: a bank's
    /// staff while it waits, CRM once Operations recorded a WeGro one.
    function declineLoan(bytes32 loanId, bytes32 reasonHash) external {
        if (reasonHash == bytes32(0)) revert ZeroValue();
        Loan storage loan = _loans[loanId];
        bytes32 by;
        if (loan.lenderId == WEGRO) {
            loan = _inStatus(loanId, LoanStatus.Recorded);
            by = _step(Roles.CRM);
        } else {
            loan = _inStatus(loanId, LoanStatus.Applied);
            by = _lenderSide(loan.lenderId);
        }
        loan.status = LoanStatus.Declined;
        receipts.releasePledge(loan.receiptId, false);
        emit LoanDeclined(loanId, loan.receiptId, reasonHash, by);
    }

    /// @notice A partner bank approves: the amount lent (poisha), the yearly
    /// rate (basis points), when it falls due, and the approval's fingerprint.
    /// WeGro's go through Operations, CRM and Accounts instead.
    function approveLoan(bytes32 loanId, uint128 amount, uint32 rateBps, uint64 dueAt, bytes32 termsHash)
        external
    {
        Loan storage loan = _inStatus(loanId, LoanStatus.Applied);
        if (loan.lenderId == WEGRO) revert NotAPartnerBank(WEGRO);
        bytes32 by = _lenderSide(loan.lenderId);
        _checkTerms(amount, rateBps, dueAt, termsHash);
        loan.amount = amount;
        loan.rateBps = rateBps;
        loan.dueAt = dueAt;
        loan.termsHash = termsHash;
        loan.status = LoanStatus.Active;
        emit LoanApproved(loanId, loan.receiptId, amount, rateBps, dueAt, termsHash, by);
    }

    // --- A WeGro loan's steps: Operations, CRM, the seller, Accounts ---

    /// @notice Operations records a WeGro application and sends it to CRM,
    /// with a note's fingerprint (zero for none).
    function recordLoan(bytes32 loanId, bytes32 noteHash) external {
        Loan storage loan = _wegroIn(loanId, LoanStatus.Applied);
        bytes32 by = _step(Roles.OPERATIONS);
        loan.status = LoanStatus.Recorded;
        emit LoanRecorded(loanId, noteHash, by);
    }

    /// @notice CRM recommends the terms: an amount up to what was asked, the
    /// yearly rate and the due moment. All that was asked goes straight to
    /// Accounts; less waits for the seller to accept.
    function recommendLoan(bytes32 loanId, uint128 amount, uint32 rateBps, uint64 dueAt, bytes32 termsHash)
        external
    {
        Loan storage loan = _wegroIn(loanId, LoanStatus.Recorded);
        bytes32 by = _step(Roles.CRM);
        _checkTerms(amount, rateBps, dueAt, termsHash);
        if (amount > loan.asked) revert InvalidTerms();
        bool full = amount == loan.asked;
        loan.amount = amount;
        loan.rateBps = rateBps;
        loan.dueAt = dueAt;
        loan.termsHash = termsHash;
        loan.status = full ? LoanStatus.Accepted : LoanStatus.Recommended;
        emit LoanRecommended(loanId, amount, rateBps, dueAt, termsHash, full, by);
    }

    /// @notice The seller takes the lower amount CRM recommended.
    function acceptTerms(bytes32 loanId) external {
        Loan storage loan = _inStatus(loanId, LoanStatus.Recommended);
        if (registry.participantOf(msg.sender) != loan.borrower) revert NotBorrower(msg.sender);
        loan.status = LoanStatus.Accepted;
        emit LoanTermsAccepted(loanId);
    }

    /// @notice Accounts sends agreed terms back to CRM, with a reason: CRM
    /// recommends again.
    function sendBackLoan(bytes32 loanId, bytes32 reasonHash) external {
        if (reasonHash == bytes32(0)) revert ZeroValue();
        Loan storage loan = _wegroIn(loanId, LoanStatus.Accepted);
        bytes32 by = _step(Roles.ACCOUNTS);
        loan.amount = 0;
        loan.rateBps = 0;
        loan.dueAt = 0;
        loan.termsHash = bytes32(0);
        loan.status = LoanStatus.Recorded;
        emit LoanSentBack(loanId, reasonHash, by);
    }

    /// @notice Accounts pays the agreed amount out (outside the exchange) and
    /// records the payment reference's fingerprint: the loan runs.
    function disburseLoan(bytes32 loanId, bytes32 paymentHash) external {
        Loan storage loan = _wegroIn(loanId, LoanStatus.Accepted);
        bytes32 by = _step(Roles.ACCOUNTS);
        if (paymentHash == bytes32(0)) revert ZeroValue();
        // Due already: the terms must be set again.
        if (loan.dueAt <= block.timestamp) revert InvalidTerms();
        loan.paymentHash = paymentHash;
        loan.status = LoanStatus.Active;
        emit LoanDisbursed(loanId, loan.receiptId, loan.amount, loan.rateBps, loan.dueAt, paymentHash, by);
    }

    /// @notice The lender says the loan is repaid: the receipt is For Sale again.
    function markRepaid(bytes32 loanId) external {
        Loan storage loan = _inStatus(loanId, LoanStatus.Active);
        bytes32 by = _lenderSide(loan.lenderId);
        loan.status = LoanStatus.Repaid;
        receipts.releasePledge(loan.receiptId, true);
        emit LoanRepaid(loanId, loan.receiptId, by);
    }

    /// @notice Not repaid by the due moment, the lender takes the whole receipt.
    function claimDefault(bytes32 loanId) external {
        Loan storage loan = _inStatus(loanId, LoanStatus.Active);
        bytes32 by = _lenderSide(loan.lenderId);
        if (block.timestamp < loan.dueAt) revert NotDueYet(loanId, loan.dueAt);
        loan.status = LoanStatus.Defaulted;
        receipts.seize(loan.receiptId, loan.lenderId);
        emit LoanDefaulted(loanId, loan.receiptId, loan.lenderId, by);
    }

    // --- Settlements ---

    /// @notice Output offers terms for a seller's Loan Settlement receipt, or
    /// new ones after the seller asked a higher price: the loan running here
    /// it pays (zero for one made outside the exchange), what is owed and the
    /// price per kg (both in poisha), and the terms' fingerprint.
    function offerSettlement(
        bytes32 settlementId,
        bytes32 receiptId,
        bytes32 loanId,
        uint128 owed,
        uint128 pricePerKg,
        bytes32 termsHash
    ) external {
        if (settlementId == bytes32(0) || termsHash == bytes32(0)) revert ZeroValue();
        if (owed == 0 || pricePerKg == 0) revert InvalidTerms();
        bytes32 by = _step(Roles.OUTPUT);
        Settlement storage st = _settlements[settlementId];
        if (st.status == SettlementStatus.None) {
            st.seller = _settleable(receiptId);
            st.receiptId = receiptId;
            openSettlementOf[receiptId] = settlementId;
        } else if (st.status != SettlementStatus.Countered || st.receiptId != receiptId) {
            revert WrongSettlementStatus(settlementId, st.status);
        }
        _sellersLoan(loanId, st.seller);
        st.loanId = loanId;
        st.owed = owed;
        st.pricePerKg = pricePerKg;
        st.termsHash = termsHash;
        st.status = SettlementStatus.Offered;
        emit SettlementOffered(settlementId, receiptId, st.seller, loanId, owed, pricePerKg, termsHash, by);
    }

    /// @notice The seller asks a higher price than Output offered.
    function counterSettlement(bytes32 settlementId, uint128 pricePerKg, bytes32 termsHash) external {
        Settlement storage st = _settlementIn(settlementId, SettlementStatus.Offered);
        bytes32 by = _asSeller(st);
        if (termsHash == bytes32(0)) revert ZeroValue();
        if (pricePerKg <= st.pricePerKg) revert InvalidTerms();
        st.pricePerKg = pricePerKg;
        st.termsHash = termsHash;
        st.status = SettlementStatus.Countered;
        emit SettlementCountered(settlementId, pricePerKg, termsHash, by);
    }

    /// @notice The seller accepts Output's terms, or Output the seller's price.
    function acceptSettlement(bytes32 settlementId) external {
        Settlement storage st = _settlements[settlementId];
        bytes32 by;
        if (st.status == SettlementStatus.Offered) by = _asSeller(st);
        else if (st.status == SettlementStatus.Countered) by = _step(Roles.OUTPUT);
        else revert WrongSettlementStatus(settlementId, st.status);
        st.status = SettlementStatus.Agreed;
        emit SettlementAgreed(settlementId, st.pricePerKg, by);
    }

    /// @notice The seller turns the bargaining down: the receipt is theirs to
    /// choose again, and the loan carries on.
    function rejectSettlement(bytes32 settlementId) external {
        Settlement storage st = _settlements[settlementId];
        if (st.status != SettlementStatus.Offered && st.status != SettlementStatus.Countered) {
            revert WrongSettlementStatus(settlementId, st.status);
        }
        bytes32 by = _asSeller(st);
        st.status = SettlementStatus.Returned;
        delete openSettlementOf[st.receiptId];
        receipts.returnForChoice(st.receiptId);
        emit SettlementRejected(settlementId, st.receiptId, by);
    }

    /// @notice Output confirms agreed terms: WeGro takes the whole units the
    /// amount owed and its commission need at the agreed price. A loan running
    /// here that the crop covers is closed, its pledged receipt For Sale again.
    function confirmSettlement(bytes32 settlementId) external {
        Settlement storage st = _settlementIn(settlementId, SettlementStatus.Agreed);
        bytes32 by = _step(Roles.OUTPUT);
        Loan storage loan = _sellersLoan(st.loanId, st.seller);
        uint16 bps = address(commissionRates) == address(0) ? 0 : commissionRates.commissionBps();
        (uint256 quantity, uint256 commission, uint256 net) =
            _portion(st.owed, st.pricePerKg, bps, receipts.getReceipt(st.receiptId).quantity, receipts.unitSizeOf(st.receiptId));
        st.takenReceiptId = receipts.takeForSettlement(st.receiptId, quantity, WEGRO);
        st.quantityTaken = uint64(quantity);
        st.commissionBps = bps;
        st.commission = uint128(commission);
        if (net >= st.owed) st.extra = uint128(net - st.owed);
        else st.stillOwed = uint128(st.owed - net);
        st.status = SettlementStatus.Settled;
        delete openSettlementOf[st.receiptId];
        _emitSettled(settlementId, st, by);
        emit SettlementCommission(settlementId, bps, st.commission, st.extra);
        if (st.loanId != bytes32(0) && st.stillOwed == 0) {
            loan.status = LoanStatus.Repaid;
            receipts.releasePledge(loan.receiptId, true);
            emit LoanRepaid(st.loanId, loan.receiptId, by);
        }
    }

    /// @notice Accounts paid a settlement's extra to the seller (outside the
    /// ledger), once; the amount is kept only in the payout's fingerprint.
    function recordSettlementPayout(bytes32 settlementId, bytes32 refHash, bytes32 payout) external {
        Settlement storage st = _settlementIn(settlementId, SettlementStatus.Settled);
        bytes32 by = _lenderSide(WEGRO);
        if (st.extra == 0 || st.payoutHash != bytes32(0)) revert NoPayoutDue(settlementId);
        if (refHash == bytes32(0) || payout == bytes32(0)) revert ZeroValue();
        st.payoutHash = payout;
        emit SettlementPaidOut(settlementId, payout, refHash, by);
    }

    /// @dev The whole units of `available` (`unit` kg each, never 0 for an
    /// issued receipt) that `owed` and the commission at `bps` need at
    /// `pricePerKg`, rounded up, at most all of it; the commission on them and
    /// what they are worth beyond it. Enough units before rounding are enough
    /// after: `owed` is whole poisha, so worth - exact commission >= owed means
    /// worth - commission rounded half up >= owed too.
    function _portion(uint128 owed, uint128 pricePerKg, uint16 bps, uint256 available, uint256 unit)
        private
        pure
        returns (uint256 quantity, uint256 commission, uint256 net)
    {
        uint256 unitNet = uint256(pricePerKg) * unit * (10_000 - bps);
        quantity = ((uint256(owed) * 10_000 + unitNet - 1) / unitNet) * unit;
        if (quantity > available) quantity = available;
        (commission, net) = _net(quantity, pricePerKg, bps);
    }

    /// @dev What `quantity` kg is worth at `pricePerKg`: the commission at
    /// `bps` (to the nearest poisha, half up) and what is left.
    function _net(uint256 quantity, uint128 pricePerKg, uint16 bps)
        private
        pure
        returns (uint256 commission, uint256 net)
    {
        uint256 worth = quantity * pricePerKg;
        commission = (worth * bps + 5_000) / 10_000;
        net = worth - commission;
    }

    function _emitSettled(bytes32 settlementId, Settlement storage st, bytes32 by) private {
        emit LoanSettled(
            settlementId,
            st.receiptId,
            st.seller,
            st.loanId,
            st.takenReceiptId,
            st.quantityTaken,
            st.owed,
            st.pricePerKg,
            st.stillOwed,
            st.termsHash,
            by
        );
    }

    /// @notice Output hands a Loan Settlement receipt back to a seller who
    /// owes WeGro nothing, with the reason: Not Chosen, to choose again.
    function returnSettlement(bytes32 settlementId, bytes32 receiptId, bytes32 reasonHash) external {
        if (settlementId == bytes32(0) || reasonHash == bytes32(0)) revert ZeroValue();
        if (_settlements[settlementId].status != SettlementStatus.None) revert SettlementExists(settlementId);
        bytes32 by = _step(Roles.OUTPUT);
        bytes32 seller = _settleable(receiptId);
        receipts.returnForChoice(receiptId);
        Settlement storage st = _settlements[settlementId];
        st.receiptId = receiptId;
        st.seller = seller;
        st.termsHash = reasonHash;
        st.status = SettlementStatus.Returned;
        emit SettlementReturned(settlementId, receiptId, seller, reasonHash, by);
    }

    /// @dev An issued Loan Settlement receipt held by a seller (not a lender),
    /// with nothing being bargained for it; who holds it.
    function _settleable(bytes32 receiptId) private view returns (bytes32 seller) {
        bytes32 open = openSettlementOf[receiptId];
        if (open != bytes32(0)) revert SettlementOpen(receiptId, open);
        WarehouseReceipt.Receipt memory r = receipts.getReceipt(receiptId);
        // A lender's crop is never Loan Settlement: only sellers choose it.
        if (
            r.status != WarehouseReceipt.Status.Issued
                || receipts.purposeOf(receiptId) != WarehouseReceipt.Purpose.LoanSettlement
        ) revert ReceiptNotSettleable(receiptId);
        return r.owner;
    }

    /// @dev The seller's running WeGro loan here, for `loanId`; none for zero.
    function _sellersLoan(bytes32 loanId, bytes32 seller) private view returns (Loan storage loan) {
        loan = _loans[loanId];
        if (loanId == bytes32(0)) return loan;
        _inStatus(loanId, LoanStatus.Active);
        if (loan.lenderId != WEGRO || loan.borrower != seller) revert NotSellersWeGroLoan(loanId);
    }

    function _settlementIn(bytes32 settlementId, SettlementStatus status) private view returns (Settlement storage st) {
        st = _settlements[settlementId];
        if (st.status != status) revert WrongSettlementStatus(settlementId, st.status);
    }

    /// @dev The caller is the settlement's seller; who they are.
    function _asSeller(Settlement storage st) private view returns (bytes32 me) {
        me = registry.participantOf(msg.sender);
        if (me == bytes32(0) || me != st.seller) revert NotTheSeller(msg.sender);
    }

    function getSettlement(bytes32 settlementId) external view returns (Settlement memory) {
        return _settlements[settlementId];
    }

    function getLoan(bytes32 loanId) external view returns (Loan memory) {
        return _loans[loanId];
    }

    function getLender(bytes32 lenderId) external view returns (Lender memory) {
        return _lenders[lenderId];
    }

    /// @notice Whether `id` is a lender's ledger account (WeGro or a partner bank).
    function isLender(bytes32 id) external view returns (bool) {
        return _lenders[id].addedAt != 0;
    }

    /// @notice Whether `account` acts for lender `lenderId` on the crop it
    /// holds: an admin (or the super admin, who holds every office power) for
    /// WeGro; a bank's own verified Lender staff for that bank.
    function actsFor(bytes32 lenderId, address account) external view returns (bool) {
        if (lenderId == WEGRO) {
            return registry.hasRole(Roles.ADMIN, account) || registry.hasRole(registry.DEFAULT_ADMIN_ROLE(), account);
        }
        if (_lenders[lenderId].addedAt == 0) return false;
        bytes32 by = registry.participantOf(account);
        return by != bytes32(0) && lenderOf[by] == lenderId && registry.isVerifiedAs(by, Roles.LENDER);
    }

    /// @dev A loan in `status`.
    function _inStatus(bytes32 loanId, LoanStatus status) private view returns (Loan storage loan) {
        loan = _loans[loanId];
        if (loan.status == LoanStatus.None) revert LoanNotFound(loanId);
        if (loan.status != status) revert WrongLoanStatus(loanId, loan.status);
    }

    /// @dev A WeGro loan in `status`.
    function _wegroIn(bytes32 loanId, LoanStatus status) private view returns (Loan storage loan) {
        loan = _inStatus(loanId, status);
        if (loan.lenderId != WEGRO) revert NotAWeGroLoan(loanId);
    }

    /// @dev The caller holds the step's office role (the super admin holds
    /// them all); who they are.
    function _step(bytes32 role) private view returns (bytes32) {
        if (!_hasRole(role)) revert NotYourStep(msg.sender, role);
        return _callerId();
    }

    function _checkTerms(uint128 amount, uint32 rateBps, uint64 dueAt, bytes32 termsHash) private view {
        if (amount == 0 || rateBps > 10_000 || dueAt <= block.timestamp || termsHash == bytes32(0)) {
            revert InvalidTerms();
        }
    }

    /// @dev Who decides for `lenderId`: Accounts (or the super admin, who
    /// holds every office power) for WeGro; a bank's own verified staff for it.
    function _lenderSide(bytes32 lenderId) private view returns (bytes32 by) {
        if (lenderId == WEGRO) {
            if (!_hasRole(Roles.ACCOUNTS)) revert NotLenderSide(msg.sender, lenderId);
            return _callerId();
        }
        by = registry.participantOf(msg.sender);
        if (by == bytes32(0) || lenderOf[by] != lenderId || !registry.isVerifiedAs(by, Roles.LENDER)) {
            revert NotLenderSide(msg.sender, lenderId);
        }
    }

    /// @dev A partner bank: added, and not WeGro (whose terms the ledger fixes).
    function _partnerBank(bytes32 lenderId) private view returns (Lender storage l) {
        if (lenderId == WEGRO) revert NotAPartnerBank(lenderId);
        l = _lenders[lenderId];
        if (l.addedAt == 0) revert LenderNotFound(lenderId);
    }
}
