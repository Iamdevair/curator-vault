import { describe, expect, it } from 'vitest';
import { MAX_TICK, MIN_TICK, ZERO_ADDRESS } from '../../contracts';
import { createInitialProtocolState } from '../../hooks/useProtocolState';
import {
  applySlippageMax,
  applySlippageMin,
  computeSharePrice,
  computeVaultDepositPreview,
  computeVaultWithdrawPreview,
  getAmount0Delta,
  getAmount1Delta,
  getAmountsForLiquidity,
  getLiquidityForAmounts,
  getSqrtPriceAtTick,
  priceToTick,
  snapTickToSpacing,
  tickToPrice,
  validateTickRange,
} from '../v4Math';

describe('v4Math', () => {
  describe('getSqrtPriceAtTick', () => {
    it('matches exact Solidity TickMath constants at tick 0, -600, 600, and bounds', () => {
      expect(getSqrtPriceAtTick(0)).toBe(79228162514264337593543950336n);
      expect(getSqrtPriceAtTick(-600)).toBe(76886731765546235930195592750n);
      expect(getSqrtPriceAtTick(600)).toBe(81640896826356156310682304526n);
      expect(getSqrtPriceAtTick(-887272)).toBe(4295128739n);
      expect(getSqrtPriceAtTick(887272)).toBe(1461446703485210103287273052203988822378723970342n);
    });

    it('throws for non-integer or out-of-range ticks', () => {
      expect(() => getSqrtPriceAtTick(-887273)).toThrow();
      expect(() => getSqrtPriceAtTick(887273)).toThrow();
      expect(() => getSqrtPriceAtTick(1.5)).toThrow();
    });
  });

  describe('tickToPrice / priceToTick / snapTickToSpacing / validateTickRange', () => {
    it('converts ticks to prices and back consistently with optional inversion', () => {
      expect(tickToPrice(0)).toBeCloseTo(1, 12);
      expect(tickToPrice(600)).toBeCloseTo(Math.pow(1.0001, 600), 10);
      expect(tickToPrice(600, true)).toBeCloseTo(Math.pow(1.0001, -600), 10);

      expect(priceToTick(tickToPrice(600))).toBe(600);
      expect(priceToTick(tickToPrice(600, true), true)).toBe(600);
      expect(priceToTick(-5)).toBe(0);
      expect(priceToTick(Number.NaN)).toBe(0);
    });

    it('snaps ticks to spacing 60 and clamps to usable bounds', () => {
      expect(snapTickToSpacing(31)).toBe(60);
      expect(snapTickToSpacing(29)).toBe(0);
      expect(snapTickToSpacing(-29)).toBe(0);
      expect(snapTickToSpacing(-61)).toBe(-60);
      expect(snapTickToSpacing(-999999)).toBe(MIN_TICK);
      expect(snapTickToSpacing(999999)).toBe(MAX_TICK);
    });

    it('validates tick range strings accurately', () => {
      expect(validateTickRange('-600', '600')).toEqual({
        valid: true,
        tickLower: -600,
        tickUpper: 600,
      });
      expect(validateTickRange('-601', '600').valid).toBe(false);
      expect(validateTickRange('600', '600').valid).toBe(false);
      expect(validateTickRange('660', '600').valid).toBe(false);
      expect(validateTickRange('', '600').valid).toBe(false);
      expect(validateTickRange('12.5', '600').valid).toBe(false);
      expect(validateTickRange(String(MIN_TICK - 60), '600').valid).toBe(false);
      expect(validateTickRange('-600', String(MAX_TICK + 60)).valid).toBe(false);
    });
  });

  describe('SqrtPriceMath and LiquidityAmounts helpers', () => {
    it('computes consistent deltas and liquidity round-trips', () => {
      const sqrtLower = getSqrtPriceAtTick(-600);
      const sqrtCurrent = getSqrtPriceAtTick(0);
      const sqrtUpper = getSqrtPriceAtTick(600);
      const amount0 = 10n * 10n ** 18n;
      const amount1 = 10n * 10n ** 18n;

      const liq = getLiquidityForAmounts(sqrtCurrent, sqrtLower, sqrtUpper, amount0, amount1);
      expect(liq).toBeGreaterThan(0n);

      const used = getAmountsForLiquidity(sqrtCurrent, sqrtLower, sqrtUpper, liq, true);
      expect(used.amount0).toBeLessThanOrEqual(amount0 + 2n);
      expect(used.amount1).toBeLessThanOrEqual(amount1 + 2n);

      expect(getAmount0Delta(sqrtCurrent, sqrtUpper, liq, true)).toBeGreaterThanOrEqual(
        getAmount0Delta(sqrtCurrent, sqrtUpper, liq, false),
      );
      expect(getAmount1Delta(sqrtLower, sqrtCurrent, liq, true)).toBeGreaterThanOrEqual(
        getAmount1Delta(sqrtLower, sqrtCurrent, liq, false),
      );
    });
  });

  describe('computeVaultDepositPreview', () => {
    it('handles Branch 1 (empty vault): deducts MINIMUM_LIQUIDITY and rejects tiny initial liquidity', () => {
      const state = createInitialProtocolState();
      state.vault.totalSupply = 0n;

      const tiny = computeVaultDepositPreview(500n, 500n, state);
      expect(tiny.expectedShares).toBe(0n);

      const oneSided = computeVaultDepositPreview(10n ** 18n, 0n, state);
      expect(oneSided.expectedShares).toBe(0n);

      const valid = computeVaultDepositPreview(10n * 10n ** 18n, 10n * 10n ** 18n, state);
      expect(valid.expectedShares).toBe(10n * 10n ** 18n - 1000n);
      expect(valid.amount0Used).toBe(10n * 10n ** 18n);
      expect(valid.amount1Used).toBe(10n * 10n ** 18n);
      expect(valid.requiredRatio).toBeNull();
    });

    it('handles Branch 2 (idle only, activeLiquidity === 0): uses limiting ratio and includes claimable vault fees', () => {
      const state = createInitialProtocolState();
      state.vault.totalSupply = 100n * 10n ** 18n;
      state.vault.activeLiquidity = 0n;
      state.vault.idle0 = 99n * 10n ** 18n;
      state.vault.idle1 = 198n * 10n ** 18n;
      state.hook.claimableVaultFees0 = 1n * 10n ** 18n; // effective idle0 = 100
      state.hook.claimableVaultFees1 = 2n * 10n ** 18n; // effective idle1 = 200

      // Supply 100 shares, idle0=100, idle1=200 -> 1:2 ratio
      // User desires 10 token0 and 30 token1 -> limited by token0 (10 shares)
      const preview = computeVaultDepositPreview(10n * 10n ** 18n, 30n * 10n ** 18n, state);
      expect(preview.expectedShares).toBe(10n * 10n ** 18n);
      expect(preview.amount0Used).toBe(10n * 10n ** 18n);
      expect(preview.amount1Used).toBe(20n * 10n ** 18n);
      expect(preview.requiredRatio).toBeCloseTo(2, 6);
    });

    it('handles Branch 3 (active liquidity > 0): matches live Sepolia pool math', () => {
      const state = createInitialProtocolState();
      state.pool.tick = -3;
      state.pool.sqrtPriceX96 = 79216492201273018531761729979n;
      state.vault.tickLower = -600;
      state.vault.tickUpper = 600;
      state.vault.activeLiquidity = 33837669309661010536613n;
      state.vault.totalSupply = 1000n * 10n ** 18n;
      state.vault.idle0 = 1n * 10n ** 18n;
      state.vault.idle1 = 1n * 10n ** 18n;

      const preview = computeVaultDepositPreview(50n * 10n ** 18n, 50n * 10n ** 18n, state);
      expect(preview.expectedShares).toBeGreaterThan(0n);
      expect(preview.amount0Used).toBeGreaterThan(0n);
      expect(preview.amount1Used).toBeGreaterThan(0n);
      expect(preview.amount0Used).toBeLessThanOrEqual(50n * 10n ** 18n);
      expect(preview.amount1Used).toBeLessThanOrEqual(50n * 10n ** 18n);
      expect(preview.requiredRatio).not.toBeNull();
    });
  });

  describe('computeVaultWithdrawPreview', () => {
    it('computes pro-rata outputs for both idle-only and active liquidity states', () => {
      const state = createInitialProtocolState();
      expect(computeVaultWithdrawPreview(0n, state)).toEqual({ expected0: 0n, expected1: 0n });

      // Idle-only withdrawal
      state.vault.totalSupply = 100n * 10n ** 18n;
      state.vault.idle0 = 50n * 10n ** 18n;
      state.vault.idle1 = 80n * 10n ** 18n;
      state.vault.activeLiquidity = 0n;
      const idleOut = computeVaultWithdrawPreview(25n * 10n ** 18n, state);
      expect(idleOut.expected0).toBe(12_500_000_000_000_000_000n);
      expect(idleOut.expected1).toBe(20n * 10n ** 18n);

      // Active liquidity withdrawal
      state.pool.tick = 0;
      state.pool.sqrtPriceX96 = getSqrtPriceAtTick(0);
      state.vault.tickLower = -600;
      state.vault.tickUpper = 600;
      state.vault.activeLiquidity = 10_000n * 10n ** 18n;
      state.vault.curator = ZERO_ADDRESS;
      const activeOut = computeVaultWithdrawPreview(50n * 10n ** 18n, state);
      expect(activeOut.expected0).toBeGreaterThan(25n * 10n ** 18n);
      expect(activeOut.expected1).toBeGreaterThan(40n * 10n ** 18n);
    });
  });

  describe('slippage and share price helpers', () => {
    it('computes slippage bounds and share price accurately', () => {
      expect(applySlippageMin(10_000n, 50)).toBe(9_950n);
      expect(applySlippageMax(10_000n, 50)).toBe(10_050n);
      expect(applySlippageMax(1n, 50)).toBe(2n); // rounds up
      expect(applySlippageMin(10_000n, 10_000)).toBe(0n);

      expect(computeSharePrice(0n, 0n, 0n, 0)).toEqual({
        pps0: 0,
        pps1: 0,
        ppsInToken0: 0,
      });

      const sp = computeSharePrice(200n * 10n ** 18n, 100n * 10n ** 18n, 100n * 10n ** 18n, 0);
      expect(sp.pps0).toBeCloseTo(2, 8);
      expect(sp.pps1).toBeCloseTo(1, 8);
      expect(sp.ppsInToken0).toBeCloseTo(3, 8);
    });

    it('guards non-finite and out-of-bounds slippageBps without throwing RangeError', () => {
      expect(applySlippageMin(10_000n, Number.NaN)).toBe(10_000n);
      expect(applySlippageMax(10_000n, Number.NaN)).toBe(10_000n);
      expect(applySlippageMin(10_000n, Number.POSITIVE_INFINITY)).toBe(10_000n);
      expect(applySlippageMax(10_000n, Number.POSITIVE_INFINITY)).toBe(10_000n);
      expect(applySlippageMin(10_000n, Number.NEGATIVE_INFINITY)).toBe(10_000n);
      expect(applySlippageMax(10_000n, Number.NEGATIVE_INFINITY)).toBe(10_000n);
      expect(applySlippageMin(10_000n, -50)).toBe(10_000n);
      expect(applySlippageMax(10_000n, -50)).toBe(10_000n);
      expect(applySlippageMin(10_000n, 15_000)).toBe(0n);
      expect(applySlippageMax(10_000n, 15_000)).toBe(20_000n);
    });
  });
});
