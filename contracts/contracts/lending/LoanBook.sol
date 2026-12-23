// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {WarehouseReceipt} from "../warehouse/WarehouseReceipt.sol";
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
/// exchange) may choose Loan Settlement for a receipt. Accounts then settles
/// it with the crop: the amount owed and a price per kg decide how many whole
/// units of the receipt WeGro takes (rounded up); the rest stays the seller's, For
/// Sale. Crop worth less than the loan is all taken, and what is still owed
/// is recorded. A loan running here that the crop covers is closed and its
/// pledged receipt is For Sale again; one it doesn't cover keeps running,
/// its receipt still held. A seller who owes WeGro nothing gets the receipt
/// back, to choose again.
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
        Defaulted
    }

    struct Loan {
        bytes32 receiptId;
        bytes32 borrower;
        bytes32 lenderId;
        /// @notice Fingerprint of the application (amount asked, term, note).
        bytes32 detailsHash;
        /// @notice Fingerprint of the approval (its terms and payment reference).
        bytes32 termsHash;
        /// @notice Lent, in poisha; 0 until approved.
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
        Returned
    }

    struct Settlement {
        bytes32 receiptId;
        bytes32 seller;
        /// @notice The WeGro loan running here it paid towards; zero for a
        /// loan made outside the exchange (or a receipt returned).
        bytes32 loanId;
        /// @notice The receipt WeGro now holds: the same one when all was taken.
        bytes32 takenReceiptId;
        /// @notice Fingerprint of the settlement (the loan's reference among it),
        /// or of the reason a receipt was returned.
        bytes32 termsHash;
        /// @notice Owed, in poisha.
        uint128 owed;
        /// @notice The price per kg it was settled at, in poisha.
        uint128 pricePerKg;
        /// @notice Owed still after the crop taken, in poisha.
        uint128 stillOwed;
        /// @notice Kilograms taken.
        uint64 quantityTaken;
        SettlementStatus status;
    }

    /// @notice The receipt contract loans are held against.
    WarehouseReceipt public immutable receipts;
    mapping(bytes32 loanId => Loan) private _loans;
    mapping(bytes32 settlementId => Settlement) private _settlements;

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
    error InvalidTerms();
    error NotDueYet(bytes32 loanId, uint64 dueAt);
    error SettlementExists(bytes32 settlementId);
    error NotSellersWeGroLoan(bytes32 loanId);

    constructor(AccessRegistry registry_, WarehouseReceipt receipts_) AccessGuarded(registry_) {
        if (address(receipts_) == address(0)) revert ZeroValue();
        receipts = receipts_;
        _lenders[WEGRO] = Lender({detailsHash: keccak256("WeGro"), active: true, addedAt: uint64(block.timestamp)});
        emit LenderAdded(WEGRO, keccak256("WeGro"), Roles.SUPER_ADMIN_ID);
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
    function applyForLoan(bytes32 loanId, bytes32 receiptId, bytes32 lenderId, bytes32 detailsHash) external {
        if (loanId == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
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
            amount: 0,
            rateBps: 0,
            dueAt: 0,
            status: LoanStatus.Applied
        });
        emit LoanApplied(loanId, receiptId, lenderId, borrower, detailsHash);
    }

    /// @notice The seller takes back an application still waiting.
    function withdrawLoan(bytes32 loanId) external {
        Loan storage loan = _inStatus(loanId, LoanStatus.Applied);
        if (registry.participantOf(msg.sender) != loan.borrower) revert NotBorrower(msg.sender);
        loan.status = LoanStatus.Withdrawn;
        receipts.releasePledge(loan.receiptId, false);
        emit LoanWithdrawn(loanId, loan.receiptId);
    }

    /// @notice The lender turns an application down, with a reason.
    function declineLoan(bytes32 loanId, bytes32 reasonHash) external {
        if (reasonHash == bytes32(0)) revert ZeroValue();
        Loan storage loan = _inStatus(loanId, LoanStatus.Applied);
        bytes32 by = _lenderSide(loan.lenderId);
        loan.status = LoanStatus.Declined;
        receipts.releasePledge(loan.receiptId, false);
        emit LoanDeclined(loanId, loan.receiptId, reasonHash, by);
    }

    /// @notice The lender approves: the amount lent (poisha), the yearly rate
    /// (basis points), when it falls due, and the approval's fingerprint.
    function approveLoan(bytes32 loanId, uint128 amount, uint32 rateBps, uint64 dueAt, bytes32 termsHash)
        external
    {
        Loan storage loan = _inStatus(loanId, LoanStatus.Applied);
        bytes32 by = _lenderSide(loan.lenderId);
        if (amount == 0 || rateBps > 10_000 || dueAt <= block.timestamp || termsHash == bytes32(0)) {
            revert InvalidTerms();
        }
        loan.amount = amount;
        loan.rateBps = rateBps;
        loan.dueAt = dueAt;
        loan.termsHash = termsHash;
        loan.status = LoanStatus.Active;
        emit LoanApproved(loanId, loan.receiptId, amount, rateBps, dueAt, termsHash, by);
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

    /// @notice Accounts settles a seller's WeGro loan with the crop of their
    /// Loan Settlement receipt: the loan running here it pays (zero for one
    /// made outside the exchange), what is owed and the price per kg (both in
    /// poisha), and the settlement's fingerprint. A loan running here that the
    /// crop covers is closed, its pledged receipt For Sale again.
    function settleWithCrop(
        bytes32 settlementId,
        bytes32 receiptId,
        bytes32 loanId,
        uint128 owed,
        uint128 pricePerKg,
        bytes32 termsHash
    ) external {
        if (settlementId == bytes32(0) || termsHash == bytes32(0)) revert ZeroValue();
        if (_settlements[settlementId].status != SettlementStatus.None) revert SettlementExists(settlementId);
        if (owed == 0 || pricePerKg == 0) revert InvalidTerms();
        bytes32 by = _lenderSide(WEGRO);
        WarehouseReceipt.Receipt memory r = receipts.getReceipt(receiptId);
        Loan storage loan = _loans[loanId];
        if (loanId != bytes32(0)) {
            _inStatus(loanId, LoanStatus.Active);
            if (loan.lenderId != WEGRO || loan.borrower != r.owner) revert NotSellersWeGroLoan(loanId);
        }
        (uint256 quantity, uint128 stillOwed) = _portion(owed, pricePerKg, r.quantity, receipts.unitSizeOf(receiptId));
        Settlement storage st = _settlements[settlementId];
        st.receiptId = receiptId;
        st.seller = r.owner;
        st.loanId = loanId;
        st.takenReceiptId = receipts.takeForSettlement(receiptId, quantity, WEGRO);
        st.termsHash = termsHash;
        st.owed = owed;
        st.pricePerKg = pricePerKg;
        st.stillOwed = stillOwed;
        st.quantityTaken = uint64(quantity);
        st.status = SettlementStatus.Settled;
        _emitSettled(settlementId, st, by);
        if (loanId != bytes32(0) && stillOwed == 0) {
            loan.status = LoanStatus.Repaid;
            receipts.releasePledge(loan.receiptId, true);
            emit LoanRepaid(loanId, loan.receiptId, by);
        }
    }

    /// @dev The whole units `owed` needs at `pricePerKg` (rounded up), at most
    /// all `available`; and what the crop leaves owed.
    function _portion(uint128 owed, uint128 pricePerKg, uint256 available, uint256 unit)
        private
        pure
        returns (uint256 quantity, uint128 stillOwed)
    {
        // No such receipt: nothing to take; the receipt book refuses it.
        if (unit == 0) return (0, owed);
        uint256 unitValue = uint256(pricePerKg) * unit;
        quantity = ((uint256(owed) + unitValue - 1) / unitValue) * unit;
        if (quantity >= available) {
            quantity = available;
            uint256 worth = available * pricePerKg;
            if (worth < owed) stillOwed = uint128(owed - worth);
        }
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

    /// @notice Accounts hands a Loan Settlement receipt back to a seller who
    /// owes WeGro nothing, with the reason: Not Chosen, to choose again.
    function returnSettlement(bytes32 settlementId, bytes32 receiptId, bytes32 reasonHash) external {
        if (settlementId == bytes32(0) || reasonHash == bytes32(0)) revert ZeroValue();
        if (_settlements[settlementId].status != SettlementStatus.None) revert SettlementExists(settlementId);
        bytes32 by = _lenderSide(WEGRO);
        receipts.returnForChoice(receiptId);
        bytes32 seller = receipts.getReceipt(receiptId).owner;
        _settlements[settlementId] = Settlement({
            receiptId: receiptId,
            seller: seller,
            loanId: bytes32(0),
            takenReceiptId: bytes32(0),
            termsHash: reasonHash,
            owed: 0,
            pricePerKg: 0,
            stillOwed: 0,
            quantityTaken: 0,
            status: SettlementStatus.Returned
        });
        emit SettlementReturned(settlementId, receiptId, seller, reasonHash, by);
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
