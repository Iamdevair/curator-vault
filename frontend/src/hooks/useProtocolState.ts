import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeEventLog, formatEther, parseAbiItem } from 'viem';
import { publicClient } from '../clients';
import {
  CONTRACTS,
  CURATOR_HOOK_ABI,
  CURATOR_VAULT_ABI,
  decodeSlot0,
  ERC20_MINTABLE_ABI,
  PERMIT2_ABI,
  POOL_ID,
  POOL_MANAGER_ABI,
  POOL_STATE_SLOT,
  ZERO_ADDRESS,
} from '../contracts';
import { decodeContractError } from '../lib/errorDecoder';
import type { EventKind, ProtocolState, RecentEvent } from '../types';

const MAX_LOG_BLOCKS = 2000n;
const MAX_RECENT_EVENTS = 25;

const POOL_SWAP_EVENT = parseAbiItem(
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
);

const POOL_MODIFY_LIQUIDITY_EVENT = parseAbiItem(
  'event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)',
);

export function createInitialProtocolState(
  address?: `0x${string}`,
  chainId?: number,
): ProtocolState {
  return {
    loading: true,
    rpcError: null,
    lastUpdatedBlock: null,
    lastUpdatedAt: null,
    pool: {
      sqrtPriceX96: 0n,
      tick: 0,
      lpFee: 0,
      poolLiquidity: 0n,
      protocolFee: 0,
      feeGrowthGlobal0X128: 0n,
      feeGrowthGlobal1X128: 0n,
    },
    vault: {
      totalSupply: 0n,
      total0: 0n,
      total1: 0n,
      idle0: 0n,
      idle1: 0n,
      tickLower: 0,
      tickUpper: 0,
      activeLiquidity: 0n,
      curator: ZERO_ADDRESS,
      pendingCurator: ZERO_ADDRESS,
      owner: ZERO_ADDRESS,
      symbol0: 'cUSD',
      symbol1: 'cETH',
    },
    hook: {
      owner: ZERO_ADDRESS,
      curator: ZERO_ADDRESS,
      hookFeeBps: 0,
      curatorShareBps: 0,
      isVaultInRange: false,
      claimableVaultFees0: 0n,
      claimableVaultFees1: 0n,
      claimableCuratorFees0: 0n,
      claimableCuratorFees1: 0n,
      registeredVault: ZERO_ADDRESS,
    },
    user: {
      address,
      chainId,
      ethBalance: 0n,
      bal0: 0n,
      bal1: 0n,
      shares: 0n,
      allowanceVault0: 0n,
      allowanceVault1: 0n,
      allowanceRouter0: 0n,
      allowanceRouter1: 0n,
      permit2Allowance0: 0n,
      permit2Allowance1: 0n,
      posmAllowance0: 0n,
      posmAllowance1: 0n,
    },
    events: [],
  };
}

function fmtShortEther(val: bigint): string {
  const num = Number(formatEther(val < 0n ? -val : val));
  if (!Number.isFinite(num)) return formatEther(val);
  return num.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

function summarizeEvent(
  kind: EventKind,
  args: Record<string, unknown>,
  symbol0: string,
  symbol1: string,
): { summary: string; actor?: `0x${string}` } {
  switch (kind) {
    case 'Deposited': {
      const shares = typeof args.shares === 'bigint' ? args.shares : 0n;
      const a0 = typeof args.amount0Used === 'bigint' ? args.amount0Used : 0n;
      const a1 = typeof args.amount1Used === 'bigint' ? args.amount1Used : 0n;
      const actor = args.sender as `0x${string}` | undefined;
      return {
        summary: `Deposited ${fmtShortEther(a0)} ${symbol0} + ${fmtShortEther(a1)} ${symbol1} (${fmtShortEther(shares)} cvLP)`,
        actor,
      };
    }
    case 'Withdrawn': {
      const shares = typeof args.shares === 'bigint' ? args.shares : 0n;
      const a0 = typeof args.amount0Out === 'bigint' ? args.amount0Out : 0n;
      const a1 = typeof args.amount1Out === 'bigint' ? args.amount1Out : 0n;
      const actor = args.sender as `0x${string}` | undefined;
      return {
        summary: `Withdrew ${fmtShortEther(shares)} cvLP -> ${fmtShortEther(a0)} ${symbol0} + ${fmtShortEther(a1)} ${symbol1}`,
        actor,
      };
    }
    case 'PositionInitialized': {
      const tl = Number(args.tickLower ?? 0);
      const tu = Number(args.tickUpper ?? 0);
      return { summary: `Initialized range [${tl}, ${tu}]` };
    }
    case 'Rebalanced': {
      const nl = Number(args.newTickLower ?? 0);
      const nu = Number(args.newTickUpper ?? 0);
      return { summary: `Rebalanced range to [${nl}, ${nu}]` };
    }
    case 'Compounded': {
      return { summary: 'Compounded accrued LP and hook fees' };
    }
    case 'CuratorProposed': {
      return {
        summary: 'Proposed new curator',
        actor: args.pendingCurator as `0x${string}` | undefined,
      };
    }
    case 'CuratorUpdated': {
      return {
        summary: 'Updated active curator',
        actor: args.newCurator as `0x${string}` | undefined,
      };
    }
    case 'FeeConfigUpdated': {
      const hookFee = Number(args.hookFeeBps ?? 0);
      const share = Number(args.curatorShareBps ?? 0);
      return {
        summary: `Updated fee config (${(hookFee / 100).toFixed(2)}% hook / ${(share / 100).toFixed(0)}% curator)`,
      };
    }
    case 'CuratorFeesClaimed': {
      const amt = typeof args.amount === 'bigint' ? args.amount : 0n;
      const currency = String(args.currency ?? '').toLowerCase();
      const sym = currency === CONTRACTS.token0.toLowerCase() ? symbol0 : symbol1;
      return {
        summary: `Curator claimed ${fmtShortEther(amt)} ${sym}`,
        actor: args.recipient as `0x${string}` | undefined,
      };
    }
    case 'VaultFeesClaimed': {
      const amt = typeof args.amount === 'bigint' ? args.amount : 0n;
      const currency = String(args.currency ?? '').toLowerCase();
      const sym = currency === CONTRACTS.token0.toLowerCase() ? symbol0 : symbol1;
      return { summary: `Vault collected ${fmtShortEther(amt)} ${sym} hook fees` };
    }
    case 'VaultRegistered': {
      return {
        summary: 'Vault registered with CuratorHook',
        actor: args.vault as `0x${string}` | undefined,
      };
    }
    case 'Swap': {
      const a0 = typeof args.amount0 === 'bigint' ? args.amount0 : 0n;
      const a1 = typeof args.amount1 === 'bigint' ? args.amount1 : 0n;
      const tick = Number(args.tick ?? 0);
      return {
        summary: `Pool swap (${fmtShortEther(a0)} ${symbol0} / ${fmtShortEther(a1)} ${symbol1}) @ tick ${tick}`,
        actor: args.sender as `0x${string}` | undefined,
      };
    }
    case 'ModifyLiquidity': {
      const tl = Number(args.tickLower ?? 0);
      const tu = Number(args.tickUpper ?? 0);
      const delta = typeof args.liquidityDelta === 'bigint' ? args.liquidityDelta : 0n;
      const verb = delta >= 0n ? 'Added' : 'Removed';
      return {
        summary: `${verb} liquidity in [${tl}, ${tu}]`,
        actor: args.sender as `0x${string}` | undefined,
      };
    }
  }
}

const VAULT_EVENT_KINDS = new Set<string>([
  'Deposited',
  'Withdrawn',
  'PositionInitialized',
  'Rebalanced',
  'Compounded',
  'CuratorProposed',
  'CuratorUpdated',
]);

const HOOK_EVENT_KINDS = new Set<string>([
  'VaultRegistered',
  'FeeConfigUpdated',
  'CuratorFeesClaimed',
  'VaultFeesClaimed',
]);

async function fetchRecentPoolEvents(
  blockNumber: bigint,
  symbol0: string,
  symbol1: string,
): Promise<RecentEvent[] | null> {
  const fromBlock = blockNumber >= MAX_LOG_BLOCKS ? blockNumber - (MAX_LOG_BLOCKS - 1n) : 0n;
  const toBlock = blockNumber;

  const [vaultLogsRes, hookLogsRes, swapLogsRes, modLogsRes] = await Promise.allSettled([
    publicClient.getLogs({
      address: CONTRACTS.curatorVault,
      fromBlock,
      toBlock,
    }),
    publicClient.getLogs({
      address: CONTRACTS.curatorHook,
      fromBlock,
      toBlock,
    }),
    publicClient.getLogs({
      address: CONTRACTS.poolManager,
      event: POOL_SWAP_EVENT,
      args: { id: POOL_ID },
      fromBlock,
      toBlock,
    }),
    publicClient.getLogs({
      address: CONTRACTS.poolManager,
      event: POOL_MODIFY_LIQUIDITY_EVENT,
      args: { id: POOL_ID },
      fromBlock,
      toBlock,
    }),
  ]);

  const anySucceeded =
    vaultLogsRes.status === 'fulfilled' ||
    hookLogsRes.status === 'fulfilled' ||
    swapLogsRes.status === 'fulfilled' ||
    modLogsRes.status === 'fulfilled';

  if (!anySucceeded) {
    return null;
  }

  const collected: RecentEvent[] = [];

  if (vaultLogsRes.status === 'fulfilled') {
    for (const log of vaultLogsRes.value) {
      if (!log.transactionHash || log.blockNumber === null) continue;
      try {
        const decoded = decodeEventLog({
          abi: CURATOR_VAULT_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (!VAULT_EVENT_KINDS.has(decoded.eventName)) continue;
        const kind = decoded.eventName as EventKind;
        const argsObj = (decoded.args ?? {}) as Record<string, unknown>;
        const { summary, actor } = summarizeEvent(kind, argsObj, symbol0, symbol1);
        const logIndex = Number(log.logIndex ?? 0);
        collected.push({
          id: `${log.transactionHash}-${logIndex}`,
          kind,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
          logIndex,
          summary,
          actor,
        });
      } catch {
        // skip unrelated ERC20 Transfer/Approval logs
      }
    }
  }

  if (hookLogsRes.status === 'fulfilled') {
    for (const log of hookLogsRes.value) {
      if (!log.transactionHash || log.blockNumber === null) continue;
      try {
        const decoded = decodeEventLog({
          abi: CURATOR_HOOK_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (!HOOK_EVENT_KINDS.has(decoded.eventName)) continue;
        const kind = decoded.eventName as EventKind;
        const argsObj = (decoded.args ?? {}) as Record<string, unknown>;
        const { summary, actor } = summarizeEvent(kind, argsObj, symbol0, symbol1);
        const logIndex = Number(log.logIndex ?? 0);
        collected.push({
          id: `${log.transactionHash}-${logIndex}`,
          kind,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
          logIndex,
          summary,
          actor,
        });
      } catch {
        // skip non-matching logs
      }
    }
  }

  if (swapLogsRes.status === 'fulfilled') {
    for (const log of swapLogsRes.value) {
      if (!log.transactionHash || log.blockNumber === null) continue;
      const argsObj = (log.args ?? {}) as Record<string, unknown>;
      const { summary, actor } = summarizeEvent('Swap', argsObj, symbol0, symbol1);
      const logIndex = Number(log.logIndex ?? 0);
      collected.push({
        id: `${log.transactionHash}-${logIndex}`,
        kind: 'Swap',
        blockNumber: log.blockNumber,
        txHash: log.transactionHash,
        logIndex,
        summary,
        actor,
      });
    }
  }

  if (modLogsRes.status === 'fulfilled') {
    for (const log of modLogsRes.value) {
      if (!log.transactionHash || log.blockNumber === null) continue;
      const argsObj = (log.args ?? {}) as Record<string, unknown>;
      const { summary, actor } = summarizeEvent('ModifyLiquidity', argsObj, symbol0, symbol1);
      const logIndex = Number(log.logIndex ?? 0);
      collected.push({
        id: `${log.transactionHash}-${logIndex}`,
        kind: 'ModifyLiquidity',
        blockNumber: log.blockNumber,
        txHash: log.transactionHash,
        logIndex,
        summary,
        actor,
      });
    }
  }

  collected.sort((a, b) => {
    if (a.blockNumber !== b.blockNumber) {
      return a.blockNumber > b.blockNumber ? -1 : 1;
    }
    return b.logIndex - a.logIndex;
  });

  return collected.slice(0, MAX_RECENT_EVENTS);
}

export interface UseProtocolStateResult {
  state: ProtocolState;
  refetch: () => Promise<void>;
}

export function useProtocolState(
  address?: `0x${string}`,
  chainId?: number,
  pollIntervalMs = 12_000,
): UseProtocolStateResult {
  const [state, setState] = useState<ProtocolState>(() =>
    createInitialProtocolState(address, chainId),
  );
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refetch = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setState((prev) => ({
      ...prev,
      loading: true,
      user: { ...prev.user, address, chainId },
    }));

    try {
      const userOrZero = address ?? ZERO_ADDRESS;

      const [blockNumber, mc, ethBalance] = await Promise.all([
        publicClient.getBlockNumber(),
        publicClient.multicall({
          allowFailure: true,
          contracts: [
            { address: CONTRACTS.token0, abi: ERC20_MINTABLE_ABI, functionName: 'symbol' },
            { address: CONTRACTS.token1, abi: ERC20_MINTABLE_ABI, functionName: 'symbol' },
            {
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'isVaultInRange',
              args: [POOL_ID],
            },
            {
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'poolConfigs',
              args: [POOL_ID],
            },
            { address: CONTRACTS.curatorHook, abi: CURATOR_HOOK_ABI, functionName: 'owner' },
            {
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'claimableCuratorFees',
              args: [POOL_ID, CONTRACTS.token0],
            },
            {
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'claimableCuratorFees',
              args: [POOL_ID, CONTRACTS.token1],
            },
            {
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'claimableVaultFees',
              args: [POOL_ID, CONTRACTS.token0],
            },
            {
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'claimableVaultFees',
              args: [POOL_ID, CONTRACTS.token1],
            },
            { address: CONTRACTS.curatorVault, abi: CURATOR_VAULT_ABI, functionName: 'totalAssets' },
            { address: CONTRACTS.curatorVault, abi: CURATOR_VAULT_ABI, functionName: 'totalSupply' },
            {
              address: CONTRACTS.curatorVault,
              abi: CURATOR_VAULT_ABI,
              functionName: 'activeLiquidity',
            },
            { address: CONTRACTS.curatorVault, abi: CURATOR_VAULT_ABI, functionName: 'tickLower' },
            { address: CONTRACTS.curatorVault, abi: CURATOR_VAULT_ABI, functionName: 'tickUpper' },
            { address: CONTRACTS.curatorVault, abi: CURATOR_VAULT_ABI, functionName: 'curator' },
            {
              address: CONTRACTS.curatorVault,
              abi: CURATOR_VAULT_ABI,
              functionName: 'pendingCurator',
            },
            { address: CONTRACTS.curatorVault, abi: CURATOR_VAULT_ABI, functionName: 'owner' },
            {
              address: CONTRACTS.token0,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'balanceOf',
              args: [CONTRACTS.curatorVault],
            },
            {
              address: CONTRACTS.token1,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'balanceOf',
              args: [CONTRACTS.curatorVault],
            },
            {
              address: CONTRACTS.poolManager,
              abi: POOL_MANAGER_ABI,
              functionName: 'extsload',
              args: [POOL_STATE_SLOT, 4n],
            },
            {
              address: CONTRACTS.token0,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'balanceOf',
              args: [userOrZero],
            },
            {
              address: CONTRACTS.token1,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'balanceOf',
              args: [userOrZero],
            },
            {
              address: CONTRACTS.curatorVault,
              abi: CURATOR_VAULT_ABI,
              functionName: 'balanceOf',
              args: [userOrZero],
            },
            {
              address: CONTRACTS.token0,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.curatorVault],
            },
            {
              address: CONTRACTS.token1,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.curatorVault],
            },
            {
              address: CONTRACTS.token0,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.swapRouter],
            },
            {
              address: CONTRACTS.token1,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.swapRouter],
            },
            {
              address: CONTRACTS.token0,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.permit2],
            },
            {
              address: CONTRACTS.token1,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.permit2],
            },
            {
              address: CONTRACTS.permit2,
              abi: PERMIT2_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.token0, CONTRACTS.positionManager],
            },
            {
              address: CONTRACTS.permit2,
              abi: PERMIT2_ABI,
              functionName: 'allowance',
              args: [userOrZero, CONTRACTS.token1, CONTRACTS.positionManager],
            },
          ],
        }),
        address ? publicClient.getBalance({ address }) : Promise.resolve(0n),
      ]);

      if (!mountedRef.current || seq !== requestSeqRef.current) return;

      // Verify all mandatory core reads succeeded (never silently fall back to synthetic zeroes)
      const coreIndices = [3, 9, 10, 19];
      const coreAnyFailed = coreIndices.some((idx) => mc[idx]?.status !== 'success');
      if (coreAnyFailed) {
        const failed = coreIndices.filter((idx) => mc[idx]?.status !== 'success');
        throw new Error(`Core Sepolia multicall read failed (indices: ${failed.join(', ')}).`);
      }

      const symbol0 = (mc[0]?.status === 'success' ? mc[0].result : undefined) ?? 'cUSD';
      const symbol1 = (mc[1]?.status === 'success' ? mc[1].result : undefined) ?? 'cETH';
      const isVaultInRange =
        mc[2]?.status === 'success' ? Boolean(mc[2].result) : false;
      const poolConfig =
        mc[3]?.status === 'success'
          ? (mc[3].result as readonly [
              `0x${string}`,
              `0x${string}`,
              number,
              number,
              number,
              number,
              bigint,
            ])
          : undefined;
      const hookOwner =
        mc[4]?.status === 'success' ? (mc[4].result as `0x${string}`) : ZERO_ADDRESS;
      const claimableCuratorFees0 =
        mc[5]?.status === 'success' ? (mc[5].result as bigint) : 0n;
      const claimableCuratorFees1 =
        mc[6]?.status === 'success' ? (mc[6].result as bigint) : 0n;
      const claimableVaultFees0 =
        mc[7]?.status === 'success' ? (mc[7].result as bigint) : 0n;
      const claimableVaultFees1 =
        mc[8]?.status === 'success' ? (mc[8].result as bigint) : 0n;

      const totalAssetsRes =
        mc[9]?.status === 'success' ? (mc[9].result as readonly [bigint, bigint]) : undefined;
      const totalSupply = mc[10]?.status === 'success' ? (mc[10].result as bigint) : 0n;
      const activeLiquidity = mc[11]?.status === 'success' ? (mc[11].result as bigint) : 0n;
      const tickLower = mc[12]?.status === 'success' ? Number(mc[12].result) : 0;
      const tickUpper = mc[13]?.status === 'success' ? Number(mc[13].result) : 0;
      const curator =
        mc[14]?.status === 'success' ? (mc[14].result as `0x${string}`) : ZERO_ADDRESS;
      const pendingCurator =
        mc[15]?.status === 'success' ? (mc[15].result as `0x${string}`) : ZERO_ADDRESS;
      const vaultOwner =
        mc[16]?.status === 'success' ? (mc[16].result as `0x${string}`) : ZERO_ADDRESS;
      const idle0 = mc[17]?.status === 'success' ? (mc[17].result as bigint) : 0n;
      const idle1 = mc[18]?.status === 'success' ? (mc[18].result as bigint) : 0n;

      const extsloadWords =
        mc[19]?.status === 'success'
          ? (mc[19].result as readonly `0x${string}`[])
          : undefined;
      const slot0Decoded = decodeSlot0(extsloadWords?.[0]);
      const feeGrowthGlobal0X128 = extsloadWords?.[1] ? BigInt(extsloadWords[1]) : 0n;
      const feeGrowthGlobal1X128 = extsloadWords?.[2] ? BigInt(extsloadWords[2]) : 0n;
      const poolLiquidity = extsloadWords?.[3]
        ? BigInt(extsloadWords[3]) & ((1n << 128n) - 1n)
        : 0n;

      const posmPermit2Raw0 =
        mc[29]?.status === 'success'
          ? (mc[29].result as readonly [bigint, number, number])
          : undefined;
      const posmPermit2Raw1 =
        mc[30]?.status === 'success'
          ? (mc[30].result as readonly [bigint, number, number])
          : undefined;

      // Bounded <= 2000 block event fetch with graceful fallback if RPC prunes logs
      const fetchedEvents = await fetchRecentPoolEvents(blockNumber, symbol0, symbol1);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;

      const now = Date.now();
      setState((prev) => ({
        loading: false,
        rpcError: null,
        lastUpdatedBlock: blockNumber,
        lastUpdatedAt: now,
        pool: {
          sqrtPriceX96: slot0Decoded?.sqrtPriceX96 ?? 0n,
          tick: slot0Decoded?.tick ?? 0,
          lpFee: slot0Decoded?.lpFee ?? 0,
          poolLiquidity,
          protocolFee: slot0Decoded?.protocolFee ?? 0,
          feeGrowthGlobal0X128,
          feeGrowthGlobal1X128,
        },
        vault: {
          totalSupply,
          total0: totalAssetsRes?.[0] ?? 0n,
          total1: totalAssetsRes?.[1] ?? 0n,
          idle0,
          idle1,
          tickLower,
          tickUpper,
          activeLiquidity,
          curator,
          pendingCurator,
          owner: vaultOwner,
          symbol0,
          symbol1,
        },
        hook: {
          owner: hookOwner,
          curator: poolConfig ? poolConfig[1] : ZERO_ADDRESS,
          hookFeeBps: poolConfig ? Number(poolConfig[2]) : 0,
          curatorShareBps: poolConfig ? Number(poolConfig[3]) : 0,
          isVaultInRange,
          claimableVaultFees0,
          claimableVaultFees1,
          claimableCuratorFees0,
          claimableCuratorFees1,
          registeredVault: poolConfig ? poolConfig[0] : ZERO_ADDRESS,
        },
        user: {
          address,
          chainId,
          ethBalance: address ? ethBalance : 0n,
          bal0: address && mc[20]?.status === 'success' ? (mc[20].result as bigint) : 0n,
          bal1: address && mc[21]?.status === 'success' ? (mc[21].result as bigint) : 0n,
          shares: address && mc[22]?.status === 'success' ? (mc[22].result as bigint) : 0n,
          allowanceVault0:
            address && mc[23]?.status === 'success' ? (mc[23].result as bigint) : 0n,
          allowanceVault1:
            address && mc[24]?.status === 'success' ? (mc[24].result as bigint) : 0n,
          allowanceRouter0:
            address && mc[25]?.status === 'success' ? (mc[25].result as bigint) : 0n,
          allowanceRouter1:
            address && mc[26]?.status === 'success' ? (mc[26].result as bigint) : 0n,
          permit2Allowance0:
            address && mc[27]?.status === 'success' ? (mc[27].result as bigint) : 0n,
          permit2Allowance1:
            address && mc[28]?.status === 'success' ? (mc[28].result as bigint) : 0n,
          posmAllowance0: address && posmPermit2Raw0 ? BigInt(posmPermit2Raw0[0]) : 0n,
          posmAllowance1: address && posmPermit2Raw1 ? BigInt(posmPermit2Raw1[0]) : 0n,
          posmPermit2Details0:
            address && posmPermit2Raw0
              ? {
                  amount: BigInt(posmPermit2Raw0[0]),
                  expiration: Number(posmPermit2Raw0[1]),
                  nonce: Number(posmPermit2Raw0[2]),
                }
              : undefined,
          posmPermit2Details1:
            address && posmPermit2Raw1
              ? {
                  amount: BigInt(posmPermit2Raw1[0]),
                  expiration: Number(posmPermit2Raw1[1]),
                  nonce: Number(posmPermit2Raw1[2]),
                }
              : undefined,
        },
        events: fetchedEvents !== null ? fetchedEvents : prev.events,
      }));
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      const decoded = decodeContractError(err);
      setState((prev) => ({
        ...prev,
        loading: false,
        rpcError: decoded.message || 'Unable to fetch Sepolia protocol state.',
      }));
    }
  }, [address, chainId]);

  useEffect(() => {
    void refetch();
    if (pollIntervalMs <= 0) return;
    const timer = setInterval(() => {
      void refetch();
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [refetch, pollIntervalMs]);

  return { state, refetch };
}
