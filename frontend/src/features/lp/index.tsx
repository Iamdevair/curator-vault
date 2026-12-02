import { useCallback, useId, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { encodeAbiParameters, encodePacked, formatUnits } from 'viem';
import { publicClient } from '../../clients';
import {
  ACTIONS,
  CONTRACTS,
  decodePositionInfo,
  ERC20_MINTABLE_ABI,
  MAX_TICK,
  MIN_TICK,
  PERMIT2_ABI,
  POOL_KEY,
  POSITION_MANAGER_ABI,
  SEPOLIA_CHAIN_ID,
  TICK_SPACING,
} from '../../contracts';
import { decodeContractError } from '../../lib/errorDecoder';
import { formatTokenAmount, parseTokenInput, shortenAddress } from '../../lib/format';
import {
  getAmountsForLiquidity,
  getLiquidityForAmounts,
  getSqrtPriceAtTick,
  MAX_UINT256,
  snapTickToSpacing,
  tickToPrice,
  validateTickRange,
} from '../../lib/v4Math';
import type { FeatureWorkspaceProps, TxStepDefinition } from '../../types';

type RangePreset = 'Full' | 'Wide' | 'Tight' | 'Custom';

interface LoadedNftPosition {
  tokenId: bigint;
  owner: `0x${string}`;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
}

const MAX_UINT160 = (1n << 160n) - 1n;
const MAX_UINT128 = (1n << 128n) - 1n;
const PERMIT2_EXPIRATION_SECONDS = 60 * 60 * 24 * 30; // 30 days
const DEFAULT_DEADLINE_SECONDS = 20 * 60; // 20 minutes

const POOL_KEY_ABI_TYPE = {
  type: 'tuple',
  components: [
    { name: 'currency0', type: 'address' },
    { name: 'currency1', type: 'address' },
    { name: 'fee', type: 'uint24' },
    { name: 'tickSpacing', type: 'int24' },
    { name: 'hooks', type: 'address' },
  ],
} as const;

const DECREASE_PCTS = [25, 50, 75, 100] as const;

function clampUint128(val: bigint): bigint {
  if (val < 0n) return 0n;
  return val > MAX_UINT128 ? MAX_UINT128 : val;
}

function encodePosmUnlockData(actions: readonly number[], params: readonly `0x${string}`[]): `0x${string}` {
  const actionsHex = encodePacked(
    actions.map(() => 'uint8' as const),
    [...actions],
  );
  return encodeAbiParameters(
    [{ type: 'bytes' }, { type: 'bytes[]' }],
    [actionsHex, [...params]],
  );
}

function parseOptionalAmount(raw: string): { value: bigint; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: 0n };
  }
  const parsed = parseTokenInput(trimmed, 18);
  if (parsed.error || parsed.value === undefined) {
    return { value: 0n, error: parsed.error };
  }
  return { value: parsed.value };
}

function computeSafeLiquidity(
  sqrtPriceX96: bigint,
  tickLower: number,
  tickUpper: number,
  amount0Desired: bigint,
  amount1Desired: bigint,
): { liquidity: bigint; estAmount0: bigint; estAmount1: bigint } {
  if (sqrtPriceX96 === 0n || (amount0Desired === 0n && amount1Desired === 0n)) {
    return { liquidity: 0n, estAmount0: 0n, estAmount1: 0n };
  }
  const sqrtLower = getSqrtPriceAtTick(tickLower);
  const sqrtUpper = getSqrtPriceAtTick(tickUpper);
  let liq = getLiquidityForAmounts(
    sqrtPriceX96,
    sqrtLower,
    sqrtUpper,
    amount0Desired,
    amount1Desired,
  );
  if (liq === 0n) {
    return { liquidity: 0n, estAmount0: 0n, estAmount1: 0n };
  }

  let req = getAmountsForLiquidity(sqrtPriceX96, sqrtLower, sqrtUpper, liq, true);
  if ((req.amount0 > amount0Desired || req.amount1 > amount1Desired) && liq > 1n) {
    liq -= 1n;
    req = getAmountsForLiquidity(sqrtPriceX96, sqrtLower, sqrtUpper, liq, true);
  }
  return { liquidity: liq, estAmount0: req.amount0, estAmount1: req.amount1 };
}

export function LpFeature({ state, wallet, txFlow }: FeatureWorkspaceProps) {
  const { pool, vault, user, lastUpdatedBlock } = state;
  const loaded = lastUpdatedBlock !== null;

  const minTickId = useId();
  const maxTickId = useId();
  const amount0Id = useId();
  const amount1Id = useId();
  const tokenIdInputId = useId();

  const [preset, setPreset] = useState<RangePreset>('Wide');
  const [minTickStr, setMinTickStr] = useState('-1200');
  const [maxTickStr, setMaxTickStr] = useState('1200');
  const [amount0Str, setAmount0Str] = useState('');
  const [amount1Str, setAmount1Str] = useState('');

  const [tokenIdStr, setTokenIdStr] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [loadedPosition, setLoadedPosition] = useState<LoadedNftPosition | null>(null);
  const [decreasePct, setDecreasePct] = useState<number>(100);

  // Track confirmed in-session approvals keyed by wallet address so UI reflects confirmed receipts immediately
  const [confirmedPermit2ByAcct, setConfirmedPermit2ByAcct] = useState<
    Record<string, { a0: bigint; a1: bigint }>
  >({});
  const [confirmedPosmByAcct, setConfirmedPosmByAcct] = useState<
    Record<string, { a0: bigint; a1: bigint }>
  >({});

  const acctKey = wallet.address?.toLowerCase() ?? '';
  const localPermit2 = acctKey ? confirmedPermit2ByAcct[acctKey] : undefined;
  const localPosm = acctKey ? confirmedPosmByAcct[acctKey] : undefined;

  const effPermit2Allowance0 =
    localPermit2 && localPermit2.a0 > user.permit2Allowance0
      ? localPermit2.a0
      : user.permit2Allowance0;
  const effPermit2Allowance1 =
    localPermit2 && localPermit2.a1 > user.permit2Allowance1
      ? localPermit2.a1
      : user.permit2Allowance1;

  const nowSec = Math.floor(Date.now() / 1000);
  const remotePosm0Valid =
    !user.posmPermit2Details0 || user.posmPermit2Details0.expiration > nowSec
      ? user.posmAllowance0
      : 0n;
  const remotePosm1Valid =
    !user.posmPermit2Details1 || user.posmPermit2Details1.expiration > nowSec
      ? user.posmAllowance1
      : 0n;

  const effPosmAllowance0 =
    localPosm && localPosm.a0 > remotePosm0Valid ? localPosm.a0 : remotePosm0Valid;
  const effPosmAllowance1 =
    localPosm && localPosm.a1 > remotePosm1Valid ? localPosm.a1 : remotePosm1Valid;

  const isSepoliaReady =
    wallet.isConnected &&
    !wallet.isWrongNetwork &&
    wallet.chainId === SEPOLIA_CHAIN_ID &&
    !txFlow.isBusy;

  const tickValidation = validateTickRange(minTickStr, maxTickStr);
  const parsed0 = parseOptionalAmount(amount0Str);
  const parsed1 = parseOptionalAmount(amount1Str);

  const singleSidedSide: 'token0' | 'token1' | null =
    loaded &&
    tickValidation.valid &&
    tickValidation.tickLower !== undefined &&
    tickValidation.tickUpper !== undefined
      ? pool.tick < tickValidation.tickLower
        ? 'token0'
        : pool.tick >= tickValidation.tickUpper
          ? 'token1'
          : null
      : null;

  const mintPreview =
    loaded &&
    tickValidation.valid &&
    tickValidation.tickLower !== undefined &&
    tickValidation.tickUpper !== undefined &&
    !parsed0.error &&
    !parsed1.error
      ? computeSafeLiquidity(
          pool.sqrtPriceX96,
          tickValidation.tickLower,
          tickValidation.tickUpper,
          parsed0.value,
          parsed1.value,
        )
      : { liquidity: 0n, estAmount0: 0n, estAmount1: 0n };

  const missingStep1_0 =
    wallet.isConnected &&
    (parsed0.value > 0n ? effPermit2Allowance0 < parsed0.value : effPermit2Allowance0 === 0n);
  const missingStep1_1 =
    wallet.isConnected &&
    (parsed1.value > 0n ? effPermit2Allowance1 < parsed1.value : effPermit2Allowance1 === 0n);
  const missingStep1 = missingStep1_0 || missingStep1_1;

  const missingStep2_0 =
    wallet.isConnected &&
    (parsed0.value > 0n ? effPosmAllowance0 < parsed0.value : effPosmAllowance0 === 0n);
  const missingStep2_1 =
    wallet.isConnected &&
    (parsed1.value > 0n ? effPosmAllowance1 < parsed1.value : effPosmAllowance1 === 0n);
  const missingStep2 = missingStep2_0 || missingStep2_1;

  const insufficientBal0 =
    wallet.isConnected && parsed0.value > 0n && user.bal0 < parsed0.value;
  const insufficientBal1 =
    wallet.isConnected && parsed1.value > 0n && user.bal1 < parsed1.value;

  const canMintPosition =
    isSepoliaReady &&
    loaded &&
    tickValidation.valid &&
    !parsed0.error &&
    !parsed1.error &&
    mintPreview.liquidity > 0n &&
    !missingStep1 &&
    !missingStep2 &&
    !insufficientBal0 &&
    !insufficientBal1;

  const handleSelectPreset = (nextPreset: RangePreset) => {
    setPreset(nextPreset);
    if (nextPreset === 'Custom') return;
    if (nextPreset === 'Full') {
      setMinTickStr(String(MIN_TICK));
      setMaxTickStr(String(MAX_TICK));
      return;
    }
    const center = snapTickToSpacing(pool.tick, TICK_SPACING);
    const halfWidth = nextPreset === 'Wide' ? 1200 : 300;
    setMinTickStr(String(Math.max(MIN_TICK, center - halfWidth)));
    setMaxTickStr(String(Math.min(MAX_TICK, center + halfWidth)));
  };

  const handleApprovePermit2 = async () => {
    if (!isSepoliaReady || !acctKey) return;
    const approve0 = missingStep1_0;
    const approve1 = missingStep1_1;
    if (!approve0 && !approve1) return;

    const steps: TxStepDefinition[] = [];
    if (approve0) {
      steps.push({ id: 'p2-0', label: `Approve ${vault.symbol0} for Permit2` });
    }
    if (approve1) {
      steps.push({ id: 'p2-1', label: `Approve ${vault.symbol1} for Permit2` });
    }

    const ok = await txFlow.executeTx({
      label: 'Approve Permit2',
      steps,
      run: async ({ publicClient: pc, walletClient, account, setStep }) => {
        let lastHash: `0x${string}` | undefined;
        let lastBlock: bigint | undefined;

        if (approve0) {
          setStep('p2-0', 'active');
          const { request: req0 } = await pc.simulateContract({
            address: CONTRACTS.token0,
            abi: ERC20_MINTABLE_ABI,
            functionName: 'approve',
            args: [CONTRACTS.permit2, MAX_UINT256],
            account,
          });
          const hash0 = await walletClient.writeContract(req0);
          if (approve1) {
            const receipt0 = await pc.waitForTransactionReceipt({ hash: hash0 });
            if (receipt0.status === 'reverted') {
              throw new Error(`Permit2 ${vault.symbol0} approval reverted (${hash0}).`);
            }
            setStep('p2-0', 'completed', hash0);
            lastBlock = receipt0.blockNumber;
          } else {
            return hash0;
          }
          lastHash = hash0;
        }

        if (approve1) {
          setStep('p2-1', 'active');
          const { request: req1 } = await pc.simulateContract({
            address: CONTRACTS.token1,
            abi: ERC20_MINTABLE_ABI,
            functionName: 'approve',
            args: [CONTRACTS.permit2, MAX_UINT256],
            account,
          });
          return walletClient.writeContract(req1);
        }

        if (!lastHash) throw new Error('No Permit2 approval required.');
        return { hash: lastHash, blockNumber: lastBlock };
      },
    });

    if (ok) {
      setConfirmedPermit2ByAcct((prev) => ({
        ...prev,
        [acctKey]: {
          a0: approve0 ? MAX_UINT256 : (prev[acctKey]?.a0 ?? user.permit2Allowance0),
          a1: approve1 ? MAX_UINT256 : (prev[acctKey]?.a1 ?? user.permit2Allowance1),
        },
      }));
    }
  };

  const handleApprovePositionManager = async () => {
    if (!isSepoliaReady || !acctKey) return;
    const approve0 = missingStep2_0;
    const approve1 = missingStep2_1;
    if (!approve0 && !approve1) return;

    const expiration = Math.floor(Date.now() / 1000) + PERMIT2_EXPIRATION_SECONDS;
    const steps: TxStepDefinition[] = [];
    if (approve0) {
      steps.push({ id: 'posm-0', label: `Permit2 Approve ${vault.symbol0} -> PositionManager` });
    }
    if (approve1) {
      steps.push({ id: 'posm-1', label: `Permit2 Approve ${vault.symbol1} -> PositionManager` });
    }

    const ok = await txFlow.executeTx({
      label: 'Approve PositionManager via Permit2',
      steps,
      run: async ({ publicClient: pc, walletClient, account, setStep }) => {
        let lastHash: `0x${string}` | undefined;
        let lastBlock: bigint | undefined;

        if (approve0) {
          setStep('posm-0', 'active');
          const { request: req0 } = await pc.simulateContract({
            address: CONTRACTS.permit2,
            abi: PERMIT2_ABI,
            functionName: 'approve',
            args: [CONTRACTS.token0, CONTRACTS.positionManager, MAX_UINT160, expiration],
            account,
          });
          const hash0 = await walletClient.writeContract(req0);
          if (approve1) {
            const receipt0 = await pc.waitForTransactionReceipt({ hash: hash0 });
            if (receipt0.status === 'reverted') {
              throw new Error(`PositionManager ${vault.symbol0} approval reverted (${hash0}).`);
            }
            setStep('posm-0', 'completed', hash0);
            lastBlock = receipt0.blockNumber;
          } else {
            return hash0;
          }
          lastHash = hash0;
        }

        if (approve1) {
          setStep('posm-1', 'active');
          const { request: req1 } = await pc.simulateContract({
            address: CONTRACTS.permit2,
            abi: PERMIT2_ABI,
            functionName: 'approve',
            args: [CONTRACTS.token1, CONTRACTS.positionManager, MAX_UINT160, expiration],
            account,
          });
          return walletClient.writeContract(req1);
        }

        if (!lastHash) throw new Error('No PositionManager Permit2 approval required.');
        return { hash: lastHash, blockNumber: lastBlock };
      },
    });

    if (ok) {
      setConfirmedPosmByAcct((prev) => ({
        ...prev,
        [acctKey]: {
          a0: approve0 ? MAX_UINT160 : (prev[acctKey]?.a0 ?? remotePosm0Valid),
          a1: approve1 ? MAX_UINT160 : (prev[acctKey]?.a1 ?? remotePosm1Valid),
        },
      }));
    }
  };

  const handleMintPosition = async () => {
    if (
      !canMintPosition ||
      !wallet.address ||
      tickValidation.tickLower === undefined ||
      tickValidation.tickUpper === undefined
    ) {
      return;
    }

    const tl = tickValidation.tickLower;
    const tu = tickValidation.tickUpper;
    const liquidity = mintPreview.liquidity;
    const amount0Max = clampUint128(parsed0.value);
    const amount1Max = clampUint128(parsed1.value);
    const recipient = wallet.address;

    await txFlow.executeTx({
      label: 'Mint Position',
      run: async ({ publicClient: pc, walletClient, account }) => {
        const deadline = BigInt(Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS);
        const mintParam = encodeAbiParameters(
          [
            POOL_KEY_ABI_TYPE,
            { type: 'int24' },
            { type: 'int24' },
            { type: 'uint256' },
            { type: 'uint128' },
            { type: 'uint128' },
            { type: 'address' },
            { type: 'bytes' },
          ],
          [POOL_KEY, tl, tu, liquidity, amount0Max, amount1Max, recipient, '0x'],
        );
        const settleParam = encodeAbiParameters(
          [{ type: 'address' }, { type: 'address' }],
          [POOL_KEY.currency0, POOL_KEY.currency1],
        );
        const unlockData = encodePosmUnlockData(
          [ACTIONS.MINT_POSITION, ACTIONS.SETTLE_PAIR],
          [mintParam, settleParam],
        );

        const { request } = await pc.simulateContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'modifyLiquidities',
          args: [unlockData, deadline],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  const loadPositionById = useCallback(async (rawId: string) => {
    const trimmed = rawId.trim();
    if (!/^\d+$/.test(trimmed) || BigInt(trimmed) <= 0n) {
      setLoadedPosition(null);
      setLookupError('InvalidTokenId: Enter a positive integer NFT tokenId.');
      return;
    }

    const tokenId = BigInt(trimmed);
    setLookupLoading(true);
    setLookupError(null);

    try {
      const [owner, poolAndInfo, liquidity] = await Promise.all([
        publicClient.readContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'ownerOf',
          args: [tokenId],
        }),
        publicClient.readContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'getPoolAndPositionInfo',
          args: [tokenId],
        }),
        publicClient.readContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'getPositionLiquidity',
          args: [tokenId],
        }),
      ]);

      const [, rawInfo] = poolAndInfo;
      if (rawInfo === 0n) {
        setLoadedPosition(null);
        setLookupError(`NOT_MINTED / Position #${tokenId.toString()} was not found.`);
        return;
      }

      const decoded = decodePositionInfo(rawInfo);
      setLoadedPosition({
        tokenId,
        owner,
        tickLower: decoded.tickLower,
        tickUpper: decoded.tickUpper,
        liquidity,
      });
    } catch (err) {
      const decoded = decodeContractError(err);
      setLoadedPosition(null);
      setLookupError(
        `InvalidTokenId / NOT_MINTED — Position #${tokenId.toString()} not found (${decoded.title}).`,
      );
    } finally {
      setLookupLoading(false);
    }
  }, []);

  const isPositionOwner =
    Boolean(loadedPosition && wallet.address) &&
    loadedPosition?.owner.toLowerCase() === wallet.address?.toLowerCase();

  const increasePreview =
    loaded && loadedPosition && !parsed0.error && !parsed1.error
      ? computeSafeLiquidity(
          pool.sqrtPriceX96,
          loadedPosition.tickLower,
          loadedPosition.tickUpper,
          parsed0.value,
          parsed1.value,
        )
      : { liquidity: 0n, estAmount0: 0n, estAmount1: 0n };

  const canIncreasePosition =
    isSepoliaReady &&
    Boolean(loadedPosition) &&
    isPositionOwner &&
    increasePreview.liquidity > 0n &&
    !missingStep1 &&
    !missingStep2 &&
    !insufficientBal0 &&
    !insufficientBal1;

  const canDecreasePosition =
    isSepoliaReady &&
    Boolean(loadedPosition) &&
    isPositionOwner &&
    (loadedPosition?.liquidity ?? 0n) > 0n;

  const canCollectPositionFees =
    isSepoliaReady && Boolean(loadedPosition) && isPositionOwner;

  const canBurnPosition =
    isSepoliaReady &&
    Boolean(loadedPosition) &&
    isPositionOwner &&
    loadedPosition?.liquidity === 0n;

  const handleIncreaseLiquidity = async () => {
    if (!canIncreasePosition || !loadedPosition) return;
    const tokenId = loadedPosition.tokenId;
    const liqDelta = increasePreview.liquidity;
    const amount0Max = clampUint128(parsed0.value);
    const amount1Max = clampUint128(parsed1.value);

    const ok = await txFlow.executeTx({
      label: `Increase Position #${tokenId.toString()}`,
      run: async ({ publicClient: pc, walletClient, account }) => {
        const deadline = BigInt(Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS);
        const incParam = encodeAbiParameters(
          [
            { type: 'uint256' },
            { type: 'uint256' },
            { type: 'uint128' },
            { type: 'uint128' },
            { type: 'bytes' },
          ],
          [tokenId, liqDelta, amount0Max, amount1Max, '0x'],
        );
        const close0 = encodeAbiParameters([{ type: 'address' }], [POOL_KEY.currency0]);
        const close1 = encodeAbiParameters([{ type: 'address' }], [POOL_KEY.currency1]);
        const unlockData = encodePosmUnlockData(
          [ACTIONS.INCREASE_LIQUIDITY, ACTIONS.CLOSE_CURRENCY, ACTIONS.CLOSE_CURRENCY],
          [incParam, close0, close1],
        );

        const { request } = await pc.simulateContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'modifyLiquidities',
          args: [unlockData, deadline],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
    if (ok) {
      await loadPositionById(tokenId.toString());
    }
  };

  const handleDecreaseLiquidity = async () => {
    if (!canDecreasePosition || !loadedPosition || !wallet.address) return;
    const tokenId = loadedPosition.tokenId;
    const liqToRemove =
      decreasePct === 100
        ? loadedPosition.liquidity
        : (loadedPosition.liquidity * BigInt(decreasePct)) / 100n;
    if (liqToRemove <= 0n) return;
    const recipient = wallet.address;

    const ok = await txFlow.executeTx({
      label: `Decrease Position #${tokenId.toString()}`,
      run: async ({ publicClient: pc, walletClient, account }) => {
        const deadline = BigInt(Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS);
        const decParam = encodeAbiParameters(
          [
            { type: 'uint256' },
            { type: 'uint256' },
            { type: 'uint128' },
            { type: 'uint128' },
            { type: 'bytes' },
          ],
          [tokenId, liqToRemove, 0n, 0n, '0x'],
        );
        const takeParam = encodeAbiParameters(
          [{ type: 'address' }, { type: 'address' }, { type: 'address' }],
          [POOL_KEY.currency0, POOL_KEY.currency1, recipient],
        );
        const unlockData = encodePosmUnlockData(
          [ACTIONS.DECREASE_LIQUIDITY, ACTIONS.TAKE_PAIR],
          [decParam, takeParam],
        );

        const { request } = await pc.simulateContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'modifyLiquidities',
          args: [unlockData, deadline],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
    if (ok) {
      await loadPositionById(tokenId.toString());
    }
  };

  const handleCollectFees = async () => {
    if (!canCollectPositionFees || !loadedPosition || !wallet.address) return;
    const tokenId = loadedPosition.tokenId;
    const recipient = wallet.address;

    await txFlow.executeTx({
      label: 'Collect Fees',
      run: async ({ publicClient: pc, walletClient, account }) => {
        const deadline = BigInt(Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS);
        const collectParam = encodeAbiParameters(
          [
            { type: 'uint256' },
            { type: 'uint256' },
            { type: 'uint128' },
            { type: 'uint128' },
            { type: 'bytes' },
          ],
          [tokenId, 0n, 0n, 0n, '0x'],
        );
        const takeParam = encodeAbiParameters(
          [{ type: 'address' }, { type: 'address' }, { type: 'address' }],
          [POOL_KEY.currency0, POOL_KEY.currency1, recipient],
        );
        const unlockData = encodePosmUnlockData(
          [ACTIONS.DECREASE_LIQUIDITY, ACTIONS.TAKE_PAIR],
          [collectParam, takeParam],
        );

        const { request } = await pc.simulateContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'modifyLiquidities',
          args: [unlockData, deadline],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  const handleBurnPosition = async () => {
    if (!canBurnPosition || !loadedPosition || !wallet.address) return;
    const tokenId = loadedPosition.tokenId;
    const recipient = wallet.address;

    const ok = await txFlow.executeTx({
      label: `Burn Position #${tokenId.toString()}`,
      run: async ({ publicClient: pc, walletClient, account }) => {
        const deadline = BigInt(Math.floor(Date.now() / 1000) + DEFAULT_DEADLINE_SECONDS);
        const burnParam = encodeAbiParameters(
          [
            { type: 'uint256' },
            { type: 'uint128' },
            { type: 'uint128' },
            { type: 'bytes' },
          ],
          [tokenId, 0n, 0n, '0x'],
        );
        const takeParam = encodeAbiParameters(
          [{ type: 'address' }, { type: 'address' }, { type: 'address' }],
          [POOL_KEY.currency0, POOL_KEY.currency1, recipient],
        );
        const unlockData = encodePosmUnlockData(
          [ACTIONS.BURN_POSITION, ACTIONS.TAKE_PAIR],
          [burnParam, takeParam],
        );

        const { request } = await pc.simulateContract({
          address: CONTRACTS.positionManager,
          abi: POSITION_MANAGER_ABI,
          functionName: 'modifyLiquidities',
          args: [unlockData, deadline],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
    if (ok) {
      setLoadedPosition(null);
    }
  };

  const positionEstAmounts =
    loaded && loadedPosition && pool.sqrtPriceX96 > 0n
      ? getAmountsForLiquidity(
          pool.sqrtPriceX96,
          getSqrtPriceAtTick(loadedPosition.tickLower),
          getSqrtPriceAtTick(loadedPosition.tickUpper),
          loadedPosition.liquidity,
          false,
        )
      : { amount0: 0n, amount1: 0n };

  return (
    <div className="card feature-stack" data-testid="feature-lp">
      <div>
        <div className="feature-header">
          <h2 style={{ fontSize: '1.15rem' }}>Public Liquidity Provider (PositionManager)</h2>
          <span className="pill">
            {txFlow.isBusy ? 'Transaction Active' : 'Direct v4 NFT Positions'}
          </span>
        </div>

        <p className="feature-description" style={{ marginBottom: 0 }}>
          Create and manage direct Uniswap v4 <span translate="no">UNI-V4-POSM</span> NFT positions
          via <span translate="no">PositionManager</span> and <span translate="no">Permit2</span>{' '}
          alongside <span translate="no">CuratorVault</span> on the{' '}
          <span translate="no">
            {vault.symbol0}/{vault.symbol1}
          </span>{' '}
          pool.
        </p>
      </div>

      {/* Two-Step Permit2 Approval Tracker */}
      <div className="subcard">
        <div className="input-well-header">
          <h3 style={{ fontSize: '1rem' }}>Two-Step Permit2 Approval Status</h3>
          <span className="balance-meta">
            Pool Tick:{' '}
            <span className="num">
              {loaded ? `${pool.tick} (spacing ${TICK_SPACING})` : '—'}
            </span>
          </span>
        </div>

        <ol className="step-list">
          <li className={`step-item ${!wallet.isConnected ? '' : missingStep1 ? 'active' : 'done'}`}>
            <span className="step-badge">1</span>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <div>
                <strong>ERC-20 → Permit2 Allowance</strong>
              </div>
              <div className="balance-meta" translate="no">
                {wallet.isConnected
                  ? `${formatTokenAmount(effPermit2Allowance0, 18, 2)} ${vault.symbol0} · ${formatTokenAmount(effPermit2Allowance1, 18, 2)} ${vault.symbol1}`
                  : 'Connect wallet to inspect ERC-20 Permit2 allowances'}
              </div>
            </div>
            {missingStep1 && (
              <button
                type="button"
                className="btn sm primary"
                onClick={() => void handleApprovePermit2()}
                disabled={!isSepoliaReady}
              >
                Approve Permit2
              </button>
            )}
          </li>

          <li
            className={`step-item ${!wallet.isConnected ? '' : missingStep2 ? 'active' : 'done'}`}
          >
            <span className="step-badge">2</span>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <div>
                <strong>Permit2 → PositionManager Allowance</strong>
              </div>
              <div className="balance-meta" translate="no">
                {wallet.isConnected
                  ? `${formatTokenAmount(effPosmAllowance0, 18, 2)} ${vault.symbol0} · ${formatTokenAmount(effPosmAllowance1, 18, 2)} ${vault.symbol1}`
                  : 'Connect wallet to inspect PositionManager Permit2 allowances'}
              </div>
            </div>
            {missingStep2 && (
              <button
                type="button"
                className="btn sm primary"
                onClick={() => void handleApprovePositionManager()}
                disabled={!isSepoliaReady}
              >
                Approve PositionManager
              </button>
            )}
          </li>
        </ol>
      </div>

      {/* Mint New Position */}
      <div className="subcard">
        <div className="input-well-header">
          <h3 style={{ fontSize: '1rem' }}>Mint New Position</h3>
          <div className="chip-row" role="group" aria-label="Tick range presets">
            {(['Full', 'Wide', 'Tight', 'Custom'] as const).map((p) => (
              <button
                key={p}
                type="button"
                className={`chip-btn ${preset === p ? 'active' : ''}`}
                onClick={() => handleSelectPreset(p)}
                disabled={txFlow.isBusy}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="row-2">
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={minTickId} className="form-label-row">
              <span>Min Tick (Tick Lower)</span>
              {tickValidation.valid && tickValidation.tickLower !== undefined && (
                <span className="num">~{tickToPrice(tickValidation.tickLower).toPrecision(4)}</span>
              )}
            </label>
            <input
              id={minTickId}
              type="text"
              inputMode="numeric"
              className="input mono"
              value={minTickStr}
              onChange={(e) => {
                setPreset('Custom');
                setMinTickStr(e.target.value);
              }}
              disabled={txFlow.isBusy}
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={maxTickId} className="form-label-row">
              <span>Max Tick (Tick Upper)</span>
              {tickValidation.valid && tickValidation.tickUpper !== undefined && (
                <span className="num">~{tickToPrice(tickValidation.tickUpper).toPrecision(4)}</span>
              )}
            </label>
            <input
              id={maxTickId}
              type="text"
              inputMode="numeric"
              className="input mono"
              value={maxTickStr}
              onChange={(e) => {
                setPreset('Custom');
                setMaxTickStr(e.target.value);
              }}
              disabled={txFlow.isBusy}
            />
          </div>
        </div>

        {!tickValidation.valid && tickValidation.error && (
          <p role="alert" className="field-error">
            {tickValidation.error}
          </p>
        )}

        {singleSidedSide !== null && (
          <div className="banner warning" role="status">
            <div className="banner-copy">
              <AlertTriangle
                size={18}
                aria-hidden="true"
                style={{ flexShrink: 0, marginTop: '2px' }}
              />
              <div>
                <strong>Single-Sided Out-of-Range Deposit:</strong> Selected range does not straddle
                pool tick {pool.tick}. Minting in this range supplies only one token (
                <span translate="no">
                  {singleSidedSide === 'token0' ? vault.symbol0 : vault.symbol1}
                </span>
                ).
              </div>
            </div>
          </div>
        )}

        <div className="row-2">
          <div className="input-well">
            <div className="input-well-header">
              <label htmlFor={amount0Id} className="input-label">
                {vault.symbol0} Amount
              </label>
              <span className="balance-meta" translate="no">
                Bal: {wallet.isConnected ? formatTokenAmount(user.bal0, 18, 4) : '—'}
              </span>
            </div>
            <div className="input-with-unit">
              <input
                id={amount0Id}
                type="text"
                inputMode="decimal"
                className="input num"
                placeholder="0.0"
                value={amount0Str}
                onChange={(e) => setAmount0Str(e.target.value)}
                disabled={txFlow.isBusy}
              />
              {wallet.isConnected && user.bal0 > 0n && (
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => setAmount0Str(formatUnits(user.bal0, 18))}
                  disabled={txFlow.isBusy}
                >
                  Max
                </button>
              )}
            </div>
            {parsed0.error && (
              <p role="alert" className="field-error">
                {parsed0.error}
              </p>
            )}
            {insufficientBal0 && (
              <p role="alert" className="field-error">
                Insufficient {vault.symbol0} balance.
              </p>
            )}
          </div>

          <div className="input-well">
            <div className="input-well-header">
              <label htmlFor={amount1Id} className="input-label">
                {vault.symbol1} Amount
              </label>
              <span className="balance-meta" translate="no">
                Bal: {wallet.isConnected ? formatTokenAmount(user.bal1, 18, 4) : '—'}
              </span>
            </div>
            <div className="input-with-unit">
              <input
                id={amount1Id}
                type="text"
                inputMode="decimal"
                className="input num"
                placeholder="0.0"
                value={amount1Str}
                onChange={(e) => setAmount1Str(e.target.value)}
                disabled={txFlow.isBusy}
              />
              {wallet.isConnected && user.bal1 > 0n && (
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => setAmount1Str(formatUnits(user.bal1, 18))}
                  disabled={txFlow.isBusy}
                >
                  Max
                </button>
              )}
            </div>
            {parsed1.error && (
              <p role="alert" className="field-error">
                {parsed1.error}
              </p>
            )}
            {insufficientBal1 && (
              <p role="alert" className="field-error">
                Insufficient {vault.symbol1} balance.
              </p>
            )}
          </div>
        </div>

        <div className="summary-box">
          <div className="summary-row">
            <span className="summary-key">Estimated Liquidity Delta</span>
            <span className="summary-val num">
              {mintPreview.liquidity > 0n ? mintPreview.liquidity.toLocaleString('en-US') : '0'}
            </span>
          </div>
          <div className="summary-row">
            <span className="summary-key">Estimated Principal Used</span>
            <span className="summary-val num" translate="no">
              {formatTokenAmount(mintPreview.estAmount0, 18, 4)} {vault.symbol0} +{' '}
              {formatTokenAmount(mintPreview.estAmount1, 18, 4)} {vault.symbol1}
            </span>
          </div>
        </div>

        {(missingStep1 || missingStep2) && (parsed0.value > 0n || parsed1.value > 0n) && (
          <p className="field-warning" role="status">
            Complete Permit2 Step {missingStep1 ? '1' : '2'} approval above before minting.
          </p>
        )}

        <div className="actions-row" style={{ marginTop: '4px' }}>
          <button
            type="button"
            className="btn primary cta-full"
            onClick={() => void handleMintPosition()}
            disabled={!canMintPosition}
          >
            Mint Position
          </button>
        </div>
      </div>

      {/* Lookup & Manage Existing Position NFT */}
      <div className="subcard">
        <h3 style={{ fontSize: '1rem' }}>
          Manage Existing Position (<span translate="no">UNI-V4-POSM</span>)
        </h3>

        <div className="input-with-unit">
          <div style={{ flex: '1 1 auto', minWidth: 0 }}>
            <label htmlFor={tokenIdInputId} className="sr-only">
              Position Token ID
            </label>
            <input
              id={tokenIdInputId}
              type="text"
              inputMode="numeric"
              className="input mono"
              aria-label="Position Token ID"
              placeholder="Enter NFT Token ID (e.g. 101)"
              value={tokenIdStr}
              onChange={(e) => setTokenIdStr(e.target.value)}
              disabled={lookupLoading || txFlow.isBusy}
            />
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => void loadPositionById(tokenIdStr)}
            disabled={lookupLoading || !tokenIdStr.trim()}
          >
            {lookupLoading ? 'Loading…' : 'Lookup Position'}
          </button>
        </div>

        {lookupError && (
          <div role="alert" className="disclosure-box" style={{ color: 'var(--status-danger)' }}>
            {lookupError}
          </div>
        )}

        {loadedPosition && (
          <div className="summary-box">
            <div className="input-well-header">
              <strong>
                Position <span className="mono">#{loadedPosition.tokenId.toString()}</span>
              </strong>
              <span className={`pill ${isPositionOwner ? 'success' : ''}`}>
                {isPositionOwner ? 'Owned by Connected Wallet' : 'Read-Only Position'}
              </span>
            </div>

            <div className="kv-list">
              <div className="kv-item">
                <span style={{ color: 'var(--text-muted)' }}>Owner</span>
                <span className="mono" translate="no">
                  {shortenAddress(loadedPosition.owner, 6)}
                </span>
              </div>
              <div className="kv-item">
                <span style={{ color: 'var(--text-muted)' }}>Tick Bounds</span>
                <span className="mono" translate="no">
                  [{loadedPosition.tickLower}, {loadedPosition.tickUpper})
                </span>
              </div>
              <div className="kv-item">
                <span style={{ color: 'var(--text-muted)' }}>Active Liquidity</span>
                <span className="num">{loadedPosition.liquidity.toLocaleString('en-US')}</span>
              </div>
              <div className="kv-item">
                <span style={{ color: 'var(--text-muted)' }}>Estimated Reserves</span>
                <span className="num" translate="no">
                  {formatTokenAmount(positionEstAmounts.amount0, 18, 4)} {vault.symbol0} /{' '}
                  {formatTokenAmount(positionEstAmounts.amount1, 18, 4)} {vault.symbol1}
                </span>
              </div>
            </div>

            <div style={{ marginTop: '8px' }}>
              <div className="form-label-row">
                <span>Decrease Share</span>
                <span className="num">{decreasePct}%</span>
              </div>
              <div className="chip-row" role="group" aria-label="Decrease percentage">
                {DECREASE_PCTS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={`chip-btn ${decreasePct === pct ? 'active' : ''}`}
                    onClick={() => setDecreasePct(pct)}
                    disabled={txFlow.isBusy}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            {loadedPosition.liquidity > 0n && (
              <p className="field-hint">
                Enter token amounts above to <strong>Increase</strong> liquidity, or{' '}
                <strong>Decrease</strong> 100% of liquidity before burning the NFT.
              </p>
            )}

            <div className="actions-row">
              <button
                type="button"
                className="btn primary"
                onClick={() => void handleIncreaseLiquidity()}
                disabled={!canIncreasePosition}
              >
                Increase Liquidity
              </button>
              <button
                type="button"
                className="btn warning"
                onClick={() => void handleDecreaseLiquidity()}
                disabled={!canDecreasePosition}
              >
                Decrease Liquidity
              </button>
              <button
                type="button"
                className="btn success"
                onClick={() => void handleCollectFees()}
                disabled={!canCollectPositionFees}
              >
                Collect Fees
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => void handleBurnPosition()}
                disabled={!canBurnPosition}
              >
                Burn Position
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
