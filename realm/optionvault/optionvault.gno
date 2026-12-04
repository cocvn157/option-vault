package optionvault

import (
	"chain"
	"chain/banker"
	"chain/runtime"
	"chain/runtime/unsafe"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nt/seqid/v0"
	"gno.land/p/nt/ufmt/v0"
)

const (
	DenomUgnot                      = "ugnot"
	PriceScale                int64 = 10000
	MinCollateralUgnot        int64 = 100000
	MinSettlementWindowBlocks int64 = 5
	MaxSettlementWindowBlocks int64 = 10000
	MaxDurationBlocks         int64 = 500000
	MaxAssetSymbolLen               = 16
	MaxInt64                  int64 = 1<<63 - 1
	genesisDigest                   = "0000000000000000000000000000000000000000000000000000000000000000"

	DefaultAdminAddr   = address("g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4")
	DefaultOracle1Addr = address("g1efy26kqvuaxmsdxr2s4wvg5zeaw89hrua5l5hv")
	DefaultOracle2Addr = address("g1njy8krlsnfv258t7k9een3c7mceuyhdpsw85za")
	DefaultOracle3Addr = address("g1gxfqsctgyhcws5kjs8y2qv8tr2ca5t9uvx6j9k")

	StatusOpen                = "OPEN"
	StatusLive                = "LIVE"
	StatusCancelled           = "CANCELLED"
	StatusSettledITM          = "SETTLED_ITM"
	StatusSettledOTM          = "SETTLED_OTM"
	StatusExpiredOracleRefund = "EXPIRED_ORACLE_REFUND"
)

// OracleReport records a single authorized oracle's settlement price quote inside the expiry window.
type OracleReport struct {
	Oracle          address
	PriceE4         int64
	SubmittedHeight int64
}

// OptionContract represents a 100%-collateralized European capped cash-settled Call or Put option.
type OptionContract struct {
	ID                     uint64
	IsCall                 bool
	AssetSymbol            string
	Writer                 address
	Buyer                  address
	StrikeE4               int64
	CapSpreadE4            int64
	NotionalUnits          int64
	MaxCollateralUgnot     int64
	PremiumUgnot           int64
	CreatedHeight          int64
	BoughtHeight           int64
	ExpiryHeight           int64
	SettlementWindowBlocks int64
	SettlementDeadline     int64
	SettledHeight          int64
	Status                 string
	TransferCount          int
	Oracles                [3]address
	OracleReports          []OracleReport
	MedianPriceE4          int64
	BuyerPayoffUgnot       int64
	WriterResidualUgnot    int64
	LatestReceiptDigest    string
}

// AuditEntry records a SHA-256 hash-chained OptionVault ledger mutation.
type AuditEntry struct {
	Seq         uint64
	Height      int64
	Action      string
	OptionID    uint64
	Actor       address
	AmountUgnot int64
	Note        string
	PrevDigest  string
	Digest      string
}

// VaultStats summarizes live vault accounting and strict 4-bucket conservation telemetry.
type VaultStats struct {
	ChainID                 string
	BlockHeight             int64
	Admin                   address
	OracleQuorum            [3]address
	OptionCount             int
	OpenOptionCount         int
	LiveOptionCount         int
	SettledITMCount         int
	SettledOTMCount         int
	CancelledCount          int
	ExpiredRefundCount      int
	AuditCount              int
	TotalDepositedUgnot     int64
	LockedCollateralUgnot   int64
	ClaimableUgnot          int64
	ClaimedUgnot            int64
	ConservationDiscrepancy int64
	LatestAuditDigest       string
}

var (
	adminAddr               address
	oracleQuorum            [3]address
	optionsByID             *avl.Tree // padUint64Key(id) -> *OptionContract
	claimableByAddr         *avl.Tree // addr.String() -> int64
	claimedByAddr           *avl.Tree // addr.String() -> int64
	auditsBySeq             *avl.Tree // padUint64Key(seq) -> *AuditEntry
	nextOptionSeq           seqid.ID
	nextAuditSeq            seqid.ID
	latestAuditDigest       string
	totalDepositedUgnot     int64
	totalLockedCollateral   int64
	totalClaimableUgnot     int64
	totalClaimedUgnot       int64
)

func init() {
	adminAddr = DefaultAdminAddr
	oracleQuorum = [3]address{DefaultOracle1Addr, DefaultOracle2Addr, DefaultOracle3Addr}
	optionsByID = avl.NewTree()
	claimableByAddr = avl.NewTree()
	claimedByAddr = avl.NewTree()
	auditsBySeq = avl.NewTree()
	latestAuditDigest = genesisDigest
}

// SetOracleQuorum updates the authorized 3-oracle quorum snapshotted onto future options.
// Existing live options keep their immutable creation-time oracle snapshot.
func SetOracleQuorum(cur realm, oracle1Str, oracle2Str, oracle3Str string) {
	require(cur.Previous().IsUserCall(), "SetOracleQuorum must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(caller == adminAddr, "only vault admin may update oracle quorum")
	require(unsafe.OriginSend().AmountOf(DenomUgnot) == 0, "SetOracleQuorum does not accept attached ugnot")

	o1 := address(strings.TrimSpace(oracle1Str))
	o2 := address(strings.TrimSpace(oracle2Str))
	o3 := address(strings.TrimSpace(oracle3Str))
	require(o1.IsValid() && o2.IsValid() && o3.IsValid(), "all three oracle addresses must be valid")
	require(o1 != o2 && o1 != o3 && o2 != o3, "oracle quorum addresses must be distinct")

	oracleQuorum = [3]address{o1, o2, o3}
	assertGlobalConservation()

	appendAudit(
		"ORACLE_QUORUM_UPDATED",
		0,
		caller,
		0,
		ufmt.Sprintf("oracles=%s,%s,%s", shortAddr(o1), shortAddr(o2), shortAddr(o3)),
	)

	chain.Emit(
		"OracleQuorumUpdated",
		"admin", caller.String(),
		"oracle1", o1.String(),
		"oracle2", o2.String(),
		"oracle3", o3.String(),
	)
}

// WriteOption mints a 100%-collateralized European capped Call or Put option funded with
// exact maxCollateralUgnot = capSpreadE4 * notionalUnits.
func WriteOption(
	cur realm,
	isCall bool,
	assetSymbol string,
	strikeE4 int64,
	capSpreadE4 int64,
	notionalUnits int64,
	premiumUgnot int64,
	expiryHeight int64,
	settlementWindowBlocks int64,
) uint64 {
	require(cur.Previous().IsUserCall(), "WriteOption must be called directly by an EOA")
	writer := cur.Previous().Address()
	require(writer.IsValid(), "invalid writer address")

	cleanSymbol := normalizeAssetSymbol(assetSymbol)
	require(strikeE4 > 0, "strikeE4 must be positive")
	require(capSpreadE4 > 0, "capSpreadE4 must be positive")
	if !isCall {
		require(capSpreadE4 <= strikeE4, "put capSpreadE4 cannot exceed strikeE4")
	}
	require(notionalUnits > 0, "notionalUnits must be positive")

	maxCollateral := safeMulInt64(capSpreadE4, notionalUnits)
	require(maxCollateral >= MinCollateralUgnot, "maxCollateralUgnot must be at least 100000 ugnot")
	require(premiumUgnot > 0 && premiumUgnot < maxCollateral, "premiumUgnot must be strictly between 0 and maxCollateralUgnot")

	curHeight := runtime.ChainHeight()
	require(expiryHeight > curHeight, "expiryHeight must be strictly greater than current block height")
	require(safeSubInt64(expiryHeight, curHeight) <= MaxDurationBlocks, "expiry duration exceeds maximum limit")
	require(
		settlementWindowBlocks >= MinSettlementWindowBlocks && settlementWindowBlocks <= MaxSettlementWindowBlocks,
		"settlementWindowBlocks must be between 5 and 10000",
	)

	attached := unsafe.OriginSend().AmountOf(DenomUgnot)
	require(attached == maxCollateral, "attached ugnot must equal exact maxCollateralUgnot (capSpreadE4 * notionalUnits)")

	id := uint64(nextOptionSeq.Next())
	deadline := safeAddInt64(expiryHeight, settlementWindowBlocks)

	opt := &OptionContract{
		ID:                     id,
		IsCall:                 isCall,
		AssetSymbol:            cleanSymbol,
		Writer:                 writer,
		Buyer:                  address(""),
		StrikeE4:               strikeE4,
		CapSpreadE4:            capSpreadE4,
		NotionalUnits:          notionalUnits,
		MaxCollateralUgnot:     maxCollateral,
		PremiumUgnot:           premiumUgnot,
		CreatedHeight:          curHeight,
		BoughtHeight:           0,
		ExpiryHeight:           expiryHeight,
		SettlementWindowBlocks: settlementWindowBlocks,
		SettlementDeadline:     deadline,
		SettledHeight:          0,
		Status:                 StatusOpen,
		TransferCount:          0,
		Oracles:                oracleQuorum,
		OracleReports:          make([]OracleReport, 0, 3),
		MedianPriceE4:          0,
		BuyerPayoffUgnot:       0,
		WriterResidualUgnot:    0,
		LatestReceiptDigest:    genesisDigest,
	}

	opt.LatestReceiptDigest = computeReceiptDigest(
		opt.LatestReceiptDigest,
		"OPTION_WRITTEN",
		id,
		curHeight,
		writer,
		maxCollateral,
		ufmt.Sprintf("%s %s strike=%d cap=%d notional=%d prem=%d exp=%d", optionTypeLabel(isCall), cleanSymbol, strikeE4, capSpreadE4, notionalUnits, premiumUgnot, expiryHeight),
	)

	optionsByID.Set(padUint64Key(id), opt)
	totalDepositedUgnot = safeAddInt64(totalDepositedUgnot, maxCollateral)
	totalLockedCollateral = safeAddInt64(totalLockedCollateral, maxCollateral)

	assertGlobalConservation()

	appendAudit(
		"OPTION_WRITTEN",
		id,
		writer,
		maxCollateral,
		ufmt.Sprintf("%s %s strike=%d cap=%d notional=%d prem=%d exp=%d", optionTypeLabel(isCall), cleanSymbol, strikeE4, capSpreadE4, notionalUnits, premiumUgnot, expiryHeight),
	)

	chain.Emit(
		"OptionWritten",
		"option_id", strconv.FormatUint(id, 10),
		"type", optionTypeLabel(isCall),
		"asset", cleanSymbol,
		"writer", writer.String(),
		"strike_e4", strconv.FormatInt(strikeE4, 10),
		"cap_spread_e4", strconv.FormatInt(capSpreadE4, 10),
		"notional_units", strconv.FormatInt(notionalUnits, 10),
		"max_collateral_ugnot", strconv.FormatInt(maxCollateral, 10),
		"premium_ugnot", strconv.FormatInt(premiumUgnot, 10),
		"expiry_height", strconv.FormatInt(expiryHeight, 10),
	)
	return id
}

// BuyOption purchases an OPEN option before expiry with exact premiumUgnot and immediately
// credits the premium to the writer's CEI pull-claim balance.
func BuyOption(cur realm, optionID uint64) {
	require(cur.Previous().IsUserCall(), "BuyOption must be called directly by an EOA")
	buyer := cur.Previous().Address()
	require(buyer.IsValid(), "invalid buyer address")

	opt := mustGetOption(optionID)
	require(opt.Status == StatusOpen, "option is not open for purchase")
	require(buyer != opt.Writer, "writer cannot buy own option")

	curHeight := runtime.ChainHeight()
	require(curHeight < opt.ExpiryHeight, "cannot purchase option at or after expiryHeight")

	attached := unsafe.OriginSend().AmountOf(DenomUgnot)
	require(attached == opt.PremiumUgnot, "attached ugnot must equal exact premiumUgnot")

	opt.Buyer = buyer
	opt.Status = StatusLive
	opt.BoughtHeight = curHeight

	totalDepositedUgnot = safeAddInt64(totalDepositedUgnot, attached)
	creditClaimable(opt.Writer, attached)

	opt.LatestReceiptDigest = computeReceiptDigest(
		opt.LatestReceiptDigest,
		"OPTION_BOUGHT",
		opt.ID,
		curHeight,
		buyer,
		attached,
		ufmt.Sprintf("premium_credited_to=%s", opt.Writer.String()),
	)

	assertGlobalConservation()

	appendAudit(
		"OPTION_BOUGHT",
		opt.ID,
		buyer,
		attached,
		ufmt.Sprintf("buyer=%s premium_credited=%s", shortAddr(buyer), shortAddr(opt.Writer)),
	)

	chain.Emit(
		"OptionBought",
		"option_id", strconv.FormatUint(opt.ID, 10),
		"buyer", buyer.String(),
		"writer", opt.Writer.String(),
		"premium_ugnot", strconv.FormatInt(attached, 10),
	)
}

// CancelUnfilled lets the writer cancel an unbought OPEN option and routes its entire locked
// collateral into the writer's CEI pull-claim balance.
func CancelUnfilled(cur realm, optionID uint64) int64 {
	require(cur.Previous().IsUserCall(), "CancelUnfilled must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(unsafe.OriginSend().AmountOf(DenomUgnot) == 0, "CancelUnfilled does not accept attached ugnot")

	opt := mustGetOption(optionID)
	require(opt.Status == StatusOpen, "only OPEN unfilled options can be cancelled")
	require(caller == opt.Writer, "only the option writer may cancel an unfilled option")

	curHeight := runtime.ChainHeight()
	refund := opt.MaxCollateralUgnot

	opt.Status = StatusCancelled
	opt.SettledHeight = curHeight
	opt.BuyerPayoffUgnot = 0
	opt.WriterResidualUgnot = refund

	totalLockedCollateral = safeSubInt64(totalLockedCollateral, refund)
	creditClaimable(opt.Writer, refund)

	opt.LatestReceiptDigest = computeReceiptDigest(
		opt.LatestReceiptDigest,
		"OPTION_CANCELLED",
		opt.ID,
		curHeight,
		caller,
		refund,
		"unfilled_collateral_returned",
	)

	assertGlobalConservation()

	appendAudit(
		"OPTION_CANCELLED",
		opt.ID,
		caller,
		refund,
		"unfilled collateral routed to writer pull-claim",
	)

	chain.Emit(
		"OptionCancelled",
		"option_id", strconv.FormatUint(opt.ID, 10),
		"writer", caller.String(),
		"refund_ugnot", strconv.FormatInt(refund, 10),
	)
	return refund
}

// TransferOption transfers a LIVE option position to a new buyer strictly before expiryHeight.
func TransferOption(cur realm, optionID uint64, newBuyerStr string) {
	require(cur.Previous().IsUserCall(), "TransferOption must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(unsafe.OriginSend().AmountOf(DenomUgnot) == 0, "TransferOption does not accept attached ugnot")

	opt := mustGetOption(optionID)
	require(opt.Status == StatusLive, "only LIVE options can be transferred")
	require(caller == opt.Buyer, "only current option buyer may transfer position")

	curHeight := runtime.ChainHeight()
	require(curHeight < opt.ExpiryHeight, "cannot transfer option at or after expiryHeight")

	newBuyer := address(strings.TrimSpace(newBuyerStr))
	require(newBuyer.IsValid(), "invalid newBuyer address")
	require(newBuyer != opt.Buyer, "newBuyer must differ from current buyer")
	require(newBuyer != opt.Writer, "cannot transfer option back to writer")

	prevBuyer := opt.Buyer
	opt.Buyer = newBuyer
	opt.TransferCount++

	opt.LatestReceiptDigest = computeReceiptDigest(
		opt.LatestReceiptDigest,
		"OPTION_TRANSFERRED",
		opt.ID,
		curHeight,
		caller,
		0,
		ufmt.Sprintf("from=%s to=%s count=%d", prevBuyer.String(), newBuyer.String(), opt.TransferCount),
	)

	assertGlobalConservation()

	appendAudit(
		"OPTION_TRANSFERRED",
		opt.ID,
		caller,
		0,
		ufmt.Sprintf("from=%s to=%s", shortAddr(prevBuyer), shortAddr(newBuyer)),
	)

	chain.Emit(
		"OptionTransferred",
		"option_id", strconv.FormatUint(opt.ID, 10),
		"from_buyer", prevBuyer.String(),
		"to_buyer", newBuyer.String(),
		"transfer_count", strconv.Itoa(opt.TransferCount),
	)
}

// SubmitOraclePrice lets an authorized snapshotted oracle submit a settlement price quote
// inside [expiryHeight, expiryHeight + settlementWindowBlocks].
func SubmitOraclePrice(cur realm, optionID uint64, priceE4 int64) int {
	require(cur.Previous().IsUserCall(), "SubmitOraclePrice must be called directly by an EOA")
	oracle := cur.Previous().Address()
	require(oracle.IsValid(), "invalid oracle address")
	require(unsafe.OriginSend().AmountOf(DenomUgnot) == 0, "SubmitOraclePrice does not accept attached ugnot")
	require(priceE4 > 0, "priceE4 must be positive")

	opt := mustGetOption(optionID)
	require(opt.Status == StatusLive, "oracle quotes are only accepted for LIVE options")

	curHeight := runtime.ChainHeight()
	require(curHeight >= opt.ExpiryHeight, "cannot submit oracle price before expiryHeight")
	require(curHeight <= opt.SettlementDeadline, "oracle settlement window has closed")

	authorized := false
	for i := 0; i < 3; i++ {
		if opt.Oracles[i] == oracle {
			authorized = true
			break
		}
	}
	require(authorized, "caller is not in this option's authorized 3-oracle quorum")

	for _, rep := range opt.OracleReports {
		require(rep.Oracle != oracle, "oracle has already submitted a quote for this option")
	}

	opt.OracleReports = append(opt.OracleReports, OracleReport{
		Oracle:          oracle,
		PriceE4:         priceE4,
		SubmittedHeight: curHeight,
	})

	count := len(opt.OracleReports)
	if count >= 2 {
		opt.MedianPriceE4 = ComputeMedianPriceE4(extractReportPrices(opt.OracleReports))
	}

	opt.LatestReceiptDigest = computeReceiptDigest(
		opt.LatestReceiptDigest,
		"ORACLE_PRICE_SUBMITTED",
		opt.ID,
		curHeight,
		oracle,
		0,
		ufmt.Sprintf("priceE4=%d reports=%d median=%d", priceE4, count, opt.MedianPriceE4),
	)

	assertGlobalConservation()

	appendAudit(
		"ORACLE_PRICE_SUBMITTED",
		opt.ID,
		oracle,
		0,
		ufmt.Sprintf("priceE4=%d reports=%d/3 median=%d", priceE4, count, opt.MedianPriceE4),
	)

	chain.Emit(
		"OraclePriceSubmitted",
		"option_id", strconv.FormatUint(opt.ID, 10),
		"oracle", oracle.String(),
		"price_e4", strconv.FormatInt(priceE4, 10),
		"report_count", strconv.Itoa(count),
		"median_price_e4", strconv.FormatInt(opt.MedianPriceE4, 10),
	)
	return count
}

// SettleOption finalizes a LIVE expired option using the deterministic 2-of-3 median oracle
// settlement price, splitting maxCollateralUgnot into buyerPayoff + writerResidual with
// exact 0 ugnot discrepancy. If fewer than 2 oracles report before SettlementDeadline,
// triggers safe EXPIRED_ORACLE_REFUND returning collateral to the writer.
func SettleOption(cur realm, optionID uint64) string {
	require(cur.Previous().IsUserCall(), "SettleOption must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(caller.IsValid(), "invalid caller address")
	require(unsafe.OriginSend().AmountOf(DenomUgnot) == 0, "SettleOption does not accept attached ugnot")

	opt := mustGetOption(optionID)
	require(opt.Status == StatusLive, "only LIVE options can be settled")

	curHeight := runtime.ChainHeight()
	require(curHeight >= opt.ExpiryHeight, "cannot settle option before expiryHeight")

	reportCount := len(opt.OracleReports)
	if reportCount >= 2 {
		medianPrice := ComputeMedianPriceE4(extractReportPrices(opt.OracleReports))
		buyerPayoff, writerResidual := ComputeOptionPayoff(
			opt.IsCall,
			opt.StrikeE4,
			opt.CapSpreadE4,
			opt.NotionalUnits,
			medianPrice,
		)
		require(
			safeAddInt64(buyerPayoff, writerResidual) == opt.MaxCollateralUgnot,
			"payoff conservation split invariant violated",
		)

		opt.MedianPriceE4 = medianPrice
		opt.BuyerPayoffUgnot = buyerPayoff
		opt.WriterResidualUgnot = writerResidual
		opt.SettledHeight = curHeight
		if buyerPayoff > 0 {
			opt.Status = StatusSettledITM
		} else {
			opt.Status = StatusSettledOTM
		}

		totalLockedCollateral = safeSubInt64(totalLockedCollateral, opt.MaxCollateralUgnot)
		if buyerPayoff > 0 {
			creditClaimable(opt.Buyer, buyerPayoff)
		}
		if writerResidual > 0 {
			creditClaimable(opt.Writer, writerResidual)
		}

		opt.LatestReceiptDigest = computeReceiptDigest(
			opt.LatestReceiptDigest,
			"OPTION_SETTLED",
			opt.ID,
			curHeight,
			caller,
			opt.MaxCollateralUgnot,
			ufmt.Sprintf("status=%s median=%d buyer=%d writer=%d", opt.Status, medianPrice, buyerPayoff, writerResidual),
		)

		assertGlobalConservation()

		appendAudit(
			"OPTION_SETTLED",
			opt.ID,
			caller,
			opt.MaxCollateralUgnot,
			ufmt.Sprintf("status=%s median=%d buyerPayoff=%d writerResidual=%d", opt.Status, medianPrice, buyerPayoff, writerResidual),
		)

		chain.Emit(
			"OptionSettled",
			"option_id", strconv.FormatUint(opt.ID, 10),
			"status", opt.Status,
			"median_price_e4", strconv.FormatInt(medianPrice, 10),
			"buyer_payoff_ugnot", strconv.FormatInt(buyerPayoff, 10),
			"writer_residual_ugnot", strconv.FormatInt(writerResidual, 10),
		)
		return opt.Status
	}

	// Fewer than 2 oracle quotes: only settleable after SettlementDeadline as safe oracle-timeout refund.
	require(curHeight > opt.SettlementDeadline, "awaiting 2-of-3 oracle quorum before settlementDeadline")

	refund := opt.MaxCollateralUgnot
	opt.MedianPriceE4 = 0
	opt.BuyerPayoffUgnot = 0
	opt.WriterResidualUgnot = refund
	opt.SettledHeight = curHeight
	opt.Status = StatusExpiredOracleRefund

	totalLockedCollateral = safeSubInt64(totalLockedCollateral, refund)
	creditClaimable(opt.Writer, refund)

	opt.LatestReceiptDigest = computeReceiptDigest(
		opt.LatestReceiptDigest,
		"OPTION_ORACLE_TIMEOUT_REFUND",
		opt.ID,
		curHeight,
		caller,
		refund,
		ufmt.Sprintf("reports=%d<2 deadline=%d", reportCount, opt.SettlementDeadline),
	)

	assertGlobalConservation()

	appendAudit(
		"OPTION_ORACLE_TIMEOUT_REFUND",
		opt.ID,
		caller,
		refund,
		ufmt.Sprintf("oracle quorum missed (%d/3); full collateral returned to writer", reportCount),
	)

	chain.Emit(
		"OptionSettled",
		"option_id", strconv.FormatUint(opt.ID, 10),
		"status", opt.Status,
		"median_price_e4", "0",
		"buyer_payoff_ugnot", "0",
		"writer_residual_ugnot", strconv.FormatInt(refund, 10),
	)
	return opt.Status
}

// Claim withdraws the caller's entire accumulated pull-claim balance (premiums, ITM payoffs,
// writer collateral residuals, cancellations, and oracle-timeout refunds) using strict CEI.
func Claim(cur realm) int64 {
	require(cur.Previous().IsUserCall(), "Claim must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(caller.IsValid(), "invalid caller address")
	require(unsafe.OriginSend().AmountOf(DenomUgnot) == 0, "Claim does not accept attached ugnot")

	amount := GetClaimable(caller.String())
	require(amount > 0, "no claimable ugnot balance")

	// Checks-Effects-Interactions: commit state updates before external banker transfer.
	claimableByAddr.Set(caller.String(), int64(0))
	totalClaimableUgnot = safeSubInt64(totalClaimableUgnot, amount)
	totalClaimedUgnot = safeAddInt64(totalClaimedUgnot, amount)

	prevClaimed := GetClaimed(caller.String())
	newClaimed := safeAddInt64(prevClaimed, amount)
	claimedByAddr.Set(caller.String(), newClaimed)

	assertGlobalConservation()

	appendAudit(
		"CLAIM_WITHDRAWN",
		0,
		caller,
		amount,
		ufmt.Sprintf("cumulative_claimed=%d", newClaimed),
	)

	realmAddr := cur.Address()
	banker_ := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	require(banker_.GetCoin(realmAddr, DenomUgnot) >= amount, "realm option vault coin deficit")
	banker_.SendCoins(realmAddr, caller, chain.NewCoins(chain.NewCoin(DenomUgnot, amount)))

	chain.Emit(
		"ClaimWithdrawn",
		"recipient", caller.String(),
		"amount_ugnot", strconv.FormatInt(amount, 10),
	)
	return amount
}

// --- Pure Deterministic Integer Math & Read-Only Queries ---

// MulDivInt64 computes floor((a * b) / denom) using exact unsigned 128-bit intermediate
// arithmetic so large int64 products never silently overflow.
func MulDivInt64(a, b, denom int64) int64 {
	require(a >= 0 && b >= 0, "MulDivInt64 requires non-negative operands")
	require(denom > 0, "MulDivInt64 requires positive denominator")
	if a == 0 || b == 0 {
		return 0
	}
	hi, lo := mul64To128(uint64(a), uint64(b))
	q := div128By64(hi, lo, uint64(denom))
	require(q <= uint64(MaxInt64), "MulDivInt64 result overflows int64")
	return int64(q)
}

// ComputeOptionPayoff returns exact (buyerPayoffUgnot, writerResidualUgnot) for a European
// capped Call or Put option such that buyerPayoffUgnot + writerResidualUgnot == capSpreadE4 * notionalUnits.
func ComputeOptionPayoff(
	isCall bool,
	strikeE4 int64,
	capSpreadE4 int64,
	notionalUnits int64,
	settlePriceE4 int64,
) (int64, int64) {
	require(strikeE4 > 0 && capSpreadE4 > 0 && notionalUnits > 0, "invalid option payoff parameters")
	require(settlePriceE4 >= 0, "settlePriceE4 must be non-negative")
	if !isCall {
		require(capSpreadE4 <= strikeE4, "put capSpreadE4 cannot exceed strikeE4")
	}

	maxCollateral := safeMulInt64(capSpreadE4, notionalUnits)
	var rawSpread int64
	if isCall {
		if settlePriceE4 > strikeE4 {
			rawSpread = safeSubInt64(settlePriceE4, strikeE4)
		}
	} else {
		if strikeE4 > settlePriceE4 {
			rawSpread = safeSubInt64(strikeE4, settlePriceE4)
		}
	}

	clampedSpread := rawSpread
	if clampedSpread > capSpreadE4 {
		clampedSpread = capSpreadE4
	}

	buyerPayoff := MulDivInt64(clampedSpread, maxCollateral, capSpreadE4)
	writerResidual := safeSubInt64(maxCollateral, buyerPayoff)
	return buyerPayoff, writerResidual
}

// ComputeMedianPriceE4 computes the exact deterministic median from 2 or 3 oracle price quotes.
// With 3 quotes, returns the middle sorted value (completely rejecting any single outlier).
// With 2 quotes, returns the overflow-safe floor midpoint.
func ComputeMedianPriceE4(prices []int64) int64 {
	n := len(prices)
	require(n == 2 || n == 3, "median requires 2 or 3 oracle price quotes")
	for i := 0; i < n; i++ {
		require(prices[i] > 0, "oracle price must be positive")
	}

	if n == 2 {
		lo, hi := prices[0], prices[1]
		if lo > hi {
			lo, hi = hi, lo
		}
		return safeAddInt64(lo, safeSubInt64(hi, lo)/2)
	}

	a, b, c := prices[0], prices[1], prices[2]
	if a > b {
		a, b = b, a
	}
	if b > c {
		b, c = c, b
	}
	if a > b {
		a, b = b, a
	}
	return b
}

// GetOracleQuorum returns the current default 3-oracle quorum addresses.
func GetOracleQuorum() [3]address {
	return oracleQuorum
}

// GetClaimable returns an address's current pull-claimable ugnot balance.
func GetClaimable(addrStr string) int64 {
	addr := address(strings.TrimSpace(addrStr))
	if !addr.IsValid() {
		return 0
	}
	val := claimableByAddr.Get(addr.String())
	amt, ok := val.(int64)
	if !ok {
		return 0
	}
	return amt
}

// GetClaimed returns an address's cumulative withdrawn ugnot balance.
func GetClaimed(addrStr string) int64 {
	addr := address(strings.TrimSpace(addrStr))
	if !addr.IsValid() {
		return 0
	}
	val := claimedByAddr.Get(addr.String())
	amt, ok := val.(int64)
	if !ok {
		return 0
	}
	return amt
}

// GetStats returns live OptionVault telemetry and 4-bucket conservation invariants.
func GetStats() VaultStats {
	openCount := 0
	liveCount := 0
	itmCount := 0
	otmCount := 0
	cancelCount := 0
	refundCount := 0

	optionsByID.Iterate("", "", func(_ string, val any) bool {
		opt := val.(*OptionContract)
		switch opt.Status {
		case StatusOpen:
			openCount++
		case StatusLive:
			liveCount++
		case StatusSettledITM:
			itmCount++
		case StatusSettledOTM:
			otmCount++
		case StatusCancelled:
			cancelCount++
		case StatusExpiredOracleRefund:
			refundCount++
		}
		return false
	})

	lhs := safeAddInt64(totalLockedCollateral, safeAddInt64(totalClaimableUgnot, totalClaimedUgnot))
	discrepancy := totalDepositedUgnot - lhs

	return VaultStats{
		ChainID:                 runtime.ChainID(),
		BlockHeight:             runtime.ChainHeight(),
		Admin:                   adminAddr,
		OracleQuorum:            oracleQuorum,
		OptionCount:             optionsByID.Size(),
		OpenOptionCount:         openCount,
		LiveOptionCount:         liveCount,
		SettledITMCount:         itmCount,
		SettledOTMCount:         otmCount,
		CancelledCount:          cancelCount,
		ExpiredRefundCount:      refundCount,
		AuditCount:              auditsBySeq.Size(),
		TotalDepositedUgnot:     totalDepositedUgnot,
		LockedCollateralUgnot:   totalLockedCollateral,
		ClaimableUgnot:          totalClaimableUgnot,
		ClaimedUgnot:            totalClaimedUgnot,
		ConservationDiscrepancy: discrepancy,
		LatestAuditDigest:       latestAuditDigest,
	}
}

// GetStatsJSON returns structured JSON telemetry for indexers and the OptionVault desk workbench.
func GetStatsJSON() string {
	s := GetStats()
	return ufmt.Sprintf(
		`{"chainId":"%s","blockHeight":%d,"admin":"%s","oracles":["%s","%s","%s"],"optionCount":%d,"openOptionCount":%d,"liveOptionCount":%d,"settledItmCount":%d,"settledOtmCount":%d,"cancelledCount":%d,"expiredRefundCount":%d,"auditCount":%d,"totalDepositedUgnot":%d,"lockedCollateralUgnot":%d,"claimableUgnot":%d,"claimedUgnot":%d,"conservationDiscrepancy":%d,"latestAuditDigest":"%s"}`,
		jsonEscape(s.ChainID),
		s.BlockHeight,
		s.Admin.String(),
		s.OracleQuorum[0].String(),
		s.OracleQuorum[1].String(),
		s.OracleQuorum[2].String(),
		s.OptionCount,
		s.OpenOptionCount,
		s.LiveOptionCount,
		s.SettledITMCount,
		s.SettledOTMCount,
		s.CancelledCount,
		s.ExpiredRefundCount,
		s.AuditCount,
		s.TotalDepositedUgnot,
		s.LockedCollateralUgnot,
		s.ClaimableUgnot,
		s.ClaimedUgnot,
		s.ConservationDiscrepancy,
		s.LatestAuditDigest,
	)
}

// GetOptionJSON returns a single option contract as structured JSON including oracle quotes and payoffs.
func GetOptionJSON(optionID uint64) string {
	opt := mustGetOption(optionID)
	var sb strings.Builder
	sb.WriteString(ufmt.Sprintf(
		`{"id":%d,"isCall":%s,"type":"%s","assetSymbol":"%s","writer":"%s","buyer":"%s","strikeE4":%d,"capSpreadE4":%d,"notionalUnits":%d,"maxCollateralUgnot":%d,"premiumUgnot":%d,"createdHeight":%d,"boughtHeight":%d,"expiryHeight":%d,"settlementWindowBlocks":%d,"settlementDeadline":%d,"settledHeight":%d,"status":"%s","transferCount":%d,"medianPriceE4":%d,"buyerPayoffUgnot":%d,"writerResidualUgnot":%d,"latestReceiptDigest":"%s","oracles":["%s","%s","%s"],"oracleReports":[`,
		opt.ID,
		strconv.FormatBool(opt.IsCall),
		optionTypeLabel(opt.IsCall),
		jsonEscape(opt.AssetSymbol),
		opt.Writer.String(),
		opt.Buyer.String(),
		opt.StrikeE4,
		opt.CapSpreadE4,
		opt.NotionalUnits,
		opt.MaxCollateralUgnot,
		opt.PremiumUgnot,
		opt.CreatedHeight,
		opt.BoughtHeight,
		opt.ExpiryHeight,
		opt.SettlementWindowBlocks,
		opt.SettlementDeadline,
		opt.SettledHeight,
		opt.Status,
		opt.TransferCount,
		opt.MedianPriceE4,
		opt.BuyerPayoffUgnot,
		opt.WriterResidualUgnot,
		opt.LatestReceiptDigest,
		opt.Oracles[0].String(),
		opt.Oracles[1].String(),
		opt.Oracles[2].String(),
	))
	for i, rep := range opt.OracleReports {
		if i > 0 {
			sb.WriteString(",")
		}
		sb.WriteString(ufmt.Sprintf(
			`{"oracle":"%s","priceE4":%d,"submittedHeight":%d}`,
			rep.Oracle.String(),
			rep.PriceE4,
			rep.SubmittedHeight,
		))
	}
	sb.WriteString("]}")
	return sb.String()
}

// --- Native Gnoweb Markdown Renderer ---

// Render serves human-auditable Gnoweb markdown pages across /, option/<id>, oracles, audit, and safety.
func Render(path string) string {
	clean := strings.Trim(strings.TrimSpace(path), "/")
	if clean == "" {
		return renderOverview()
	}
	if clean == "oracles" {
		return renderOracles()
	}
	if clean == "audit" {
		return renderAudit()
	}
	if clean == "safety" {
		return renderSafety()
	}
	if strings.HasPrefix(clean, "option/") {
		idStr := strings.TrimPrefix(clean, "option/")
		id, err := strconv.ParseUint(idStr, 10, 64)
		if err != nil || id == 0 {
			return "# OptionVault — Invalid Option ID\n\nExpected route `/option/<id>`.\n"
		}
		val := optionsByID.Get(padUint64Key(id))
		if val == nil {
			return ufmt.Sprintf("# OptionVault — Option #%d Not Found\n", id)
		}
		return renderOptionDetail(val.(*OptionContract))
	}
	return ufmt.Sprintf("# OptionVault — Unknown Route `%s`\n\nAvailable routes: `/`, `/option/<id>`, `/oracles`, `/audit`, `/safety`.\n", clean)
}

func renderOverview() string {
	s := GetStats()
	var sb strings.Builder
	sb.WriteString("# OptionVault — 100%-Collateralized European Capped Options on Gno.land\n\n")
	sb.WriteString(ufmt.Sprintf(
		"Chain: `%s` · Block: `#%d` · Conservation Discrepancy: `%d ugnot` · Audit Head: `%s`\n\n",
		s.ChainID,
		s.BlockHeight,
		s.ConservationDiscrepancy,
		shortDigest(s.LatestAuditDigest),
	))
	sb.WriteString("Navigation: [Overview](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault) | [Oracle Quorum](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault:oracles) | [Audit Ledger](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault:audit) | [Safety Invariants](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault:safety)\n\n")

	sb.WriteString("## 4-Bucket Global Conservation Ledger\n\n")
	sb.WriteString("| Bucket | Amount (ugnot) | Invariant Role |\n")
	sb.WriteString("|---|---|---|\n")
	sb.WriteString(ufmt.Sprintf("| Locked Collateral | `%d` | Active OPEN + LIVE capped option escrow |\n", s.LockedCollateralUgnot))
	sb.WriteString(ufmt.Sprintf("| Claimable (CEI) | `%d` | Accrued premiums, ITM payoffs, writer residuals & refunds |\n", s.ClaimableUgnot))
	sb.WriteString(ufmt.Sprintf("| Claimed (Withdrawn) | `%d` | Settled banker outflows via Claim() |\n", s.ClaimedUgnot))
	sb.WriteString(ufmt.Sprintf("| **Total Deposited** | **`%d`** | `Locked + Claimable + Claimed == TotalDeposited` (`Δ = %d ugnot`) |\n\n", s.TotalDepositedUgnot, s.ConservationDiscrepancy))

	sb.WriteString("## Option Series Orderbook\n\n")
	if optionsByID.Size() == 0 {
		sb.WriteString("_No option contracts written yet._\n")
		return sb.String()
	}

	sb.WriteString("| ID | Series | Status | Strike | Cap Spread | Max Collateral | Premium | Expiry | Median | Buyer Payoff | Writer Residual |\n")
	sb.WriteString("|---|---|---|---|---|---|---|---|---|---|---|\n")
	optionsByID.ReverseIterate("", "", func(_ string, val any) bool {
		opt := val.(*OptionContract)
		medianStr := "—"
		if opt.MedianPriceE4 > 0 {
			medianStr = formatPriceE4(opt.MedianPriceE4)
		}
		sb.WriteString(ufmt.Sprintf(
			"| [#%d](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault:option/%d) | `%s %s` | `%s` | `%s` | `%s` | `%d` | `%d` | `#%d` | `%s` | `%d` | `%d` |\n",
			opt.ID,
			opt.ID,
			optionTypeLabel(opt.IsCall),
			opt.AssetSymbol,
			opt.Status,
			formatPriceE4(opt.StrikeE4),
			formatPriceE4(opt.CapSpreadE4),
			opt.MaxCollateralUgnot,
			opt.PremiumUgnot,
			opt.ExpiryHeight,
			medianStr,
			opt.BuyerPayoffUgnot,
			opt.WriterResidualUgnot,
		))
		return false
	})
	return sb.String()
}

func renderOptionDetail(opt *OptionContract) string {
	var sb strings.Builder
	sb.WriteString(ufmt.Sprintf("# OptionVault — Option #%d (%s %s)\n\n", opt.ID, optionTypeLabel(opt.IsCall), opt.AssetSymbol))
	sb.WriteString("[Back to Overview](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault)\n\n")

	buyerLabel := "UNFILLED"
	if opt.Buyer.IsValid() {
		buyerLabel = opt.Buyer.String()
	}

	sb.WriteString("## Contract Specification\n\n")
	sb.WriteString("| Field | Value |\n")
	sb.WriteString("|---|---|\n")
	sb.WriteString(ufmt.Sprintf("| Status | `%s` |\n", opt.Status))
	sb.WriteString(ufmt.Sprintf("| Type & Underlying | `%s %s` (European Capped Cash-Settled) |\n", optionTypeLabel(opt.IsCall), opt.AssetSymbol))
	sb.WriteString(ufmt.Sprintf("| Writer | `%s` |\n", opt.Writer.String()))
	sb.WriteString(ufmt.Sprintf("| Buyer | `%s` (transfers: `%d`) |\n", buyerLabel, opt.TransferCount))
	sb.WriteString(ufmt.Sprintf("| Strike Price | `%s` (`%d` e4) |\n", formatPriceE4(opt.StrikeE4), opt.StrikeE4))
	sb.WriteString(ufmt.Sprintf("| Cap Spread | `%s` (`%d` e4) |\n", formatPriceE4(opt.CapSpreadE4), opt.CapSpreadE4))
	sb.WriteString(ufmt.Sprintf("| Notional Units | `%d` |\n", opt.NotionalUnits))
	sb.WriteString("| Max Collateral (100% Covered) | `" + strconv.FormatInt(opt.MaxCollateralUgnot, 10) + " ugnot` |\n")
	sb.WriteString(ufmt.Sprintf("| Premium | `%d ugnot` |\n", opt.PremiumUgnot))
	sb.WriteString(ufmt.Sprintf("| Expiry / Settlement Window | `#%d` .. `#%d` (`%d` blocks) |\n", opt.ExpiryHeight, opt.SettlementDeadline, opt.SettlementWindowBlocks))
	sb.WriteString(ufmt.Sprintf("| Median Settlement Price | `%s` (`%d` e4) |\n", formatPriceE4(opt.MedianPriceE4), opt.MedianPriceE4))
	sb.WriteString(ufmt.Sprintf("| Buyer Payoff / Writer Residual | `%d ugnot` / `%d ugnot` (`sum = %d`, `Δ = 0`) |\n", opt.BuyerPayoffUgnot, opt.WriterResidualUgnot, safeAddInt64(opt.BuyerPayoffUgnot, opt.WriterResidualUgnot)))
	sb.WriteString(ufmt.Sprintf("| Latest Receipt Digest | `%s` |\n\n", opt.LatestReceiptDigest))

	sb.WriteString("## 2-of-3 Oracle Settlement Quotes\n\n")
	if len(opt.OracleReports) == 0 {
		sb.WriteString("_No oracle quotes submitted yet._\n")
		return sb.String()
	}
	sb.WriteString("| Oracle | Price | Raw e4 | Submitted Block |\n")
	sb.WriteString("|---|---|---|---|\n")
	for _, rep := range opt.OracleReports {
		sb.WriteString(ufmt.Sprintf("| `%s` | `%s` | `%d` | `#%d` |\n", rep.Oracle.String(), formatPriceE4(rep.PriceE4), rep.PriceE4, rep.SubmittedHeight))
	}
	return sb.String()
}

func renderOracles() string {
	var sb strings.Builder
	sb.WriteString("# OptionVault — Authorized 2-of-3 Oracle Quorum\n\n")
	sb.WriteString("[Back to Overview](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault)\n\n")
	sb.WriteString(ufmt.Sprintf("Vault Admin: `%s`\n\n", adminAddr.String()))
	sb.WriteString("| Seat | Oracle Address | Role |\n")
	sb.WriteString("|---|---|---|\n")
	for i := 0; i < 3; i++ {
		sb.WriteString(ufmt.Sprintf("| Oracle %d | `%s` | Snapshotted onto newly written options; 2-of-3 median settlement |\n", i+1, oracleQuorum[i].String()))
	}
	return sb.String()
}

func renderAudit() string {
	var sb strings.Builder
	sb.WriteString("# OptionVault — SHA-256 Hash-Chained Audit Ledger\n\n")
	sb.WriteString("[Back to Overview](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault)\n\n")
	sb.WriteString(ufmt.Sprintf("Chain Head Digest: `%s` · Total Entries: `%d`\n\n", latestAuditDigest, auditsBySeq.Size()))

	if auditsBySeq.Size() == 0 {
		sb.WriteString("_No audit entries recorded yet._\n")
		return sb.String()
	}

	sb.WriteString("| Seq | Block | Action | Option | Actor | Amount | Note | Digest |\n")
	sb.WriteString("|---|---|---|---|---|---|---|---|\n")
	auditsBySeq.ReverseIterate("", "", func(_ string, val any) bool {
		e := val.(*AuditEntry)
		sb.WriteString(ufmt.Sprintf(
			"| #%d | `#%d` | `%s` | #%d | `%s` | `%d` | %s | `%s` |\n",
			e.Seq,
			e.Height,
			e.Action,
			e.OptionID,
			shortAddr(e.Actor),
			e.AmountUgnot,
			e.Note,
			shortDigest(e.Digest),
		))
		return false
	})
	return sb.String()
}

func renderSafety() string {
	var sb strings.Builder
	sb.WriteString("# OptionVault — Formal Safety & Derivatives Conservation Invariants\n\n")
	sb.WriteString("[Back to Overview](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault)\n\n")
	sb.WriteString("1. **100% Capped Payoff Collateralization**: Every Call and Put locks `maxCollateralUgnot = capSpreadE4 * notionalUnits` upfront. Liquidation cascades, margin calls, and socialized bad debt are mathematically impossible.\n")
	sb.WriteString("2. **Zero-Discrepancy Payoff Split**: Settlement guarantees `buyerPayoff + writerResidual == maxCollateralUgnot` (`0 ugnot discrepancy`) in pure `int64` arithmetic backed by overflow-safe 128-bit `MulDivInt64`.\n")
	sb.WriteString("3. **Strict 4-Bucket Global Conservation (`assertGlobalConservation`)**: Every state transition asserts `LockedCollateral + Claimable + Claimed == TotalDeposited`, cross-checked against live AVL tree sums.\n")
	sb.WriteString("4. **2-of-3 Outlier-Resistant Median Oracle + Immutable Snapshot**: Each option snapshots its 3 authorized oracles at write time so admin updates cannot alter live contracts. A single compromised oracle quote is discarded by the 3-quote median.\n")
	sb.WriteString("5. **Stale-Block Protection & Oracle Timeout Refund**: Oracle quotes are accepted strictly inside `[expiryHeight, expiryHeight + settlementWindowBlocks]`. If fewer than 2 oracles report by deadline, `SettleOption` safely triggers `EXPIRED_ORACLE_REFUND` returning collateral to the writer.\n")
	sb.WriteString("6. **Checks-Effects-Interactions Pull-Claims**: `Claim()` zeroes the caller's claimable entry and verifies global conservation strictly before `banker.SendCoins`.\n")
	return sb.String()
}

// --- Internal Accounting, Overflow-Safe 128-bit Math & Audit Helpers ---

func assertGlobalConservation() {
	var liveLocked int64
	optionsByID.Iterate("", "", func(_ string, val any) bool {
		opt := val.(*OptionContract)
		if opt.Status == StatusOpen || opt.Status == StatusLive {
			liveLocked = safeAddInt64(liveLocked, opt.MaxCollateralUgnot)
		}
		return false
	})
	require(liveLocked == totalLockedCollateral, "locked collateral AVL mismatch")

	var liveClaimable int64
	claimableByAddr.Iterate("", "", func(_ string, val any) bool {
		amt := val.(int64)
		require(amt >= 0, "negative claimable balance")
		liveClaimable = safeAddInt64(liveClaimable, amt)
		return false
	})
	require(liveClaimable == totalClaimableUgnot, "claimable AVL mismatch")

	var liveClaimed int64
	claimedByAddr.Iterate("", "", func(_ string, val any) bool {
		amt := val.(int64)
		require(amt >= 0, "negative claimed balance")
		liveClaimed = safeAddInt64(liveClaimed, amt)
		return false
	})
	require(liveClaimed == totalClaimedUgnot, "claimed AVL mismatch")

	lhs := safeAddInt64(totalLockedCollateral, safeAddInt64(totalClaimableUgnot, totalClaimedUgnot))
	require(lhs == totalDepositedUgnot, "global 4-bucket conservation violated")
}

func creditClaimable(recipient address, amount int64) {
	require(recipient.IsValid(), "invalid claimable recipient")
	require(amount > 0, "claimable credit must be positive")
	prev := GetClaimable(recipient.String())
	claimableByAddr.Set(recipient.String(), safeAddInt64(prev, amount))
	totalClaimableUgnot = safeAddInt64(totalClaimableUgnot, amount)
}

func mustGetOption(optionID uint64) *OptionContract {
	require(optionID > 0, "optionID must be positive")
	val := optionsByID.Get(padUint64Key(optionID))
	require(val != nil, "option not found")
	return val.(*OptionContract)
}

func extractReportPrices(reports []OracleReport) []int64 {
	prices := make([]int64, len(reports))
	for i, rep := range reports {
		prices[i] = rep.PriceE4
	}
	return prices
}

func appendAudit(action string, optionID uint64, actor address, amount int64, note string) {
	seq := uint64(nextAuditSeq.Next())
	curHeight := runtime.ChainHeight()
	prev := latestAuditDigest
	digest := computeAuditDigest(prev, seq, curHeight, action, optionID, actor, amount, note)
	latestAuditDigest = digest
	auditsBySeq.Set(padUint64Key(seq), &AuditEntry{
		Seq:         seq,
		Height:      curHeight,
		Action:      action,
		OptionID:    optionID,
		Actor:       actor,
		AmountUgnot: amount,
		Note:        note,
		PrevDigest:  prev,
		Digest:      digest,
	})
}

func computeAuditDigest(prev string, seq uint64, height int64, action string, optionID uint64, actor address, amount int64, note string) string {
	payload := ufmt.Sprintf("%s|%d|%d|%s|%d|%s|%d|%s", prev, seq, height, action, optionID, actor.String(), amount, note)
	sum := sha256.Sum256([]byte(payload))
	return hex.EncodeToString(sum[:])
}

func computeReceiptDigest(prev string, action string, optionID uint64, height int64, actor address, amount int64, note string) string {
	payload := ufmt.Sprintf("optionvault:receipt:v1|%s|%s|%d|%d|%s|%d|%s", prev, action, optionID, height, actor.String(), amount, note)
	sum := sha256.Sum256([]byte(payload))
	return hex.EncodeToString(sum[:])
}

func normalizeAssetSymbol(raw string) string {
	clean := strings.ToUpper(strings.TrimSpace(raw))
	require(len(clean) >= 2 && len(clean) <= MaxAssetSymbolLen, "assetSymbol must be 2..16 chars")
	for i := 0; i < len(clean); i++ {
		ch := clean[i]
		valid := (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '/' || ch == '-' || ch == '_'
		require(valid, "assetSymbol contains invalid characters")
	}
	return clean
}

func optionTypeLabel(isCall bool) string {
	if isCall {
		return "CALL"
	}
	return "PUT"
}

func formatPriceE4(priceE4 int64) string {
	if priceE4 <= 0 {
		return "$0.0000"
	}
	whole := priceE4 / PriceScale
	frac := priceE4 % PriceScale
	fracStr := strconv.FormatInt(frac, 10)
	for len(fracStr) < 4 {
		fracStr = "0" + fracStr
	}
	return "$" + strconv.FormatInt(whole, 10) + "." + fracStr
}

func shortAddr(a address) string {
	s := a.String()
	if len(s) <= 14 {
		return s
	}
	return s[:8] + "..." + s[len(s)-4:]
}

func shortDigest(d string) string {
	if len(d) <= 12 {
		return d
	}
	return d[:12]
}

func padUint64Key(id uint64) string {
	s := strconv.FormatUint(id, 10)
	if len(s) >= 20 {
		return s
	}
	return strings.Repeat("0", 20-len(s)) + s
}

func jsonEscape(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	s = strings.ReplaceAll(s, "\n", `\n`)
	s = strings.ReplaceAll(s, "\r", `\r`)
	return s
}

func safeAddInt64(a, b int64) int64 {
	if b > 0 && a > MaxInt64-b {
		panic("int64 addition overflow")
	}
	if b < 0 && a < -MaxInt64-1-b {
		panic("int64 addition underflow")
	}
	return a + b
}

func safeSubInt64(a, b int64) int64 {
	if b > 0 && a < -MaxInt64-1+b {
		panic("int64 subtraction underflow")
	}
	if b < 0 && a > MaxInt64+b {
		panic("int64 subtraction overflow")
	}
	return a - b
}

func safeMulInt64(a, b int64) int64 {
	require(a >= 0 && b >= 0, "safeMulInt64 requires non-negative operands")
	if a == 0 || b == 0 {
		return 0
	}
	if a > MaxInt64/b {
		panic("int64 multiplication overflow")
	}
	return a * b
}

func mul64To128(a, b uint64) (uint64, uint64) {
	const mask32 = (uint64(1) << 32) - 1
	aLo := a & mask32
	aHi := a >> 32
	bLo := b & mask32
	bHi := b >> 32

	p0 := aLo * bLo
	p1 := aLo * bHi
	p2 := aHi * bLo
	p3 := aHi * bHi

	mid := (p0 >> 32) + (p1 & mask32) + (p2 & mask32)
	lo := (p0 & mask32) | (mid << 32)
	hi := p3 + (p1 >> 32) + (p2 >> 32) + (mid >> 32)
	return hi, lo
}

func div128By64(hi, lo, d uint64) uint64 {
	require(d > 0, "division by zero")
	require(hi < d, "128-bit division quotient overflow")

	rem := hi
	var q uint64
	for i := 0; i < 64; i++ {
		rem = (rem << 1) | (lo >> 63)
		lo <<= 1
		q <<= 1
		if rem >= d {
			rem -= d
			q |= 1
		}
	}
	return q
}

func require(cond bool, msg string) {
	if !cond {
		panic(msg)
	}
}
