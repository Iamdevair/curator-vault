import { describe, expect, it } from 'vitest';
import { getSqrtPriceAtTick } from '../../../lib/v4Math';
import { computeSwapQuote } from '../quote';

const SQRT_AT_0 = getSqrtPriceAtTick(0);
const LIQUIDITY = 1_000_000n * 10n ** 18n;

describe('computeSwapQuote', () => {
  it('computes Exact-In zeroForOne quote with LP fee and active CuratorHook fee deducted from output', () => {
    const amountIn = 1_000n * 10n ** 18n;

    const withHook = computeSwapQuote({
      amountSpecified: amountIn,
      exactIn: true,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000, // 0.30%
      hookFeeBps: 20, // 0.20%
    });

    const withoutHook = computeSwapQuote({
      amountSpecified: amountIn,
      exactIn: true,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 0, // out of range
    });

    expect(withHook.valid).toBe(true);
    expect(withHook.amountIn).toBe(amountIn);
    expect(withHook.lpFeeAmount).toBe(3n * 10n ** 18n); // 0.30% of 1000
    expect(withHook.nextSqrtPriceX96).toBeLessThan(SQRT_AT_0);
    expect(withHook.hookFeeAmount).toBeGreaterThan(0n);
    expect(withHook.amountOut).toBeLessThan(withoutHook.amountOut);
    expect(withHook.amountOut + withHook.hookFeeAmount).toBe(withoutHook.amountOut);
    expect(withoutHook.hookFeeAmount).toBe(0n);
    expect(withHook.exceedsLiquidity).toBe(false);
  });

  it('computes Exact-In !zeroForOne (cETH -> cUSD) increasing sqrtPriceX96', () => {
    const amountIn = 500n * 10n ** 18n;
    const quote = computeSwapQuote({
      amountSpecified: amountIn,
      exactIn: true,
      zeroForOne: false,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });

    expect(quote.valid).toBe(true);
    expect(quote.nextSqrtPriceX96).toBeGreaterThan(SQRT_AT_0);
    expect(quote.lpFeeAmount).toBe((amountIn * 3000n) / 1_000_000n);
    expect(quote.hookFeeAmount).toBeGreaterThan(0n);
    expect(quote.amountOut).toBeGreaterThan(0n);
    expect(quote.amountOut).toBeLessThan(amountIn);
  });

  it('computes Exact-Out quote with LP fee gross-up and CuratorHook fee added to unspecified input', () => {
    const desiredOut = 500n * 10n ** 18n;

    const withHook = computeSwapQuote({
      amountSpecified: desiredOut,
      exactIn: false,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });

    const withoutHook = computeSwapQuote({
      amountSpecified: desiredOut,
      exactIn: false,
      zeroForOne: false,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 0,
    });

    expect(withHook.valid).toBe(true);
    expect(withHook.amountOut).toBe(desiredOut);
    expect(withHook.hookFeeAmount).toBeGreaterThan(0n);
    expect(withHook.amountIn).toBeGreaterThan(desiredOut);
    expect(withHook.nextSqrtPriceX96).toBeLessThan(SQRT_AT_0);

    expect(withoutHook.valid).toBe(true);
    expect(withoutHook.amountOut).toBe(desiredOut);
    expect(withoutHook.hookFeeAmount).toBe(0n);
    expect(withoutHook.nextSqrtPriceX96).toBeGreaterThan(SQRT_AT_0);
  });

  it('rejects zero liquidity, zero input, tiny dust output, and Exact-Out depth exhaustion', () => {
    const zeroAmt = computeSwapQuote({
      amountSpecified: 0n,
      exactIn: true,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });
    expect(zeroAmt.valid).toBe(false);

    const zeroLiq = computeSwapQuote({
      amountSpecified: 10n ** 18n,
      exactIn: true,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: 0n,
      lpFee: 3000,
      hookFeeBps: 20,
    });
    expect(zeroLiq.valid).toBe(false);
    expect(zeroLiq.exceedsLiquidity).toBe(true);

    const tinyDust = computeSwapQuote({
      amountSpecified: 1n,
      exactIn: true,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });
    expect(tinyDust.valid).toBe(false);

    const exceedExactOutZeroForOne = computeSwapQuote({
      amountSpecified: LIQUIDITY * 2n,
      exactIn: false,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });
    expect(exceedExactOutZeroForOne.valid).toBe(false);
    expect(exceedExactOutZeroForOne.exceedsLiquidity).toBe(true);

    const exceedExactOutOneForZero = computeSwapQuote({
      amountSpecified: LIQUIDITY * 2n,
      exactIn: false,
      zeroForOne: false,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });
    expect(exceedExactOutOneForZero.valid).toBe(false);
    expect(exceedExactOutOneForZero.exceedsLiquidity).toBe(true);
  });

  it('flags high price impact when trade size moves spot significantly relative to L', () => {
    const quote = computeSwapQuote({
      amountSpecified: 200_000n * 10n ** 18n,
      exactIn: true,
      zeroForOne: true,
      sqrtPriceX96: SQRT_AT_0,
      poolLiquidity: LIQUIDITY,
      lpFee: 3000,
      hookFeeBps: 20,
    });

    expect(quote.valid).toBe(true);
    expect(quote.priceImpactBps).toBeGreaterThanOrEqual(500);
    expect(quote.highPriceImpact).toBe(true);
  });
});
