import { act, renderHook, waitFor } from '@testing-library/react';
import { encodeEventTopics, encodeAbiParameters, pad, toHex } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACTS, CURATOR_VAULT_ABI } from '../../contracts';
import { publicClient } from '../../clients';
import { useProtocolState } from '../useProtocolState';

function packSlot0Word(sqrtPriceX96: bigint, tick: number, protocolFee: number, lpFee: number): `0x${string}` {
  const tickU24 = BigInt(tick < 0 ? tick + 0x1000000 : tick);
  const word =
    (sqrtPriceX96 & ((1n << 160n) - 1n)) |
    ((tickU24 & 0xffffffn) << 160n) |
    ((BigInt(protocolFee) & 0xffffffn) << 184n) |
    ((BigInt(lpFee) & 0xffffffn) << 208n);
  return pad(toHex(word), { size: 32 });
}

function buildMulticallSuccess(overrides?: { tick?: number; liquidity?: bigint }) {
  const tick = overrides?.tick ?? -3;
  const sqrtPriceX96 = 79216492201273018531761729979n;
  const poolLiquidity = overrides?.liquidity ?? 33837669309661010536613n;
  const slot0Word = packSlot0Word(sqrtPriceX96, tick, 0, 3000);
  const liqWord = pad(toHex(poolLiquidity), { size: 32 });
  const zeroWord = pad('0x0', { size: 32 });

  const curator = '0x1111111111111111111111111111111111111111' as const;
  const owner = '0x2222222222222222222222222222222222222222' as const;

  return [
    { status: 'success', result: 'cUSD' }, // 0 token0 symbol
    { status: 'success', result: 'cETH' }, // 1 token1 symbol
    { status: 'success', result: true }, // 2 isVaultInRange
    { status: 'success', result: [CONTRACTS.curatorVault, curator, 20, 5000, -600, 600, poolLiquidity] }, // 3 poolConfigs
    { status: 'success', result: owner }, // 4 hook owner
    { status: 'success', result: 100n }, // 5 claimableCuratorFees0
    { status: 'success', result: 200n }, // 6 claimableCuratorFees1
    { status: 'success', result: 300n }, // 7 claimableVaultFees0
    { status: 'success', result: 400n }, // 8 claimableVaultFees1
    { status: 'success', result: [500n * 10n ** 18n, 500n * 10n ** 18n] }, // 9 totalAssets
    { status: 'success', result: 1000n * 10n ** 18n }, // 10 totalSupply
    { status: 'success', result: poolLiquidity }, // 11 activeLiquidity
    { status: 'success', result: -600 }, // 12 tickLower
    { status: 'success', result: 600 }, // 13 tickUpper
    { status: 'success', result: curator }, // 14 curator
    { status: 'success', result: '0x0000000000000000000000000000000000000000' }, // 15 pendingCurator
    { status: 'success', result: owner }, // 16 vault owner
    { status: 'success', result: 5n * 10n ** 18n }, // 17 idle0
    { status: 'success', result: 6n * 10n ** 18n }, // 18 idle1
    { status: 'success', result: [slot0Word, zeroWord, zeroWord, liqWord] }, // 19 extsload(POOL_STATE_SLOT, 4n)
    { status: 'success', result: 42n * 10n ** 18n }, // 20 user bal0
    { status: 'success', result: 43n * 10n ** 18n }, // 21 user bal1
    { status: 'success', result: 10n * 10n ** 18n }, // 22 user shares
    { status: 'success', result: 100n * 10n ** 18n }, // 23 allowanceVault0
    { status: 'success', result: 100n * 10n ** 18n }, // 24 allowanceVault1
    { status: 'success', result: 50n * 10n ** 18n }, // 25 allowanceRouter0
    { status: 'success', result: 50n * 10n ** 18n }, // 26 allowanceRouter1
    { status: 'success', result: 200n * 10n ** 18n }, // 27 permit2Allowance0
    { status: 'success', result: 200n * 10n ** 18n }, // 28 permit2Allowance1
    { status: 'success', result: [75n * 10n ** 18n, 1999999999, 1] }, // 29 permit2 posm0
    { status: 'success', result: [85n * 10n ** 18n, 1999999999, 2] }, // 30 permit2 posm1
  ];
}

describe('useProtocolState', () => {
  const userAddr = '0x3333333333333333333333333333333333333333' as const;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('loads live multicall, extsload, Permit2 details, and bounded <= 2000 block logs', async () => {
    const depositedTopics = encodeEventTopics({
      abi: CURATOR_VAULT_ABI,
      eventName: 'Deposited',
      args: { sender: userAddr, receiver: userAddr },
    });
    const depositedData = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
      [5n * 10n ** 18n, 10n * 10n ** 18n, 10n * 10n ** 18n],
    );

    vi.spyOn(publicClient, 'getBlockNumber').mockResolvedValue(7_000_000n);
    vi.spyOn(publicClient, 'getBalance').mockResolvedValue(2n * 10n ** 18n);
    vi.spyOn(publicClient, 'multicall').mockResolvedValue(buildMulticallSuccess() as never);
    const getLogsSpy = vi.spyOn(publicClient, 'getLogs').mockImplementation(async (params) => {
      const from = (params as { fromBlock?: bigint }).fromBlock ?? 0n;
      const to = (params as { toBlock?: bigint }).toBlock ?? 0n;
      expect(to - from + 1n).toBeLessThanOrEqual(2000n);

      if ((params as { address?: string }).address === CONTRACTS.curatorVault) {
        return [
          {
            address: CONTRACTS.curatorVault,
            blockNumber: 6_999_950n,
            transactionHash:
              '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            logIndex: 0,
            data: depositedData,
            topics: depositedTopics as [`0x${string}`, ...`0x${string}`[]],
          },
        ] as never;
      }
      return [] as never;
    });

    const { result } = renderHook(() => useProtocolState(userAddr, 11155111, 0));

    await waitFor(() => expect(result.current.state.loading).toBe(false));

    expect(result.current.state.rpcError).toBeNull();
    expect(result.current.state.lastUpdatedBlock).toBe(7_000_000n);
    expect(result.current.state.pool.tick).toBe(-3);
    expect(result.current.state.pool.lpFee).toBe(3000);
    expect(result.current.state.pool.poolLiquidity).toBe(33837669309661010536613n);
    expect(result.current.state.vault.idle0).toBe(5n * 10n ** 18n);
    expect(result.current.state.hook.isVaultInRange).toBe(true);
    expect(result.current.state.user.posmAllowance0).toBe(75n * 10n ** 18n);
    expect(result.current.state.user.posmPermit2Details0?.nonce).toBe(1);
    expect(result.current.state.events).toHaveLength(1);
    expect(result.current.state.events[0]?.kind).toBe('Deposited');
    expect(getLogsSpy).toHaveBeenCalled();
  });

  it('sets rpcError explicitly on RPC failure and recovers cleanly on refetch()', async () => {
    const getBlockSpy = vi
      .spyOn(publicClient, 'getBlockNumber')
      .mockRejectedValueOnce(new Error('HTTP request failed: 503 timeout'))
      .mockResolvedValueOnce(7_000_123n);

    vi.spyOn(publicClient, 'getBalance').mockResolvedValue(1n * 10n ** 18n);
    vi.spyOn(publicClient, 'multicall').mockResolvedValue(
      buildMulticallSuccess({ tick: 60 }) as never,
    );
    vi.spyOn(publicClient, 'getLogs').mockResolvedValue([] as never);

    const { result } = renderHook(() => useProtocolState(userAddr, 11155111, 0));

    await waitFor(() => expect(result.current.state.loading).toBe(false));
    expect(result.current.state.rpcError).toBeTruthy();
    expect(result.current.state.lastUpdatedBlock).toBeNull();
    expect(result.current.state.vault.totalSupply).toBe(0n);

    await act(async () => {
      await result.current.refetch();
    });

    expect(getBlockSpy).toHaveBeenCalledTimes(2);
    expect(result.current.state.rpcError).toBeNull();
    expect(result.current.state.lastUpdatedBlock).toBe(7_000_123n);
    expect(result.current.state.pool.tick).toBe(60);
  });

  it('falls back gracefully when getLogs fails without masking core multicall state', async () => {
    vi.spyOn(publicClient, 'getBlockNumber').mockResolvedValue(7_000_200n);
    vi.spyOn(publicClient, 'getBalance').mockResolvedValue(1n * 10n ** 18n);
    vi.spyOn(publicClient, 'multicall').mockResolvedValue(buildMulticallSuccess() as never);
    vi.spyOn(publicClient, 'getLogs').mockRejectedValue(new Error('Log range pruned'));

    const { result } = renderHook(() => useProtocolState(userAddr, 11155111, 0));

    await waitFor(() => expect(result.current.state.loading).toBe(false));
    expect(result.current.state.rpcError).toBeNull();
    expect(result.current.state.vault.totalSupply).toBe(1000n * 10n ** 18n);
    expect(result.current.state.events).toEqual([]);
  });

  it('sets rpcError explicitly when a single mandatory core multicall entry (e.g. mc[19] extsload) fails', async () => {
    const partialFail = buildMulticallSuccess();
    partialFail[19] = { status: 'failure', error: new Error('extsload reverted') } as never;

    vi.spyOn(publicClient, 'getBlockNumber').mockResolvedValue(7_000_300n);
    vi.spyOn(publicClient, 'getBalance').mockResolvedValue(1n * 10n ** 18n);
    vi.spyOn(publicClient, 'multicall').mockResolvedValue(partialFail as never);
    vi.spyOn(publicClient, 'getLogs').mockResolvedValue([] as never);

    const { result } = renderHook(() => useProtocolState(userAddr, 11155111, 0));

    await waitFor(() => expect(result.current.state.loading).toBe(false));
    expect(result.current.state.rpcError).toMatch(/multicall read failed.*19/i);
    expect(result.current.state.lastUpdatedBlock).toBeNull();
    expect(result.current.state.vault.totalSupply).toBe(0n);
  });
});
