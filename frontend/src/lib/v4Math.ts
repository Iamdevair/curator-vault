import { MAX_TICK, MINIMUM_LIQUIDITY, MIN_TICK, TICK_SPACING } from '../contracts';
import type { ProtocolState } from '../types';

export const Q96 = 1n << 96n;
export const MAX_UINT256 = (1n << 256n) - 1n;
const CORE_MIN_TICK = -887272;
const CORE_MAX_TICK = 887272;

export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new Error('Division by zero');
  if (a === 0n) return 0n;
  return (a + b - 1n) / b;
}

export function floorSqrt(x: bigint): bigint {
  if (x < 0n) throw new Error('Square root of negative number');
  if (x < 2n) return x;
  let z = x;
  let y = (x + 1n) >> 1n;
  while (y < z) {
    z = y;
    y = (x / y + y) >> 1n;
  }
  return z;
}

export function getSqrtPriceAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < CORE_MIN_TICK || tick > CORE_MAX_TICK) {
    throw new Error(`Invalid tick: ${tick}`);
  }
  const absTick = tick < 0 ? -tick : tick;

  let price =
    (absTick & 0x1) !== 0
      ? 0xfffcb933bd6fad37aa2d162d1a594001n
      : 0x100000000000000000000000000000000n;

  if ((absTick & 0x2) !== 0) price = (price * 0xfff97272373d413259a46990580e213an) >> 128n;
  if ((absTick & 0x4) !== 0) price = (price * 0xfff2e50f5f656932ef12357cf3c7fdccn) >> 128n;
  if ((absTick & 0x8) !== 0) price = (price * 0xffe5caca7e10e4e61c3624eaa0941cd0n) >> 128n;
  if ((absTick & 0x10) !== 0) price = (price * 0xffcb9843d60f6159c9db58835c926644n) >> 128n;
  if ((absTick & 0x20) !== 0) price = (price * 0xff973b41fa98c081472e6896dfb254c0n) >> 128n;
  if ((absTick & 0x40) !== 0) price = (price * 0xff2ea16466c96a3843ec78b326b52861n) >> 128n;
  if ((absTick & 0x80) !== 0) price = (price * 0xfe5dee046a99a2a811c461f1969c3053n) >> 128n;
  if ((absTick & 0x100) !== 0) price = (price * 0xfcbe86c7900a88aedcffc83b479aa3a4n) >> 128n;
  if ((absTick & 0x200) !== 0) price = (price * 0xf987a7253ac413176f2b074cf7815e54n) >> 128n;
  if ((absTick & 0x400) !== 0) price = (price * 0xf3392b0822b70005940c7a398e4b70f3n) >> 128n;
  if ((absTick & 0x800) !== 0) price = (price * 0xe7159475a2c29b7443b29c7fa6e889d9n) >> 128n;
  if ((absTick & 0x1000) !== 0) price = (price * 0xd097f3bdfd2022b8845ad8f792aa5825n) >> 128n;
  if ((absTick & 0x2000) !== 0) price = (price * 0xa9f746462d870fdf8a65dc1f90e061e5n) >> 128n;
  if ((absTick & 0x4000) !== 0) price = (price * 0x70d869a156d2a1b890bb3df62baf32f7n) >> 128n;
  if ((absTick & 0x8000) !== 0) price = (price * 0x31be135f97d08fd981231505542fcfa6n) >> 128n;
  if ((absTick & 0x10000) !== 0) price = (price * 0x9aa508b5b7a84e1c677de54f3e99bc9n) >> 128n;
  if ((absTick & 0x20000) !== 0) price = (price * 0x5d6af8dedb81196699c329225ee604n) >> 128n;
  if ((absTick & 0x40000) !== 0) price = (price * 0x2216e584f5fa1ea926041bedfe98n) >> 128n;
  if ((absTick & 0x80000) !== 0) price = (price * 0x48a170391f7dc42444e8fa2n) >> 128n;

  if (tick > 0) {
    price = MAX_UINT256 / price;
  }

  return (price + 0xffffffffn) >> 32n;
}

export function getAmount0Delta(
  sqrtPriceAX96: bigint,
  sqrtPriceBX96: bigint,
  liquidity: bigint,
  roundUp: boolean,
): bigint {
  const [sqrtA, sqrtB] =
    sqrtPriceAX96 <= sqrtPriceBX96
      ? [sqrtPriceAX96, sqrtPriceBX96]
      : [sqrtPriceBX96, sqrtPriceAX96];
  if (sqrtA === 0n || sqrtA === sqrtB || liquidity === 0n) return 0n;

  const numerator1 = liquidity << 96n;
  const numerator2 = sqrtB - sqrtA;

  if (roundUp) {
    return ceilDiv(ceilDiv(numerator1 * numerator2, sqrtB), sqrtA);
  }
  return (numerator1 * numerator2) / sqrtB / sqrtA;
}

export function getAmount1Delta(
  sqrtPriceAX96: bigint,
  sqrtPriceBX96: bigint,
  liquidity: bigint,
  roundUp: boolean,
): bigint {
  const diff =
    sqrtPriceBX96 >= sqrtPriceAX96
      ? sqrtPriceBX96 - sqrtPriceAX96
      : sqrtPriceAX96 - sqrtPriceBX96;
  if (diff === 0n || liquidity === 0n) return 0n;

  if (roundUp) {
    return ceilDiv(liquidity * diff, Q96);
  }
  return (liquidity * diff) / Q96;
}

export function getAmountsForLiquidity(
  sqrtPriceX96: bigint,
  sqrtPriceAX96: bigint,
  sqrtPriceBX96: bigint,
  liquidity: bigint,
  roundUp = false,
): { amount0: bigint; amount1: bigint } {
  const [sqrtLower, sqrtUpper] =
    sqrtPriceAX96 <= sqrtPriceBX96
      ? [sqrtPriceAX96, sqrtPriceBX96]
      : [sqrtPriceBX96, sqrtPriceAX96];

  if (liquidity === 0n || sqrtLower === 0n) {
    return { amount0: 0n, amount1: 0n };
  }

  if (sqrtPriceX96 <= sqrtLower) {
    return {
      amount0: getAmount0Delta(sqrtLower, sqrtUpper, liquidity, roundUp),
      amount1: 0n,
    };
  }
  if (sqrtPriceX96 < sqrtUpper) {
    return {
      amount0: getAmount0Delta(sqrtPriceX96, sqrtUpper, liquidity, roundUp),
      amount1: getAmount1Delta(sqrtLower, sqrtPriceX96, liquidity, roundUp),
    };
  }
  return {
    amount0: 0n,
    amount1: getAmount1Delta(sqrtLower, sqrtUpper, liquidity, roundUp),
  };
}

function getAmountsForPoolModify(
  tick: number,
  sqrtPriceX96: bigint,
  tickLower: number,
  tickUpper: number,
  liquidity: bigint,
  roundUp: boolean,
): { amount0: bigint; amount1: bigint } {
  if (liquidity === 0n || sqrtPriceX96 === 0n) {
    return { amount0: 0n, amount1: 0n };
  }
  const sqrtLower = getSqrtPriceAtTick(tickLower);
  const sqrtUpper = getSqrtPriceAtTick(tickUpper);

  if (tick < tickLower) {
    return {
      amount0: getAmount0Delta(sqrtLower, sqrtUpper, liquidity, roundUp),
      amount1: 0n,
    };
  }
  if (tick < tickUpper) {
    return {
      amount0: getAmount0Delta(sqrtPriceX96, sqrtUpper, liquidity, roundUp),
      amount1: getAmount1Delta(sqrtLower, sqrtPriceX96, liquidity, roundUp),
    };
  }
  return {
    amount0: 0n,
    amount1: getAmount1Delta(sqrtLower, sqrtUpper, liquidity, roundUp),
  };
}

export function getLiquidityForAmount0(
  sqrtPriceAX96: bigint,
  sqrtPriceBX96: bigint,
  amount0: bigint,
): bigint {
  const [sqrtA, sqrtB] =
    sqrtPriceAX96 <= sqrtPriceBX96
      ? [sqrtPriceAX96, sqrtPriceBX96]
      : [sqrtPriceBX96, sqrtPriceAX96];
  if (sqrtA === 0n || sqrtA === sqrtB || amount0 === 0n) return 0n;
  const intermediate = (sqrtA * sqrtB) / Q96;
  return (amount0 * intermediate) / (sqrtB - sqrtA);
}

export function getLiquidityForAmount1(
  sqrtPriceAX96: bigint,
  sqrtPriceBX96: bigint,
  amount1: bigint,
): bigint {
  const [sqrtA, sqrtB] =
    sqrtPriceAX96 <= sqrtPriceBX96
      ? [sqrtPriceAX96, sqrtPriceBX96]
      : [sqrtPriceBX96, sqrtPriceAX96];
  if (sqrtA === sqrtB || amount1 === 0n) return 0n;
  return (amount1 * Q96) / (sqrtB - sqrtA);
}

export function getLiquidityForAmounts(
  sqrtPriceX96: bigint,
  sqrtPriceAX96: bigint,
  sqrtPriceBX96: bigint,
  amount0: bigint,
  amount1: bigint,
): bigint {
  const [sqrtA, sqrtB] =
    sqrtPriceAX96 <= sqrtPriceBX96
      ? [sqrtPriceAX96, sqrtPriceBX96]
      : [sqrtPriceBX96, sqrtPriceAX96];
  if (sqrtA === 0n || sqrtA === sqrtB) return 0n;

  if (sqrtPriceX96 <= sqrtA) {
    return getLiquidityForAmount0(sqrtA, sqrtB, amount0);
  }
  if (sqrtPriceX96 < sqrtB) {
    const liq0 = getLiquidityForAmount0(sqrtPriceX96, sqrtB, amount0);
    const liq1 = getLiquidityForAmount1(sqrtA, sqrtPriceX96, amount1);
    return liq0 < liq1 ? liq0 : liq1;
  }
  return getLiquidityForAmount1(sqrtA, sqrtB, amount1);
}

export function tickToPrice(tick: number, invert = false): number {
  const exponent = invert ? -tick : tick;
  return Math.pow(1.0001, exponent);
}

export function priceToTick(price: number, invert = false): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const adjusted = invert ? 1 / price : price;
  const raw = Math.round(Math.log(adjusted) / Math.log(1.0001));
  return Math.max(MIN_TICK, Math.min(MAX_TICK, raw));
}

export function snapTickToSpacing(tick: number, spacing = TICK_SPACING): number {
  if (!Number.isFinite(tick) || spacing <= 0) return 0;
  const snapped = Math.round(tick / spacing) * spacing;
  const normalized = snapped === 0 ? 0 : snapped;
  return Math.max(MIN_TICK, Math.min(MAX_TICK, normalized));
}

export function validateTickRange(
  tickLowerStr: string,
  tickUpperStr: string,
): { valid: boolean; tickLower?: number; tickUpper?: number; error?: string } {
  const lowerTrim = tickLowerStr.trim();
  const upperTrim = tickUpperStr.trim();

  if (!/^-?\d+$/.test(lowerTrim) || !/^-?\d+$/.test(upperTrim)) {
    return { valid: false, error: 'Ticks must be whole integers.' };
  }

  const tickLower = Number(lowerTrim);
  const tickUpper = Number(upperTrim);

  if (!Number.isSafeInteger(tickLower) || !Number.isSafeInteger(tickUpper)) {
    return { valid: false, error: 'Tick value is out of safe integer range.' };
  }
  if (tickLower < MIN_TICK || tickUpper > MAX_TICK) {
    return {
      valid: false,
      error: `Ticks must stay within [${MIN_TICK}, ${MAX_TICK}].`,
    };
  }
  if (tickLower >= tickUpper) {
    return { valid: false, error: 'Lower tick must be strictly less than upper tick.' };
  }
  if (tickLower % TICK_SPACING !== 0 || tickUpper % TICK_SPACING !== 0) {
    return {
      valid: false,
      error: `Ticks must be multiples of tick spacing (${TICK_SPACING}).`,
    };
  }

  return { valid: true, tickLower, tickUpper };
}

function computeProportionalShares(
  amount0Desired: bigint,
  amount1Desired: bigint,
  total0: bigint,
  total1: bigint,
  supply: bigint,
): bigint {
  if (total0 > 0n && total1 > 0n) {
    const s0 = (amount0Desired * supply) / total0;
    const s1 = (amount1Desired * supply) / total1;
    return s0 < s1 ? s0 : s1;
  }
  if (total0 > 0n) {
    return (amount0Desired * supply) / total0;
  }
  if (total1 > 0n) {
    return (amount1Desired * supply) / total1;
  }
  return 0n;
}

function computeRatioNumber(amount0: bigint, amount1: bigint): number | null {
  if (amount0 <= 0n || amount1 <= 0n) return null;
  const scaled = (amount1 * 1_000_000_000n) / amount0;
  const ratio = Number(scaled) / 1e9;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

export interface VaultDepositPreview {
  expectedShares: bigint;
  amount0Used: bigint;
  amount1Used: bigint;
  requiredRatio: number | null;
}

export function computeVaultDepositPreview(
  amount0Desired: bigint,
  amount1Desired: bigint,
  state: ProtocolState,
): VaultDepositPreview {
  const { totalSupply, idle0, idle1, tickLower, tickUpper, activeLiquidity } = state.vault;
  const { sqrtPriceX96, tick } = state.pool;
  const effIdle0 = idle0 + state.hook.claimableVaultFees0;
  const effIdle1 = idle1 + state.hook.claimableVaultFees1;

  // Branch 1: First deposit into empty vault
  if (totalSupply === 0n) {
    if (amount0Desired === 0n || amount1Desired === 0n) {
      return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio: null };
    }
    const rawShares = floorSqrt(amount0Desired * amount1Desired);
    if (rawShares <= MINIMUM_LIQUIDITY) {
      return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio: null };
    }
    return {
      expectedShares: rawShares - MINIMUM_LIQUIDITY,
      amount0Used: amount0Desired,
      amount1Used: amount1Desired,
      requiredRatio: null,
    };
  }

  // Branch 2: Supply > 0, no active Uniswap position (idle only)
  if (activeLiquidity === 0n) {
    const requiredRatio = computeRatioNumber(effIdle0, effIdle1);
    if ((amount0Desired === 0n && amount1Desired === 0n) || (effIdle0 === 0n && effIdle1 === 0n)) {
      return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio };
    }
    const shares = computeProportionalShares(
      amount0Desired,
      amount1Desired,
      effIdle0,
      effIdle1,
      totalSupply,
    );
    if (shares === 0n) {
      return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio };
    }
    const amount0Used = ceilDiv(shares * effIdle0, totalSupply);
    const amount1Used = ceilDiv(shares * effIdle1, totalSupply);
    return { expectedShares: shares, amount0Used, amount1Used, requiredRatio };
  }

  // Branch 3: Active concentrated liquidity position deployed
  if (sqrtPriceX96 === 0n) {
    return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio: null };
  }

  const sqrtLower = getSqrtPriceAtTick(tickLower);
  const sqrtUpper = getSqrtPriceAtTick(tickUpper);
  const posUp = getAmountsForLiquidity(sqrtPriceX96, sqrtLower, sqrtUpper, activeLiquidity, true);
  const tot0 = posUp.amount0 + effIdle0;
  const tot1 = posUp.amount1 + effIdle1;
  const requiredRatio = computeRatioNumber(tot0, tot1);

  if ((amount0Desired === 0n && amount1Desired === 0n) || (tot0 === 0n && tot1 === 0n)) {
    return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio };
  }

  const rawShares = computeProportionalShares(
    amount0Desired,
    amount1Desired,
    tot0,
    tot1,
    totalSupply,
  );
  const liquidityDelta = (rawShares * activeLiquidity) / totalSupply;
  if (liquidityDelta === 0n) {
    return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio };
  }

  const expectedShares = (liquidityDelta * totalSupply) / activeLiquidity;
  if (expectedShares === 0n) {
    return { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio };
  }

  const idleNeeded0 = ceilDiv(effIdle0 * liquidityDelta, activeLiquidity);
  const idleNeeded1 = ceilDiv(effIdle1 * liquidityDelta, activeLiquidity);
  const addAmounts = getAmountsForPoolModify(
    tick,
    sqrtPriceX96,
    tickLower,
    tickUpper,
    liquidityDelta,
    true,
  );

  return {
    expectedShares,
    amount0Used: addAmounts.amount0 + idleNeeded0,
    amount1Used: addAmounts.amount1 + idleNeeded1,
    requiredRatio,
  };
}

export interface VaultWithdrawPreview {
  expected0: bigint;
  expected1: bigint;
}

export function computeVaultWithdrawPreview(
  shares: bigint,
  state: ProtocolState,
): VaultWithdrawPreview {
  const { totalSupply, idle0, idle1, tickLower, tickUpper, activeLiquidity } = state.vault;
  const { sqrtPriceX96, tick } = state.pool;

  if (shares <= 0n || totalSupply <= 0n) {
    return { expected0: 0n, expected1: 0n };
  }

  const clampedShares = shares > totalSupply ? totalSupply : shares;
  const effIdle0 = idle0 + state.hook.claimableVaultFees0;
  const effIdle1 = idle1 + state.hook.claimableVaultFees1;

  if (activeLiquidity === 0n || sqrtPriceX96 === 0n) {
    return {
      expected0: (clampedShares * effIdle0) / totalSupply,
      expected1: (clampedShares * effIdle1) / totalSupply,
    };
  }

  const liquidityToRemove = (clampedShares * activeLiquidity) / totalSupply;
  const principal =
    liquidityToRemove > 0n
      ? getAmountsForPoolModify(
          tick,
          sqrtPriceX96,
          tickLower,
          tickUpper,
          liquidityToRemove,
          false,
        )
      : { amount0: 0n, amount1: 0n };

  return {
    expected0: principal.amount0 + (clampedShares * effIdle0) / totalSupply,
    expected1: principal.amount1 + (clampedShares * effIdle1) / totalSupply,
  };
}

export function applySlippageMin(amount: bigint, slippageBps: number): bigint {
  if (amount <= 0n) return 0n;
  const safeBps = Number.isFinite(slippageBps) ? Math.round(slippageBps) : 0;
  const bps = Math.max(0, Math.min(10_000, safeBps));
  return (amount * BigInt(10_000 - bps)) / 10_000n;
}

export function applySlippageMax(amount: bigint, slippageBps: number): bigint {
  if (amount <= 0n) return 0n;
  const safeBps = Number.isFinite(slippageBps) ? Math.round(slippageBps) : 0;
  const bps = Math.max(0, Math.min(10_000, safeBps));
  return (amount * BigInt(10_000 + bps) + 9_999n) / 10_000n;
}

export interface SharePriceResult {
  pps0: number;
  pps1: number;
  ppsInToken0: number;
}

export function computeSharePrice(
  total0: bigint,
  total1: bigint,
  totalSupply: bigint,
  tick: number,
): SharePriceResult {
  if (totalSupply <= 0n) {
    return { pps0: 0, pps1: 0, ppsInToken0: 0 };
  }
  const pps0 = Number((total0 * 1_000_000_000n) / totalSupply) / 1e9;
  const pps1 = Number((total1 * 1_000_000_000n) / totalSupply) / 1e9;
  const token1InToken0 = tickToPrice(tick, true);
  const ppsInToken0 = pps0 + pps1 * token1InToken0;
  return { pps0, pps1, ppsInToken0 };
}
