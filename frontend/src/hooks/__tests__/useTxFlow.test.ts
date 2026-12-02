import { act, renderHook } from '@testing-library/react';
import { encodeErrorResult } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as clients from '../../clients';
import { CURATOR_VAULT_ABI, SEPOLIA_CHAIN_ID } from '../../contracts';
import type { WalletState } from '../../types';
import { useTxFlow } from '../useTxFlow';

function makeWallet(overrides?: Partial<WalletState>): WalletState {
  return {
    address: '0x1111111111111111111111111111111111111111',
    chainId: SEPOLIA_CHAIN_ID,
    isConnected: true,
    isWrongNetwork: false,
    isConnecting: false,
    isSwitching: false,
    providers: [],
    error: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    switchToSepolia: vi.fn(),
    ...overrides,
  };
}

describe('useTxFlow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks execution when wallet is disconnected or on wrong network', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const run = vi.fn();

    const { result: disconnectedHook } = renderHook(() =>
      useTxFlow({ wallet: makeWallet({ isConnected: false, address: undefined }), refetch }),
    );

    let ok = true;
    await act(async () => {
      ok = await disconnectedHook.current.executeTx({ label: 'Deposit', run });
    });
    expect(ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(disconnectedHook.current.toasts[0]?.kind).toBe('error');
    expect(disconnectedHook.current.toasts[0]?.title).toMatch(/Not Connected/i);

    const { result: wrongNetHook } = renderHook(() =>
      useTxFlow({
        wallet: makeWallet({ chainId: 1, isWrongNetwork: true }),
        refetch,
      }),
    );

    await act(async () => {
      ok = await wrongNetHook.current.executeTx({ label: 'Swap', run });
    });
    expect(ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(wrongNetHook.current.toasts[0]?.title).toMatch(/Wrong Network/i);
  });

  it('decodes simulateContract pre-flight failures via errorDecoder and skips refetch', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const revertHex = encodeErrorResult({
      abi: CURATOR_VAULT_ABI,
      errorName: 'SlippageExceeded',
    });

    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: vi.fn(),
    } as never);
    vi.spyOn(clients.publicClient, 'simulateContract').mockRejectedValue({
      data: revertHex,
    });

    const { result } = renderHook(() => useTxFlow({ wallet: makeWallet(), refetch }));

    let ok = true;
    await act(async () => {
      ok = await result.current.executeTx({
        label: 'Vault Deposit',
        steps: [
          { id: 'approve', label: 'Approve cUSD' },
          { id: 'deposit', label: 'Deposit' },
        ],
        run: async ({ publicClient, setStep }) => {
          setStep('approve', 'completed');
          setStep('deposit', 'active');
          await publicClient.simulateContract({
            address: '0x260489AfE003051b366a4AE2783b216E341165A3',
            abi: CURATOR_VAULT_ABI,
            functionName: 'deposit',
            args: [1n, 1n, 0n, 0n, '0x1111111111111111111111111111111111111111'],
          });
          return '0x1111111111111111111111111111111111111111111111111111111111111111';
        },
      });
    });

    expect(ok).toBe(false);
    expect(refetch).not.toHaveBeenCalled();
    expect(result.current.txs[0]?.status).toBe('failed');
    expect(result.current.txs[0]?.error?.code).toBe('SlippageExceeded');
    expect(result.current.txs[0]?.steps[0]?.status).toBe('completed');
    expect(result.current.txs[0]?.steps[1]?.status).toBe('failed');
    expect(result.current.toasts[0]?.kind).toBe('error');
    expect(result.current.toasts[0]?.title).toMatch(/Slippage/i);
  });

  it('tracks multi-step approve + execute, waits for receipt, emits toast, and calls refetch()', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const approveHash =
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
    const depositHash =
      '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

    const writeContractMock = vi
      .fn()
      .mockResolvedValueOnce(approveHash)
      .mockResolvedValueOnce(depositHash);

    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: writeContractMock,
    } as never);
    vi.spyOn(clients.publicClient, 'simulateContract').mockResolvedValue({
      request: { address: '0x260489AfE003051b366a4AE2783b216E341165A3' },
    } as never);
    const waitSpy = vi
      .spyOn(clients.publicClient, 'waitForTransactionReceipt')
      .mockResolvedValue({ status: 'success', blockNumber: 7_000_500n } as never);

    const { result } = renderHook(() => useTxFlow({ wallet: makeWallet(), refetch }));

    let ok = false;
    await act(async () => {
      ok = await result.current.executeTx({
        label: 'Deposit into CuratorVault',
        steps: [
          { id: 'approve', label: 'Approve cUSD' },
          { id: 'deposit', label: 'Deposit' },
        ],
        run: async ({ publicClient, walletClient, account, setStep }) => {
          setStep('approve', 'active');
          const { request: appReq } = await publicClient.simulateContract({
            address: '0x26597cA8C3EdDD47E9c2CbCf5044458D6308ec85',
            abi: CURATOR_VAULT_ABI,
            functionName: 'approve',
            args: ['0x260489AfE003051b366a4AE2783b216E341165A3', 100n],
            account,
          });
          const h1 = await walletClient.writeContract(appReq);
          await publicClient.waitForTransactionReceipt({ hash: h1 });
          setStep('approve', 'completed', h1);

          setStep('deposit', 'active');
          const { request: depReq } = await publicClient.simulateContract({
            address: '0x260489AfE003051b366a4AE2783b216E341165A3',
            abi: CURATOR_VAULT_ABI,
            functionName: 'deposit',
            args: [100n, 100n, 99n, 99n, account],
            account,
          });
          const h2 = await walletClient.writeContract(depReq);
          return h2;
        },
      });
    });

    expect(ok).toBe(true);
    expect(waitSpy).toHaveBeenCalledTimes(2);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(result.current.txs[0]?.status).toBe('confirmed');
    expect(result.current.txs[0]?.hash).toBe(depositHash);
    expect(result.current.txs[0]?.blockNumber).toBe(7_000_500n);
    expect(result.current.txs[0]?.steps.every((s) => s.status === 'completed')).toBe(true);
    expect(result.current.toasts[0]?.kind).toBe('success');
    expect(result.current.toasts[0]?.txHash).toBe(depositHash);

    act(() => {
      result.current.dismissToast(result.current.toasts[0]!.id);
    });
    expect(result.current.toasts).toHaveLength(0);

    act(() => {
      result.current.clearTxs();
    });
    expect(result.current.txs).toHaveLength(0);
  });

  it('rejects concurrent executeTx calls while a transaction is already in flight', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const txHash =
      '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' as const;

    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: vi.fn(),
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 7_000_600n,
    } as never);

    let resolveFirstRun!: (hash: `0x${string}`) => void;
    const firstRun = vi.fn(
      () =>
        new Promise<`0x${string}`>((resolve) => {
          resolveFirstRun = resolve;
        }),
    );
    const secondRun = vi.fn();

    const { result } = renderHook(() => useTxFlow({ wallet: makeWallet(), refetch }));

    let firstPromise!: Promise<boolean>;
    let secondResult = true;
    await act(async () => {
      firstPromise = result.current.executeTx({ label: 'First Tx', run: firstRun });
      secondResult = await result.current.executeTx({ label: 'Duplicate Tx', run: secondRun });
    });

    expect(secondResult).toBe(false);
    expect(secondRun).not.toHaveBeenCalled();
    expect(firstRun).toHaveBeenCalledTimes(1);
    expect(result.current.isBusy).toBe(true);

    let firstResult = false;
    await act(async () => {
      resolveFirstRun(txHash);
      firstResult = await firstPromise;
    });

    expect(firstResult).toBe(true);
    expect(result.current.isBusy).toBe(false);
    expect(result.current.txs).toHaveLength(1);
    expect(result.current.txs[0]?.label).toBe('First Tx');
  });
});
