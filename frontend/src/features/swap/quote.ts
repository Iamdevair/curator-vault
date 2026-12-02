import { Q96, ceilDiv, getAmount0Delta, getAmount1Delta } from '../../lib/v4Math';

const FEE_PIPS = 1_000_000n;
const BPS_DENOMINATOR = 10_000n;
const MIN_SQRT_PRICE_X96 = 4295128739n;
const MAX_SQRT_PRICE_X96 = 1461446703485210103287273052203988822378723970342n;

export interface SwapQuoteInput {
  amountSpecified: bigint;
  exactIn: boolean;
  zeroForOne: boolean;
  sqrtPriceX96: bigint;
  poolLiquidity: bigint;
  lpFee: number;
  hookFeeBps: number;
}

export interface SwapQuoteResult {
  valid: boolean;
  exactIn: boolean;
  zeroForOne: boolean;
  amountIn: bigint;
  amountOut: bigint;
  lpFeeAmount: bigint;
  hookFeeAmount: bigint;
  nextSqrtPriceX96: bigint;
  executionPrice: number;
  spotPrice: number;
  priceImpactBps: number;
  exceedsLiquidity: boolean;
  highPriceImpact: boolean;
  reason?: string;
}

function computeSpotOutputPerInput(sqrtPriceX96: bigint, zeroForOne: boolean): number {
  if (sqrtPriceX96 <= 0n) return 0;
  const sqrtRatio = Number(sqrtPriceX96) / Number(Q96);
  const price1Per0 = sqrtRatio * sqrtRatio;
  if (!Number.isFinite(price1Per0) || price1Per0 <= 0) return 0;
  return zeroForOne ? price1Per0 : 1 / price1Per0;
}

function makeInvalidQuote(
  input: SwapQuoteInput,
  spotPrice: number,
  reason: string,
  exceedsLiquidity = false,
): SwapQuoteResult {
  return {
    valid: false,
    exactIn: input.exactIn,
    zeroForOne: input.zeroForOne,
    amountIn: 0n,
    amountOut: 0n,
    lpFeeAmount: 0n,
    hookFeeAmount: 0n,
    nextSqrtPriceX96: input.sqrtPriceX96,
    executionPrice: 0,
    spotPrice,
    priceImpactBps: 0,
    exceedsLiquidity,
    highPriceImpact: false,
    reason,
  };
}

/**
 * Pure bigint constant-L single-range Uniswap v4 swap quote estimator.
 * Models pool LP fee (in pips / 1_000_000) plus CuratorHook fee (bps / 10_000)
 * applied to the unspecified currency (output for Exact-In, input for Exact-Out).
 * Single-range approximation: swaps crossing tick boundaries may differ onchain.
 */
export function computeSwapQuote(input: SwapQuoteInput): SwapQuoteResult {
  const {
    amountSpecified,
    exactIn,
    zeroForOne,
    sqrtPriceX96,
    poolLiquidity,
    lpFee,
    hookFeeBps,
  } = input;

  const spotPrice = computeSpotOutputPerInput(sqrtPriceX96, zeroForOne);

  if (amountSpecified <= 0n) {
    return makeInvalidQuote(input, spotPrice, 'Enter a positive swap amount.');
  }

  if (poolLiquidity <= 0n || sqrtPriceX96 <= 0n) {
    return makeInvalidQuote(
      input,
      spotPrice,
      'Pool has zero active liquidity at the current tick.',
      true,
    );
  }

  const safeLpFeePips = BigInt(
    Math.max(0, Math.min(999_999, Number.isFinite(lpFee) ? Math.round(lpFee) : 0)),
  );
  const safeHookBps = BigInt(
    Math.max(0, Math.min(100, Number.isFinite(hookFeeBps) ? Math.round(hookFeeBps) : 0)),
  );

  if (exactIn) {
    const amountIn = amountSpecified;
    const amountInAfterFee = (amountIn * (FEE_PIPS - safeLpFeePips)) / FEE_PIPS;
    const lpFeeAmount = amountIn - amountInAfterFee;

    if (amountInAfterFee === 0n) {
      return makeInvalidQuote(input, spotPrice, 'Input amount is too small after pool LP fee.');
    }

    let nextSqrtPriceX96: bigint;
    let poolOut: bigint;
    let exceedsLiquidity = false;

    if (zeroForOne) {
      const numerator1 = poolLiquidity << 96n;
      const denominator = numerator1 + amountInAfterFee * sqrtPriceX96;
      nextSqrtPriceX96 = ceilDiv(numerator1 * sqrtPriceX96, denominator);
      if (nextSqrtPriceX96 <= MIN_SQRT_PRICE_X96) {
        exceedsLiquidity = true;
      }
      poolOut = getAmount1Delta(nextSqrtPriceX96, sqrtPriceX96, poolLiquidity, false);
    } else {
      const deltaSqrt = (amountInAfterFee << 96n) / poolLiquidity;
      nextSqrtPriceX96 = sqrtPriceX96 + deltaSqrt;
      if (nextSqrtPriceX96 >= MAX_SQRT_PRICE_X96) {
        exceedsLiquidity = true;
      }
      poolOut = getAmount0Delta(sqrtPriceX96, nextSqrtPriceX96, poolLiquidity, false);
    }

    if (exceedsLiquidity) {
      return makeInvalidQuote(
        input,
        spotPrice,
        'Swap size exceeds single-range liquidity depth.',
        true,
      );
    }

    const hookFeeAmount = (poolOut * safeHookBps) / BPS_DENOMINATOR;
    const amountOut = poolOut - hookFeeAmount;

    if (amountOut <= 0n) {
      return makeInvalidQuote(
        input,
        spotPrice,
        'Input amount is too small to produce a non-zero output.',
      );
    }

    const executionPrice = Number(amountOut) / Number(amountIn);
    const idealOut = Number(amountInAfterFee) * spotPrice;
    const impactRatio =
      idealOut > 0 ? Math.max(0, (idealOut - Number(poolOut)) / idealOut) : 0;
    const priceImpactBps = Math.min(10_000, Math.max(0, Math.round(impactRatio * 10_000)));
    const highPriceImpact = priceImpactBps >= 500;

    return {
      valid: true,
      exactIn: true,
      zeroForOne,
      amountIn,
      amountOut,
      lpFeeAmount,
      hookFeeAmount,
      nextSqrtPriceX96,
      executionPrice: Number.isFinite(executionPrice) ? executionPrice : 0,
      spotPrice,
      priceImpactBps,
      exceedsLiquidity: false,
      highPriceImpact,
    };
  }

  // Exact Out: unspecified currency is input
  const amountOut = amountSpecified;
  let nextSqrtPriceX96: bigint;
  let netIn: bigint;

  if (zeroForOne) {
    const deltaSqrt = ceilDiv(amountOut << 96n, poolLiquidity);
    if (sqrtPriceX96 <= MIN_SQRT_PRICE_X96 || deltaSqrt >= sqrtPriceX96 - MIN_SQRT_PRICE_X96) {
      return makeInvalidQuote(
        input,
        spotPrice,
        'Desired output exceeds single-range liquidity depth.',
        true,
      );
    }
    nextSqrtPriceX96 = sqrtPriceX96 - deltaSqrt;
    netIn = getAmount0Delta(nextSqrtPriceX96, sqrtPriceX96, poolLiquidity, true);
  } else {
    const numerator1 = poolLiquidity << 96n;
    const product = amountOut * sqrtPriceX96;
    if (product >= numerator1) {
      return makeInvalidQuote(
        input,
        spotPrice,
        'Desired output exceeds single-range liquidity depth.',
        true,
      );
    }
    nextSqrtPriceX96 = ceilDiv(numerator1 * sqrtPriceX96, numerator1 - product);
    if (nextSqrtPriceX96 >= MAX_SQRT_PRICE_X96) {
      return makeInvalidQuote(
        input,
        spotPrice,
        'Desired output exceeds single-range liquidity depth.',
        true,
      );
    }
    netIn = getAmount1Delta(sqrtPriceX96, nextSqrtPriceX96, poolLiquidity, true);
  }

  const lpFeeAmount = ceilDiv(netIn * safeLpFeePips, FEE_PIPS - safeLpFeePips);
  const poolIn = netIn + lpFeeAmount;
  const hookFeeAmount = (poolIn * safeHookBps) / BPS_DENOMINATOR;
  const amountIn = poolIn + hookFeeAmount;

  const executionPrice = amountIn > 0n ? Number(amountOut) / Number(amountIn) : 0;
  const idealIn = spotPrice > 0 ? Number(amountOut) / spotPrice : 0;
  const netInNum = Number(netIn);
  const impactRatio =
    netInNum > 0 && idealIn > 0 ? Math.max(0, (netInNum - idealIn) / netInNum) : 0;
  const priceImpactBps = Math.min(10_000, Math.max(0, Math.round(impactRatio * 10_000)));
  const highPriceImpact = priceImpactBps >= 500;

  return {
    valid: true,
    exactIn: false,
    zeroForOne,
    amountIn,
    amountOut,
    lpFeeAmount,
    hookFeeAmount,
    nextSqrtPriceX96,
    executionPrice: Number.isFinite(executionPrice) ? executionPrice : 0,
    spotPrice,
    priceImpactBps,
    exceedsLiquidity: false,
    highPriceImpact,
  };
}
