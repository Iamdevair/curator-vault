import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clients from '../../../clients';
import {
  CONTRACTS,
  CURATOR_VAULT_ABI,
  ERC20_MINTABLE_ABI,
  SEPOLIA_CHAIN_ID,
  ZERO_ADDRESS,
} from '../../../contracts';
import { useTxFlow } from '../../../hooks/useTxFlow';
import {
  MAX_UINT256,
  applySlippageMin,
  computeVaultDepositPreview,
  getSqrtPriceAtTick,
} from '../../../lib/v4Math';
import { parseUnits } from 'viem';
import type { ProtocolState, TxFlowState, WalletState } from '../../../types';
import { VaultFeature, solveAutoSyncAmount0, solveAutoSyncAmount1 } from '../index';

const USER_ADDR = '0x1111111111111111111111111111111111111111' as const;
const OTHER_ADDR = '0x2222222222222222222222222222222222222222' as const;

function makeWallet(overrides: Partial<WalletState> = {}): WalletState {
  return {
    address: USER_ADDR,
    chainId: SEPOLIA_CHAIN_ID,
    isConnected: true,
    isWrongNetwork: false,
    isConnecting: false,
    isSwitching: false,
    providers: [],
    error: null,
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
    switchToSepolia: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeTxFlow(overrides: Partial<TxFlowState> = {}): TxFlowState {
  return {
    txs: [],
    toasts: [],
    isBusy: false,
    activeTxId: null,
    executeTx: vi.fn().mockResolvedValue(true),
    dismissToast: vi.fn(),
    clearTxs: vi.fn(),
    ...overrides,
  };
}

function makeProtocolState(overrides: Partial<ProtocolState> = {}): ProtocolState {
  return {
    loading: false,
    rpcError: null,
    lastUpdatedBlock: 7_123_456n,
    lastUpdatedAt: 1_700_000_000_000,
    pool: {
      sqrtPriceX96: getSqrtPriceAtTick(0),
      tick: 0,
      lpFee: 3000,
      poolLiquidity: 50_000n * 10n ** 18n,
      protocolFee: 0,
      feeGrowthGlobal0X128: 0n,
      feeGrowthGlobal1X128: 0n,
    },
    vault: {
      totalSupply: 1_000n * 10n ** 18n,
      total0: 500n * 10n ** 18n,
      total1: 500n * 10n ** 18n,
      idle0: 10n * 10n ** 18n,
      idle1: 10n * 10n ** 18n,
      tickLower: -600,
      tickUpper: 600,
      activeLiquidity: 10_000n * 10n ** 18n,
      curator: USER_ADDR,
      pendingCurator: ZERO_ADDRESS,
      owner: USER_ADDR,
      symbol0: 'cUSD',
      symbol1: 'cETH',
    },
    hook: {
      owner: USER_ADDR,
      hookFeeBps: 20,
      curatorShareBps: 5000,
      isVaultInRange: true,
      claimableVaultFees0: 0n,
      claimableVaultFees1: 0n,
      claimableCuratorFees0: 0n,
      claimableCuratorFees1: 0n,
      registeredVault: CONTRACTS.curatorVault,
    },
    user: {
      address: USER_ADDR,
      chainId: SEPOLIA_CHAIN_ID,
      ethBalance: 10n ** 18n,
      bal0: 1_000n * 10n ** 18n,
      bal1: 1_000n * 10n ** 18n,
      shares: 100n * 10n ** 18n,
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
    ...overrides,
  };
}

describe('VaultFeature', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('guards disconnected & wrong-network states and navigates to Faucet on zero balance', () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const switchToSepolia = vi.fn().mockResolvedValue(undefined);
    const onNavigateTab = vi.fn();

    const { rerender } = render(
      <VaultFeature
        state={makeProtocolState()}
        wallet={makeWallet({ isConnected: false, address: undefined, connect })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByTestId('vault-deposit-submit-btn'));
    expect(connect).toHaveBeenCalledTimes(1);

    rerender(
      <VaultFeature
        state={makeProtocolState()}
        wallet={makeWallet({ chainId: 1, isWrongNetwork: true, switchToSepolia })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    fireEvent.click(screen.getByTestId('vault-deposit-submit-btn'));
    expect(switchToSepolia).toHaveBeenCalledTimes(1);

    const zeroBalState = makeProtocolState({
      user: { ...makeProtocolState().user, bal0: 0n, bal1: 0n },
    });
    rerender(
      <VaultFeature
        state={zeroBalState}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
        onNavigateTab={onNavigateTab}
      />,
    );

    expect(screen.getByTestId('vault-zero-balance-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('vault-goto-faucet-btn'));
    expect(onNavigateTab).toHaveBeenCalledWith('faucet');
  });

  it('auto-syncs proportional ratio in Branch 3, supports manual override excess disclosure, and renders crystallization note', () => {
    render(
      <VaultFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByTestId('vault-crystallization-note')).toBeInTheDocument();

    // Typing cUSD auto-syncs cETH when auto-sync is ON
    fireEvent.change(screen.getByTestId('vault-deposit-amount0'), {
      target: { value: '10' },
    });
    const synced1 = (screen.getByTestId('vault-deposit-amount1') as HTMLInputElement).value;
    expect(Number(synced1)).toBeGreaterThan(0);
    expect(screen.getByTestId('vault-expected-shares')).not.toHaveTextContent('0 cvLP');

    // Toggle manual override OFF and enter excess cUSD -> shows excess refund disclosure
    fireEvent.click(screen.getByTestId('vault-auto-sync-toggle'));
    fireEvent.change(screen.getByTestId('vault-deposit-amount0'), {
      target: { value: '100' },
    });
    expect(screen.getByTestId('vault-excess-disclosure')).toHaveTextContent(/will not be pulled/i);
  });

  it('handles Branch 1 (MINIMUM_LIQUIDITY) and Branch 2 (idle-only ceil, zero-idle guard, single-sided)', () => {
    // Branch 1
    const base = makeProtocolState();
    const branch1State = makeProtocolState({
      vault: {
        ...base.vault,
        totalSupply: 0n,
        activeLiquidity: 0n,
        idle0: 0n,
        idle1: 0n,
      },
    });
    const { rerender } = render(
      <VaultFeature
        state={branch1State}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByTestId('vault-branch1-disclosure')).toHaveTextContent('MINIMUM_LIQUIDITY = 1,000');

    // Tiny deposit <= 1000 wei triggers Branch 1 guard
    fireEvent.change(screen.getByTestId('vault-deposit-amount0'), {
      target: { value: '0.0000000000000005' },
    });
    fireEvent.change(screen.getByTestId('vault-deposit-amount1'), {
      target: { value: '0.0000000000000005' },
    });
    expect(screen.getByTestId('vault-branch1-error')).toHaveTextContent('MINIMUM_LIQUIDITY');
    expect(screen.getByTestId('vault-deposit-submit-btn')).toBeDisabled();

    // Branch 2 zero idle guard
    const branch2ZeroIdle = makeProtocolState({
      vault: {
        ...base.vault,
        totalSupply: 100n * 10n ** 18n,
        activeLiquidity: 0n,
        idle0: 0n,
        idle1: 0n,
      },
    });
    rerender(
      <VaultFeature
        state={branch2ZeroIdle}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByTestId('vault-branch2-disclosure')).toHaveTextContent('Math.Rounding.Ceil');
    expect(screen.getByTestId('vault-branch2-empty-guard')).toBeInTheDocument();
    expect(screen.getByTestId('vault-deposit-submit-btn')).toBeDisabled();

    // Branch 3 single-sided (spot tick above tickUpper -> only token1 needed)
    const singleSidedState = makeProtocolState({
      pool: {
        ...base.pool,
        tick: 1200,
        sqrtPriceX96: getSqrtPriceAtTick(1200),
      },
      vault: {
        ...base.vault,
        idle0: 0n,
        idle1: 5n * 10n ** 18n,
        tickLower: -600,
        tickUpper: 600,
      },
    });
    rerender(
      <VaultFeature
        state={singleSidedState}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByTestId('vault-single-sided-disclosure')).toHaveTextContent('cETH');
    fireEvent.change(screen.getByTestId('vault-deposit-amount0'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('vault-deposit-amount1'), { target: { value: '10' } });
    expect(screen.getByTestId('vault-deposit-submit-btn')).toBeEnabled();
  });

  it('executes multi-step Approve cUSD -> Approve cETH -> Deposit and triggers refetch on partial approval failure', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const wallet = makeWallet();
    const state = makeProtocolState({
      user: {
        ...makeProtocolState().user,
        allowanceVault0: 0n,
        allowanceVault1: 0n,
      },
    });

    const simSpy = vi.spyOn(clients.publicClient, 'simulateContract').mockImplementation(
      (async (params: unknown) => ({ request: params })) as never,
    );
    const writeMock = vi
      .fn()
      .mockResolvedValueOnce('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
      .mockResolvedValueOnce('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
      .mockResolvedValueOnce('0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc');
    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: writeMock,
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 7_123_500n,
    } as never);

    const { result: txFlowHook } = renderHook(() => useTxFlow({ wallet, refetch }));

    render(
      <VaultFeature
        state={state}
        wallet={wallet}
        txFlow={txFlowHook.current}
        refetch={refetch}
      />,
    );

    // Fill 50% cUSD (auto-syncs cETH) & use Unlimited approval & custom receiver
    fireEvent.click(screen.getByTestId('vault-approval-unlimited'));
    fireEvent.click(screen.getByTestId('vault-fill0-50%'));
    fireEvent.click(screen.getByTestId('vault-deposit-receiver-toggle'));
    fireEvent.change(screen.getByTestId('vault-deposit-receiver-input'), {
      target: { value: OTHER_ADDR },
    });

    expect(screen.getByTestId('vault-deposit-steps')).toHaveTextContent('Approve cUSD');
    expect(screen.getByTestId('vault-deposit-steps')).toHaveTextContent('Approve cETH');

    await act(async () => {
      fireEvent.click(screen.getByTestId('vault-deposit-submit-btn'));
    });

    expect(simSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        address: CONTRACTS.token0,
        abi: ERC20_MINTABLE_ABI,
        functionName: 'approve',
        args: [CONTRACTS.curatorVault, MAX_UINT256],
      }),
    );
    expect(simSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        address: CONTRACTS.token1,
        abi: ERC20_MINTABLE_ABI,
        functionName: 'approve',
        args: [CONTRACTS.curatorVault, MAX_UINT256],
      }),
    );
    const syncedPreview = computeVaultDepositPreview(500n * 10n ** 18n, MAX_UINT256, state);
    const finalPreview = computeVaultDepositPreview(
      500n * 10n ** 18n,
      syncedPreview.amount1Used,
      state,
    );
    expect(simSpy).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        address: CONTRACTS.curatorVault,
        abi: CURATOR_VAULT_ABI,
        functionName: 'deposit',
        args: [
          500n * 10n ** 18n,
          syncedPreview.amount1Used,
          applySlippageMin(finalPreview.amount0Used, 50),
          applySlippageMin(finalPreview.amount1Used, 50),
          OTHER_ADDR,
        ],
      }),
    );
    expect(refetch).toHaveBeenCalledTimes(1);

    // Partial failure test: approve0 succeeds, deposit simulation rejects -> refetch still called!
    vi.clearAllMocks();
    vi.spyOn(clients.publicClient, 'simulateContract')
      .mockImplementationOnce((async (params: unknown) => ({ request: params })) as never)
      .mockImplementationOnce((async (params: unknown) => ({ request: params })) as never)
      .mockRejectedValueOnce(new Error('User rejected'));
    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: vi
        .fn()
        .mockResolvedValueOnce('0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd')
        .mockResolvedValueOnce('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'),
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 7_123_501n,
    } as never);

    await act(async () => {
      fireEvent.click(screen.getByTestId('vault-deposit-submit-btn'));
    });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('supports permissionless Withdraw (even Out of Range / no curator), tiny-share warning, and cvLP transfer/approve', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const wallet = makeWallet();
    const outOfRangeNoCurator = makeProtocolState({
      pool: { ...makeProtocolState().pool, tick: 2400, sqrtPriceX96: getSqrtPriceAtTick(2400) },
      vault: {
        ...makeProtocolState().vault,
        curator: ZERO_ADDRESS,
        idle0: 0n,
        idle1: 0n,
      },
      hook: { ...makeProtocolState().hook, isVaultInRange: false },
    });

    const simSpy = vi.spyOn(clients.publicClient, 'simulateContract').mockImplementation(
      (async (params: unknown) => ({ request: params })) as never,
    );
    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: vi
        .fn()
        .mockResolvedValue('0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'),
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 7_123_600n,
    } as never);

    const { result: txFlowHook } = renderHook(() => useTxFlow({ wallet, refetch }));

    render(
      <VaultFeature
        state={outOfRangeNoCurator}
        wallet={wallet}
        txFlow={txFlowHook.current}
        refetch={refetch}
      />,
    );

    const withdrawTab = screen.getByTestId('vault-mode-withdraw');
    fireEvent.click(withdrawTab);
    expect(withdrawTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('vault-permissionless-assurance')).toHaveTextContent(
      /Permissionless escape hatch/i,
    );

    // Tiny dust share triggers warning
    fireEvent.change(screen.getByTestId('vault-withdraw-shares'), {
      target: { value: '0.000000000000000001' },
    });
    expect(screen.getByTestId('vault-dust-withdraw-warning')).toBeInTheDocument();

    // Fill 50% shares and execute withdraw
    fireEvent.click(screen.getByTestId('vault-withdraw-fill-50%'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('vault-withdraw-submit-btn'));
    });

    expect(simSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        address: CONTRACTS.curatorVault,
        abi: CURATOR_VAULT_ABI,
        functionName: 'withdraw',
        args: [50n * 10n ** 18n, expect.any(BigInt), expect.any(BigInt), USER_ADDR],
      }),
    );

    // Open cvLP ERC-20 transfer/approve panel and test both actions
    const panel = screen.getByTestId('cvlp-erc20-panel');
    panel.setAttribute('open', 'true');

    fireEvent.change(screen.getByTestId('cvlp-transfer-to'), { target: { value: 'bad' } });
    expect(screen.getByTestId('cvlp-transfer-btn')).toBeDisabled();

    fireEvent.change(screen.getByTestId('cvlp-transfer-to'), { target: { value: OTHER_ADDR } });
    fireEvent.change(screen.getByTestId('cvlp-transfer-amount'), { target: { value: '10' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('cvlp-transfer-btn'));
    });
    expect(simSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        address: CONTRACTS.curatorVault,
        abi: CURATOR_VAULT_ABI,
        functionName: 'transfer',
        args: [OTHER_ADDR, 10n * 10n ** 18n],
      }),
    );

    fireEvent.change(screen.getByTestId('cvlp-approve-spender'), { target: { value: OTHER_ADDR } });
    fireEvent.change(screen.getByTestId('cvlp-approve-amount'), { target: { value: '0' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('cvlp-approve-btn'));
    });
    expect(simSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        address: CONTRACTS.curatorVault,
        abi: CURATOR_VAULT_ABI,
        functionName: 'approve',
        args: [OTHER_ADDR, 0n],
      }),
    );
  });

  it('auto-syncs safely under live Sepolia idle0 > 0 across 1, 50, 100, 123.456, and Max without SlippageExceeded', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const wallet = makeWallet();
    const sepoliaState = makeProtocolState({
      pool: {
        ...makeProtocolState().pool,
        tick: -3,
        sqrtPriceX96: 79216492201273018531761729979n,
        poolLiquidity: 33837669309661010536613n,
      },
      vault: {
        ...makeProtocolState().vault,
        totalSupply: 1000000000000000000000n,
        activeLiquidity: 33837669309661010536613n,
        tickLower: -600,
        tickUpper: 600,
        idle0: 9965795915440543n,
        idle1: 0n,
      },
      user: {
        ...makeProtocolState().user,
        bal0: 100n * 10n ** 18n,
        bal1: 200n * 10n ** 18n,
        allowanceVault0: MAX_UINT256,
        allowanceVault1: MAX_UINT256,
      },
    });

    const simSpy = vi.spyOn(clients.publicClient, 'simulateContract').mockImplementation(
      (async (params: unknown) => ({ request: params })) as never,
    );
    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: vi
        .fn()
        .mockResolvedValue('0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef'),
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 12_235_430n,
    } as never);

    const { result: txFlowHook } = renderHook(() => useTxFlow({ wallet, refetch }));

    render(
      <VaultFeature
        state={sepoliaState}
        wallet={wallet}
        txFlow={txFlowHook.current}
        refetch={refetch}
      />,
    );

    const input0 = screen.getByTestId('vault-deposit-amount0') as HTMLInputElement;
    const input1 = screen.getByTestId('vault-deposit-amount1') as HTMLInputElement;

    for (const raw of ['1', '50', '100', '123.456']) {
      fireEvent.change(input0, { target: { value: raw } });
      const a0 = parseUnits(input0.value, 18);
      const a1 = parseUnits(input1.value, 18);
      const finalPreview = computeVaultDepositPreview(a0, a1, sepoliaState);
      expect(finalPreview.expectedShares).toBeGreaterThan(0n);
      expect(finalPreview.amount0Used).toBeLessThanOrEqual(a0);
      expect(finalPreview.amount1Used).toBeLessThanOrEqual(a1);
      expect(screen.queryByTestId('vault-desired-cap-error')).not.toBeInTheDocument();
    }

    // Also test Max wallet balance chip (100 cUSD) and submit calldata invariant
    fireEvent.click(screen.getByTestId('vault-fill0-max'));
    const maxA0 = parseUnits(input0.value, 18);
    const maxA1 = parseUnits(input1.value, 18);
    const maxPreview = computeVaultDepositPreview(maxA0, maxA1, sepoliaState);
    expect(maxA0).toBe(100n * 10n ** 18n);
    expect(maxPreview.amount0Used).toBeLessThanOrEqual(maxA0);
    expect(maxPreview.amount1Used).toBeLessThanOrEqual(maxA1);
    expect(screen.getByTestId('vault-deposit-submit-btn')).toBeEnabled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('vault-deposit-submit-btn'));
    });

    const depositCall = simSpy.mock.calls[0]?.[0] as unknown as {
      functionName: string;
      args: [bigint, bigint, bigint, bigint, string];
    };
    expect(depositCall.functionName).toBe('deposit');
    expect(maxPreview.amount0Used).toBeLessThanOrEqual(depositCall.args[0]);
    expect(maxPreview.amount1Used).toBeLessThanOrEqual(depositCall.args[1]);

    // Also verify symmetric solver when idle1 > 0
    const idle1State = makeProtocolState({
      ...sepoliaState,
      vault: { ...sepoliaState.vault, idle0: 0n, idle1: 9965795915440543n },
    });
    for (const raw of ['1', '50', '100', '123.456']) {
      const b1 = parseUnits(raw, 18);
      const b0 = solveAutoSyncAmount0(b1, idle1State);
      const revPreview = computeVaultDepositPreview(b0, b1, idle1State);
      expect(revPreview.expectedShares).toBeGreaterThan(0n);
      expect(revPreview.amount0Used).toBeLessThanOrEqual(b0);
      expect(revPreview.amount1Used).toBeLessThanOrEqual(b1);
    }
    expect(solveAutoSyncAmount1(0n, sepoliaState)).toBe(0n);
  });

  it('blocks manual override deposit when amount0Used exceeds amount0Desired with inline alert', () => {
    const sepoliaState = makeProtocolState({
      pool: {
        ...makeProtocolState().pool,
        tick: -3,
        sqrtPriceX96: 79216492201273018531761729979n,
        poolLiquidity: 33837669309661010536613n,
      },
      vault: {
        ...makeProtocolState().vault,
        totalSupply: 1000000000000000000000n,
        activeLiquidity: 33837669309661010536613n,
        tickLower: -600,
        tickUpper: 600,
        idle0: 9965795915440543n,
        idle1: 0n,
      },
    });

    render(
      <VaultFeature
        state={sepoliaState}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Disable Auto-sync and enter the exact 100 cUSD + unadjusted probe amount1 (99.007036672288753221)
    fireEvent.click(screen.getByTestId('vault-auto-sync-toggle'));
    fireEvent.change(screen.getByTestId('vault-deposit-amount0'), { target: { value: '100' } });
    fireEvent.change(screen.getByTestId('vault-deposit-amount1'), {
      target: { value: '99.007036672288753221' },
    });

    expect(screen.getByTestId('vault-desired-cap-error')).toHaveTextContent(/SlippageExceeded/i);
    expect(screen.getByTestId('vault-deposit-submit-btn')).toBeDisabled();
  });

  it('clears or zeroes stale auto-sync counterpart on 0, dust, and invalid input, and supports ArrowLeft/ArrowRight tablist navigation', () => {
    render(
      <VaultFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const input0 = screen.getByTestId('vault-deposit-amount0') as HTMLInputElement;
    const input1 = screen.getByTestId('vault-deposit-amount1') as HTMLInputElement;

    // Seed non-zero synced counterpart
    fireEvent.change(input0, { target: { value: '100' } });
    expect(Number(input1.value)).toBeGreaterThan(0);

    // Enter '0' -> counterpart becomes '0' (no stale value)
    fireEvent.change(input0, { target: { value: '0' } });
    expect(input1.value).toBe('0');

    // Re-seed and enter dust '0.000000000000000001' -> counterpart becomes '0'
    fireEvent.change(input0, { target: { value: '100' } });
    expect(Number(input1.value)).toBeGreaterThan(0);
    fireEvent.change(input0, { target: { value: '0.000000000000000001' } });
    expect(input1.value).toBe('0');

    // Re-seed and enter invalid 'abc' -> counterpart clears to ''
    fireEvent.change(input0, { target: { value: '100' } });
    fireEvent.change(input0, { target: { value: 'abc' } });
    expect(input1.value).toBe('');

    // Symmetric check on input1 -> input0
    fireEvent.change(input1, { target: { value: '50' } });
    expect(Number(input0.value)).toBeGreaterThan(0);
    fireEvent.change(input1, { target: { value: '0' } });
    expect(input0.value).toBe('0');

    // Roving ArrowRight / ArrowLeft keyboard navigation on Vault mode tablist
    const depositTab = screen.getByTestId('vault-mode-deposit');
    const withdrawTab = screen.getByTestId('vault-mode-withdraw');
    expect(depositTab).toHaveAttribute('aria-controls', 'vault-tabpanel-deposit');
    expect(screen.getByTestId('vault-deposit-panel')).toHaveAttribute('role', 'tabpanel');
    expect(screen.getByTestId('vault-deposit-panel')).toHaveAttribute(
      'aria-labelledby',
      'vault-tab-deposit',
    );

    depositTab.focus();
    fireEvent.keyDown(depositTab, { key: 'ArrowRight' });
    expect(withdrawTab).toHaveAttribute('aria-selected', 'true');
    expect(withdrawTab).toHaveAttribute('tabIndex', '0');
    expect(withdrawTab).toHaveAttribute('aria-controls', 'vault-tabpanel-withdraw');
    expect(depositTab).toHaveAttribute('tabIndex', '-1');
    expect(document.activeElement).toBe(withdrawTab);
    expect(screen.getByTestId('vault-withdraw-panel')).toHaveAttribute('role', 'tabpanel');
    expect(screen.getByTestId('vault-withdraw-panel')).toHaveAttribute(
      'aria-labelledby',
      'vault-tab-withdraw',
    );

    fireEvent.keyDown(withdrawTab, { key: 'ArrowLeft' });
    expect(depositTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(depositTab);
  });

  it('achieves near-optimal (>= 99%) auto-sync fill without SlippageExceeded when both idle0 > 0 and idle1 > 0', () => {
    const bothIdleState = makeProtocolState({
      pool: {
        ...makeProtocolState().pool,
        tick: -3,
        sqrtPriceX96: 79216492201273018531761729979n,
        poolLiquidity: 33837669309661010536613n,
      },
      vault: {
        ...makeProtocolState().vault,
        totalSupply: 1000000000000000000000n,
        activeLiquidity: 33837669309661010536613n,
        tickLower: -600,
        tickUpper: 600,
        idle0: 9965795915440543n,
        idle1: 8877665544332211n,
      },
    });

    for (const raw of ['50', '100']) {
      const a0 = parseUnits(raw, 18);
      const probe = computeVaultDepositPreview(a0, MAX_UINT256, bothIdleState);
      const solved1 = solveAutoSyncAmount1(a0, bothIdleState);
      const preview = computeVaultDepositPreview(a0, solved1, bothIdleState);

      expect(preview.expectedShares).toBeGreaterThan(0n);
      expect(preview.amount0Used).toBeLessThanOrEqual(a0);
      expect(preview.amount1Used).toBeLessThanOrEqual(solved1);
      expect(solved1 * 100n).toBeGreaterThanOrEqual(probe.amount1Used * 99n);
    }

    const a1 = parseUnits('10', 18);
    const probe0 = computeVaultDepositPreview(MAX_UINT256, a1, bothIdleState);
    const solved0 = solveAutoSyncAmount0(a1, bothIdleState);
    const preview0 = computeVaultDepositPreview(solved0, a1, bothIdleState);

    expect(preview0.expectedShares).toBeGreaterThan(0n);
    expect(preview0.amount0Used).toBeLessThanOrEqual(solved0);
    expect(preview0.amount1Used).toBeLessThanOrEqual(a1);
    expect(solved0 * 100n).toBeGreaterThanOrEqual(probe0.amount0Used * 99n);

    // Also verify end-to-end UI input sync for 100 cUSD under both idle0 > 0 && idle1 > 0
    render(
      <VaultFeature
        state={bothIdleState}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    const input0 = screen.getByTestId('vault-deposit-amount0') as HTMLInputElement;
    const input1 = screen.getByTestId('vault-deposit-amount1') as HTMLInputElement;
    fireEvent.change(input0, { target: { value: '100' } });
    const uiA0 = parseUnits(input0.value, 18);
    const uiA1 = parseUnits(input1.value, 18);
    const uiProbe = computeVaultDepositPreview(uiA0, MAX_UINT256, bothIdleState);
    const uiPreview = computeVaultDepositPreview(uiA0, uiA1, bothIdleState);
    expect(uiPreview.expectedShares).toBeGreaterThan(0n);
    expect(uiPreview.amount0Used).toBeLessThanOrEqual(uiA0);
    expect(uiPreview.amount1Used).toBeLessThanOrEqual(uiA1);
    expect(uiA1 * 100n).toBeGreaterThanOrEqual(uiProbe.amount1Used * 99n);
    expect(screen.queryByTestId('vault-desired-cap-error')).not.toBeInTheDocument();
  });

  it('achieves near-optimal (>= 99%) auto-sync fill across skewed tick range (-40000)', () => {
    const skewedState = makeProtocolState({
      pool: {
        ...makeProtocolState().pool,
        tick: -40000,
        sqrtPriceX96: getSqrtPriceAtTick(-40000),
        poolLiquidity: 33837669309661010536613n,
      },
      vault: {
        ...makeProtocolState().vault,
        totalSupply: 1000000000000000000000n,
        activeLiquidity: 33837669309661010536613n,
        tickLower: -40200,
        tickUpper: -39600,
        idle0: 9965795915440543n,
        idle1: 8877665544332211n,
      },
    });

    for (const a0 of [10n ** 12n, 100n * 10n ** 18n]) {
      const probe = computeVaultDepositPreview(a0, MAX_UINT256, skewedState);
      const solved1 = solveAutoSyncAmount1(a0, skewedState);
      const preview = computeVaultDepositPreview(a0, solved1, skewedState);

      expect(preview.expectedShares).toBeGreaterThan(0n);
      expect(preview.amount0Used).toBeLessThanOrEqual(a0);
      expect(preview.amount1Used).toBeLessThanOrEqual(solved1);
      expect(solved1 * 100n).toBeGreaterThanOrEqual(probe.amount1Used * 99n);
    }

    // Also test wider skewed range [-40600, -39400] with claimable vault fees on both sides
    const skewedWideFees = makeProtocolState({
      ...skewedState,
      vault: {
        ...skewedState.vault,
        tickLower: -40600,
        tickUpper: -39400,
      },
      hook: {
        ...skewedState.hook,
        claimableVaultFees0: 123456789012345n,
        claimableVaultFees1: 987654321098765n,
      },
    });

    for (const a0 of [10n ** 12n, 100n * 10n ** 18n]) {
      const probe = computeVaultDepositPreview(a0, MAX_UINT256, skewedWideFees);
      const solved1 = solveAutoSyncAmount1(a0, skewedWideFees);
      const preview = computeVaultDepositPreview(a0, solved1, skewedWideFees);

      expect(preview.expectedShares).toBeGreaterThan(0n);
      expect(preview.amount0Used).toBeLessThanOrEqual(a0);
      expect(preview.amount1Used).toBeLessThanOrEqual(solved1);
      expect(solved1 * 100n).toBeGreaterThanOrEqual(probe.amount1Used * 99n);
    }
  });
});
