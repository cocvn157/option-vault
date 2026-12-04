package optionvault

import (
	"chain"
	"chain/banker"
	"chain/runtime"
	"strings"
	"testing"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nt/seqid/v0"
)

const (
	writerAddr    = address("g1mkthqavfqeq47aj0u2xprh6qd5d889fwx2gtra")
	buyer1Addr    = address("g19usmxt8xfa0ajxfcswuxtsw468vpg46p3qxrru")
	buyer2Addr    = address("g14645zns72yy37kw6d2877v9xqjjlmhyvqzqsxs")
	outsiderAddr  = address("g1d3jn86gj2s986wsam9jn4u8wkz5me0szu67cjm")
	altOracle1    = address("g1l7u2z5syptpv6gstdj4mruk9taagglv9wuxln9")
	altOracle2    = address("g17xsd8eacjvlty75sdzrs6ssnt2eqe2c685udtf")
	altOracle3    = address("g1fgerynt6ztxzmmqg4eta0fky34kn0n84u6hpmx")
)

func realmAddr() address {
	return chain.PackageAddress("gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/optionvault")
}

func resetForTest() {
	adminAddr = DefaultAdminAddr
	oracleQuorum = [3]address{DefaultOracle1Addr, DefaultOracle2Addr, DefaultOracle3Addr}
	optionsByID = avl.NewTree()
	claimableByAddr = avl.NewTree()
	claimedByAddr = avl.NewTree()
	auditsBySeq = avl.NewTree()
	nextOptionSeq = seqid.ID(0)
	nextAuditSeq = seqid.ID(0)
	latestAuditDigest = genesisDigest
	totalDepositedUgnot = 0
	totalLockedCollateral = 0
	totalClaimableUgnot = 0
	totalClaimedUgnot = 0
}

func assertPanics(t *testing.T, label string, fn func()) {
	t.Helper()
	if rec := revive(fn); rec == nil {
		t.Fatalf("expected panic for %s, but succeeded", label)
	}
}

func assertPurePanics(t *testing.T, label string, fn func()) {
	t.Helper()
	panicked := false
	func() {
		defer func() {
			if recover() != nil {
				panicked = true
			}
		}()
		fn()
	}()
	if !panicked {
		t.Fatalf("expected pure panic for %s, but succeeded", label)
	}
}

func fundSend(addr address, ugnot int64) {
	testing.SetOriginCaller(addr)
	if ugnot > 0 {
		coins := chain.NewCoins(chain.NewCoin("ugnot", ugnot))
		testing.SetOriginSend(coins)
		testing.IssueCoins(realmAddr(), coins)
	} else {
		testing.SetOriginSend(chain.Coins{})
	}
}

func TestCallITMCappedOTMAndMedianOutlierRejection(cur realm, t *testing.T) {
	resetForTest()

	curHeight := runtime.ChainHeight()
	expiry := curHeight + 20

	// Wrong collateral amount must panic (expected 5000 * 200 = 1,000,000 ugnot)
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 999999)
	assertPanics(t, "wrong write collateral", func() {
		WriteOption(cross(cur), true, "GNOT/USD", 25000, 5000, 200, 180000, expiry, 15)
	})

	// Write Call #1: strike $2.50, capSpread $0.50, notional 200 -> maxCollateral 1,000,000 ugnot
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	id1 := WriteOption(cross(cur), true, "GNOT/USD", 25000, 5000, 200, 180000, expiry, 15)
	if id1 != 1 {
		t.Fatalf("expected option id 1, got %d", id1)
	}

	// Self-buy by writer must panic
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 180000)
	assertPanics(t, "writer self-buy", func() {
		BuyOption(cross(cur), id1)
	})

	// Wrong premium must panic
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 179999)
	assertPanics(t, "wrong premium", func() {
		BuyOption(cross(cur), id1)
	})

	// Buyer1 purchases Call #1 with exact 180,000 ugnot -> credited immediately to writer pull-claim
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 180000)
	BuyOption(cross(cur), id1)

	if GetClaimable(writerAddr.String()) != 180000 {
		t.Fatalf("expected writer claimable 180000, got %d", GetClaimable(writerAddr.String()))
	}

	// Advance to expiry
	testing.SkipHeights(20)

	// Submit 3 oracle quotes: 27500, 999999 (manipulated outlier!), 27700 -> median must be 27700
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	if n := SubmitOraclePrice(cross(cur), id1, 27500); n != 1 {
		t.Fatalf("expected report count 1, got %d", n)
	}

	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	if n := SubmitOraclePrice(cross(cur), id1, 999999); n != 2 {
		t.Fatalf("expected report count 2, got %d", n)
	}

	testing.SetRealm(testing.NewUserRealm(DefaultOracle3Addr))
	fundSend(DefaultOracle3Addr, 0)
	if n := SubmitOraclePrice(cross(cur), id1, 27700); n != 3 {
		t.Fatalf("expected report count 3, got %d", n)
	}

	// Settle Call #1: spread = 27700 - 25000 = 2700 -> buyerPayoff = 540,000, writerResidual = 460,000
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	status := SettleOption(cross(cur), id1)
	if status != StatusSettledITM {
		t.Fatalf("expected SETTLED_ITM, got %s", status)
	}

	opt1 := mustGetOption(id1)
	if opt1.MedianPriceE4 != 27700 {
		t.Fatalf("expected median 27700 rejecting 999999 outlier, got %d", opt1.MedianPriceE4)
	}
	if opt1.BuyerPayoffUgnot != 540000 || opt1.WriterResidualUgnot != 460000 {
		t.Fatalf("unexpected payoff split: buyer=%d writer=%d", opt1.BuyerPayoffUgnot, opt1.WriterResidualUgnot)
	}
	if opt1.BuyerPayoffUgnot+opt1.WriterResidualUgnot != opt1.MaxCollateralUgnot {
		t.Fatalf("payoff split conservation mismatch")
	}

	// Double settle must panic
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	assertPanics(t, "double settle", func() {
		SettleOption(cross(cur), id1)
	})

	// CEI Claim for buyer1 (540,000) and writer (180,000 premium + 460,000 residual = 640,000)
	buyerBefore := banker.NewReadonlyBanker().GetCoin(buyer1Addr, "ugnot")
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	if got := Claim(cross(cur)); got != 540000 {
		t.Fatalf("expected buyer1 claim 540000, got %d", got)
	}
	buyerAfter := banker.NewReadonlyBanker().GetCoin(buyer1Addr, "ugnot")
	if buyerAfter-buyerBefore != 540000 {
		t.Fatalf("expected buyer1 banker delta 540000, got %d", buyerAfter-buyerBefore)
	}

	// Double claim must panic
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	assertPanics(t, "double claim", func() {
		Claim(cross(cur))
	})

	writerBefore := banker.NewReadonlyBanker().GetCoin(writerAddr, "ugnot")
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 0)
	if got := Claim(cross(cur)); got != 640000 {
		t.Fatalf("expected writer claim 640000, got %d", got)
	}
	writerAfter := banker.NewReadonlyBanker().GetCoin(writerAddr, "ugnot")
	if writerAfter-writerBefore != 640000 {
		t.Fatalf("expected writer banker delta 640000, got %d", writerAfter-writerBefore)
	}

	// Write Call #2 (Capped-Max) and Call #3 (OTM)
	nextExpiry := runtime.ChainHeight() + 10
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	id2 := WriteOption(cross(cur), true, "GNOT/USD", 25000, 5000, 200, 150000, nextExpiry, 10)

	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	id3 := WriteOption(cross(cur), true, "GNOT/USD", 25000, 5000, 200, 150000, nextExpiry, 10)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 150000)
	BuyOption(cross(cur), id2)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 150000)
	BuyOption(cross(cur), id3)

	testing.SkipHeights(10)

	// Call #2 settles far above cap ($4.20 >= $3.00 cap) -> buyer receives 100% maxCollateral, writer 0
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), id2, 42000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	SubmitOraclePrice(cross(cur), id2, 42200)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	if st := SettleOption(cross(cur), id2); st != StatusSettledITM {
		t.Fatalf("expected SETTLED_ITM for capped Call #2, got %s", st)
	}
	opt2 := mustGetOption(id2)
	if opt2.BuyerPayoffUgnot != 1000000 || opt2.WriterResidualUgnot != 0 {
		t.Fatalf("expected full capped payoff 1000000/0, got %d/%d", opt2.BuyerPayoffUgnot, opt2.WriterResidualUgnot)
	}

	// Call #3 settles OTM ($2.40 < $2.50 strike) -> buyer 0, writer 100% collateral
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), id3, 24000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	SubmitOraclePrice(cross(cur), id3, 24200)

	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 0)
	if st := SettleOption(cross(cur), id3); st != StatusSettledOTM {
		t.Fatalf("expected SETTLED_OTM for Call #3, got %s", st)
	}
	opt3 := mustGetOption(id3)
	if opt3.BuyerPayoffUgnot != 0 || opt3.WriterResidualUgnot != 1000000 {
		t.Fatalf("expected OTM split 0/1000000, got %d/%d", opt3.BuyerPayoffUgnot, opt3.WriterResidualUgnot)
	}

	stats := GetStats()
	if stats.ConservationDiscrepancy != 0 {
		t.Fatalf("expected 0 ugnot discrepancy, got %d", stats.ConservationDiscrepancy)
	}
}

func TestPutITMCappedAndOTMPayoffs(cur realm, t *testing.T) {
	resetForTest()
	expiry := runtime.ChainHeight() + 15

	// Put capSpreadE4 > strikeE4 must panic
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	assertPanics(t, "put capSpread > strike", func() {
		WriteOption(cross(cur), false, "ATOM/USD", 50000, 60000, 10, 100000, expiry, 10)
	})

	// Put #1 ITM: strike $8.00 (80000), capSpread $2.00 (20000), notional 50 -> maxCollateral 1,000,000
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	p1 := WriteOption(cross(cur), false, "ATOM/USD", 80000, 20000, 50, 140000, expiry, 10)

	// Put #2 Capped-Max
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	p2 := WriteOption(cross(cur), false, "ATOM/USD", 80000, 20000, 50, 140000, expiry, 10)

	// Put #3 OTM
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 1000000)
	p3 := WriteOption(cross(cur), false, "ATOM/USD", 80000, 20000, 50, 140000, expiry, 10)

	for _, id := range []uint64{p1, p2, p3} {
		testing.SetRealm(testing.NewUserRealm(buyer1Addr))
		fundSend(buyer1Addr, 140000)
		BuyOption(cross(cur), id)
	}

	testing.SkipHeights(15)

	// Put #1: 2-of-3 quotes 68000 & 68400 -> median 68200 -> spread 11800 -> buyer 590,000, writer 410,000
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), p1, 68000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle3Addr))
	fundSend(DefaultOracle3Addr, 0)
	SubmitOraclePrice(cross(cur), p1, 68400)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	if st := SettleOption(cross(cur), p1); st != StatusSettledITM {
		t.Fatalf("expected SETTLED_ITM for Put #1, got %s", st)
	}
	optP1 := mustGetOption(p1)
	if optP1.MedianPriceE4 != 68200 || optP1.BuyerPayoffUgnot != 590000 || optP1.WriterResidualUgnot != 410000 {
		t.Fatalf("unexpected Put #1 settlement: median=%d buyer=%d writer=%d", optP1.MedianPriceE4, optP1.BuyerPayoffUgnot, optP1.WriterResidualUgnot)
	}

	// Put #2: settle at $4.50 (below floor $6.00) -> clamped at capSpread 20000 -> buyer 1,000,000, writer 0
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), p2, 45000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	SubmitOraclePrice(cross(cur), p2, 46000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle3Addr))
	fundSend(DefaultOracle3Addr, 0)
	SubmitOraclePrice(cross(cur), p2, 95000) // outlier ignored -> median 46000

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	SettleOption(cross(cur), p2)
	optP2 := mustGetOption(p2)
	if optP2.BuyerPayoffUgnot != 1000000 || optP2.WriterResidualUgnot != 0 {
		t.Fatalf("expected capped Put #2 1000000/0, got %d/%d", optP2.BuyerPayoffUgnot, optP2.WriterResidualUgnot)
	}

	// Put #3: settle OTM at $8.50 -> buyer 0, writer 1,000,000
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), p3, 85000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	SubmitOraclePrice(cross(cur), p3, 86000)

	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 0)
	if st := SettleOption(cross(cur), p3); st != StatusSettledOTM {
		t.Fatalf("expected SETTLED_OTM for Put #3, got %s", st)
	}
	optP3 := mustGetOption(p3)
	if optP3.BuyerPayoffUgnot != 0 || optP3.WriterResidualUgnot != 1000000 {
		t.Fatalf("expected OTM Put #3 0/1000000, got %d/%d", optP3.BuyerPayoffUgnot, optP3.WriterResidualUgnot)
	}

	if GetStats().ConservationDiscrepancy != 0 {
		t.Fatalf("conservation mismatch after put tests")
	}
}

func TestCancelUnfilledAndSecondaryTransfer(cur realm, t *testing.T) {
	resetForTest()
	expiry := runtime.ChainHeight() + 20

	// Write Option #1 and cancel unfilled
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 500000)
	id1 := WriteOption(cross(cur), true, "GNOT/USD", 20000, 5000, 100, 75000, expiry, 10)

	// Outsider cannot cancel
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	assertPanics(t, "outsider cancel", func() {
		CancelUnfilled(cross(cur), id1)
	})

	// Writer cancels unfilled -> full 500,000 to claimable
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 0)
	if ref := CancelUnfilled(cross(cur), id1); ref != 500000 {
		t.Fatalf("expected 500000 refund, got %d", ref)
	}
	if GetClaimable(writerAddr.String()) != 500000 {
		t.Fatalf("expected claimable 500000, got %d", GetClaimable(writerAddr.String()))
	}

	// Buying a cancelled option must panic
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 75000)
	assertPanics(t, "buy cancelled option", func() {
		BuyOption(cross(cur), id1)
	})

	// Write Option #2, buy by buyer1, transfer to buyer2 before expiry
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 500000)
	id2 := WriteOption(cross(cur), true, "GNOT/USD", 20000, 5000, 100, 75000, expiry, 10)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 75000)
	BuyOption(cross(cur), id2)

	// Writer cannot cancel a LIVE option
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 0)
	assertPanics(t, "cancel live option", func() {
		CancelUnfilled(cross(cur), id2)
	})

	// Outsider cannot transfer
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	assertPanics(t, "outsider transfer", func() {
		TransferOption(cross(cur), id2, buyer2Addr.String())
	})

	// Cannot transfer back to writer or to self
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	assertPanics(t, "transfer to writer", func() {
		TransferOption(cross(cur), id2, writerAddr.String())
	})
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	assertPanics(t, "transfer to self", func() {
		TransferOption(cross(cur), id2, buyer1Addr.String())
	})

	// Legitimate transfer buyer1 -> buyer2
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	TransferOption(cross(cur), id2, buyer2Addr.String())

	opt2 := mustGetOption(id2)
	if opt2.Buyer != buyer2Addr || opt2.TransferCount != 1 {
		t.Fatalf("expected buyer2 with transferCount=1, got %s count=%d", opt2.Buyer.String(), opt2.TransferCount)
	}

	// Advance to expiry: transfer at/after expiry must panic
	testing.SkipHeights(20)
	testing.SetRealm(testing.NewUserRealm(buyer2Addr))
	fundSend(buyer2Addr, 0)
	assertPanics(t, "transfer at expiry", func() {
		TransferOption(cross(cur), id2, buyer1Addr.String())
	})

	// Settle ITM at $2.30 (spread 3000 * 100 = 300,000) -> buyer2 (NOT buyer1!) receives payoff
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), id2, 23000)
	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	SubmitOraclePrice(cross(cur), id2, 23000)

	testing.SetRealm(testing.NewUserRealm(buyer2Addr))
	fundSend(buyer2Addr, 0)
	SettleOption(cross(cur), id2)

	if GetClaimable(buyer1Addr.String()) != 0 {
		t.Fatalf("previous buyer1 must have 0 claimable after transfer, got %d", GetClaimable(buyer1Addr.String()))
	}
	if GetClaimable(buyer2Addr.String()) != 300000 {
		t.Fatalf("new buyer2 must have 300000 claimable, got %d", GetClaimable(buyer2Addr.String()))
	}
	if GetStats().ConservationDiscrepancy != 0 {
		t.Fatalf("conservation mismatch after transfer settlement")
	}
}

func TestOracleGuardsStaleBlockProtectionAndTimeoutRefund(cur realm, t *testing.T) {
	resetForTest()
	expiry := runtime.ChainHeight() + 10

	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 600000)
	id := WriteOption(cross(cur), true, "ETH/USD", 30000000, 600000, 1, 90000, expiry, 8)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 90000)
	BuyOption(cross(cur), id)

	// Premature oracle submission before expiry must panic
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	assertPanics(t, "early oracle quote", func() {
		SubmitOraclePrice(cross(cur), id, 31000000)
	})

	// Premature settle before expiry must panic
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	assertPanics(t, "early settle", func() {
		SettleOption(cross(cur), id)
	})

	// Advance to expiry
	testing.SkipHeights(10)

	// Unauthorized oracle must panic
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	assertPanics(t, "unauthorized oracle", func() {
		SubmitOraclePrice(cross(cur), id, 31000000)
	})

	// Only 1 authorized oracle reports
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	SubmitOraclePrice(cross(cur), id, 31000000)

	// Duplicate submission from same oracle must panic
	testing.SetRealm(testing.NewUserRealm(DefaultOracle1Addr))
	fundSend(DefaultOracle1Addr, 0)
	assertPanics(t, "duplicate oracle submission", func() {
		SubmitOraclePrice(cross(cur), id, 31050000)
	})

	// Settle with only 1 quote while window is open must panic
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 0)
	assertPanics(t, "settle without 2-of-3 quorum before deadline", func() {
		SettleOption(cross(cur), id)
	})

	// Advance strictly past SettlementDeadline (window=8 -> skip 9)
	testing.SkipHeights(9)

	// Stale oracle quote after SettlementDeadline must panic
	testing.SetRealm(testing.NewUserRealm(DefaultOracle2Addr))
	fundSend(DefaultOracle2Addr, 0)
	assertPanics(t, "stale oracle quote after deadline", func() {
		SubmitOraclePrice(cross(cur), id, 31000000)
	})

	// Settle triggers safe EXPIRED_ORACLE_REFUND returning 600,000 collateral to writer
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	st := SettleOption(cross(cur), id)
	if st != StatusExpiredOracleRefund {
		t.Fatalf("expected EXPIRED_ORACLE_REFUND, got %s", st)
	}
	// Writer has 90,000 premium + 600,000 refunded collateral = 690,000 claimable
	if GetClaimable(writerAddr.String()) != 690000 {
		t.Fatalf("expected writer claimable 690000, got %d", GetClaimable(writerAddr.String()))
	}
	if GetStats().ExpiredRefundCount != 1 || GetStats().ConservationDiscrepancy != 0 {
		t.Fatalf("unexpected stats after oracle timeout refund")
	}
}

func TestOracleQuorumSnapshotImmutabilityAndAdminGuard(cur realm, t *testing.T) {
	resetForTest()
	expiry := runtime.ChainHeight() + 10

	// Non-admin cannot rotate oracle quorum
	testing.SetRealm(testing.NewUserRealm(outsiderAddr))
	fundSend(outsiderAddr, 0)
	assertPanics(t, "non-admin set oracle quorum", func() {
		SetOracleQuorum(cross(cur), altOracle1.String(), altOracle2.String(), altOracle3.String())
	})

	// Duplicate oracles rejected
	testing.SetRealm(testing.NewUserRealm(DefaultAdminAddr))
	fundSend(DefaultAdminAddr, 0)
	assertPanics(t, "duplicate oracle addresses", func() {
		SetOracleQuorum(cross(cur), altOracle1.String(), altOracle1.String(), altOracle3.String())
	})

	// Write & buy Option #1 under default quorum
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 500000)
	id1 := WriteOption(cross(cur), true, "GNOT/USD", 20000, 5000, 100, 50000, expiry, 10)
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 50000)
	BuyOption(cross(cur), id1)

	// Admin rotates default quorum for future options
	testing.SetRealm(testing.NewUserRealm(DefaultAdminAddr))
	fundSend(DefaultAdminAddr, 0)
	SetOracleQuorum(cross(cur), altOracle1.String(), altOracle2.String(), altOracle3.String())

	// Write & buy Option #2 under new quorum
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 500000)
	id2 := WriteOption(cross(cur), true, "GNOT/USD", 20000, 5000, 100, 50000, expiry, 10)
	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 50000)
	BuyOption(cross(cur), id2)

	testing.SkipHeights(10)

	// Option #1 rejects altOracle1 (keeps its immutable creation-time snapshot!)
	testing.SetRealm(testing.NewUserRealm(altOracle1))
	fundSend(altOracle1, 0)
	assertPanics(t, "rotated oracle on pre-existing option", func() {
		SubmitOraclePrice(cross(cur), id1, 22000)
	})

	// Option #2 accepts altOracle1 & altOracle2
	testing.SetRealm(testing.NewUserRealm(altOracle1))
	fundSend(altOracle1, 0)
	SubmitOraclePrice(cross(cur), id2, 22000)
	testing.SetRealm(testing.NewUserRealm(altOracle2))
	fundSend(altOracle2, 0)
	SubmitOraclePrice(cross(cur), id2, 22000)

	testing.SetRealm(testing.NewUserRealm(buyer1Addr))
	fundSend(buyer1Addr, 0)
	if st := SettleOption(cross(cur), id2); st != StatusSettledITM {
		t.Fatalf("expected SETTLED_ITM for id2 under rotated quorum, got %s", st)
	}
}

func TestMulDiv128BitOverflowSafetyAndRenderRoutes(cur realm, t *testing.T) {
	resetForTest()

	// 10^12 * 10^12 = 10^24 overflows int64 (~9.22*10^18), must succeed cleanly via 128-bit MulDivInt64!
	const trillion int64 = 1000000000000
	if got := MulDivInt64(trillion, trillion, trillion); got != trillion {
		t.Fatalf("expected 128-bit MulDivInt64 = %d, got %d", trillion, got)
	}
	if got := MulDivInt64(5000000000000, 3000000000000, 1500000000000); got != 10000000000000 {
		t.Fatalf("unexpected large MulDivInt64 result: %d", got)
	}
	assertPurePanics(t, "MulDiv zero denom", func() {
		MulDivInt64(10, 10, 0)
	})
	assertPurePanics(t, "MulDiv negative input", func() {
		MulDivInt64(-1, 10, 2)
	})
	assertPurePanics(t, "MulDiv int64 result overflow", func() {
		MulDivInt64(MaxInt64, 2, 1)
	})

	// Write one option so Render routes display live contract & audit tables
	expiry := runtime.ChainHeight() + 15
	testing.SetRealm(testing.NewUserRealm(writerAddr))
	fundSend(writerAddr, 500000)
	id := WriteOption(cross(cur), true, "GNOT/USD", 25000, 5000, 100, 80000, expiry, 10)

	overview := Render("")
	if !strings.Contains(overview, "OptionVault") || !strings.Contains(overview, "GNOT/USD") || !strings.Contains(overview, "Δ = 0 ugnot") {
		t.Fatalf("unexpected overview render output: %s", overview)
	}
	detail := Render("option/1")
	if !strings.Contains(detail, "Option #1") || !strings.Contains(detail, "$2.5000") {
		t.Fatalf("unexpected option detail render output: %s", detail)
	}
	oracles := Render("oracles")
	if !strings.Contains(oracles, DefaultOracle1Addr.String()) {
		t.Fatalf("expected DefaultOracle1Addr in oracles render")
	}
	audit := Render("audit")
	if !strings.Contains(audit, "OPTION_WRITTEN") {
		t.Fatalf("expected OPTION_WRITTEN in audit render")
	}
	safety := Render("safety")
	if !strings.Contains(safety, "100% Capped Payoff Collateralization") {
		t.Fatalf("expected safety invariants in safety render")
	}
	unknown := Render("does-not-exist")
	if !strings.Contains(unknown, "Unknown Route") {
		t.Fatalf("expected Unknown Route message")
	}

	statsJSON := GetStatsJSON()
	if !strings.Contains(statsJSON, `"conservationDiscrepancy":0`) || !strings.Contains(statsJSON, `"optionCount":1`) {
		t.Fatalf("unexpected GetStatsJSON: %s", statsJSON)
	}
	optJSON := GetOptionJSON(id)
	if !strings.Contains(optJSON, `"assetSymbol":"GNOT/USD"`) || !strings.Contains(optJSON, `"maxCollateralUgnot":500000`) {
		t.Fatalf("unexpected GetOptionJSON: %s", optJSON)
	}
}
