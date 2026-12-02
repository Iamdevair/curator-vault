import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clients from '../../../clients';
import {
  CONTRACTS,
  ERC20_MINTABLE_ABI,
  POOL_KEY,
  SEPOLIA_CHAIN_ID,
  V4_SWAP_ROUTER_ABI,
  ZERO_ADDRESS,
} from '../../../contracts';
import { useTxFlow } from '../../../hooks/useTxFlow';
import { getSqrtPriceAtTick } from '../../../lib/v4Math';
import type { ProtocolState, TxFlowState, WalletState } from '../../../types';
import { SwapFeature } from '../index';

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
      shares: 0n,
      allowanceVault0: 0n,
      allowanceVault1: 0n,
      allowanceRouter0: 0n,
      allowanceRouter1: 1_000n * 10n ** 18n,
      permit2Allowance0: 0n,
      permit2Allowance1: 0n,
      posmAllowance0: 0n,
      posmAllowance1: 0n,
    },
    events: [],
    ...overrides,
  };
}

describe('SwapFeature', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces wallet/network guards, zero-balance Faucet CTA, and in-range vs out-of-range hook fee display', () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const switchToSepolia = vi.fn().mockResolvedValue(undefined);
    const onNavigateTab = vi.fn();

    const { rerender } = render(
      <SwapFeature
        state={makeProtocolState()}
        wallet={makeWallet({ isConnected: false, address: undefined, connect })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByTestId('swap-submit-btn'));
    expect(connect).toHaveBeenCalledTimes(1);

    rerender(
      <SwapFeature
        state={makeProtocolState()}
        wallet={makeWallet({ chainId: 1, isWrongNetwork: true, switchToSepolia })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    fireEvent.click(screen.getByTestId('swap-submit-btn'));
    expect(switchToSepolia).toHaveBeenCalledTimes(1);

    // In-range hook fee vs Out-of-range 0% hook fee notice + zero balance Faucet CTA
    const base = makeProtocolState();
    rerender(
      <SwapFeature
        state={base}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByTestId('swap-quote-summary')).toHaveTextContent('Single-range spot estimate');
    expect(screen.getByTestId('swap-hook-fee-row')).toHaveTextContent('0.20% on cETH');

    rerender(
      <SwapFeature
        state={makeProtocolState({
          hook: { ...base.hook, isVaultInRange: false },
          user: { ...base.user, bal0: 0n },
        })}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
        onNavigateTab={onNavigateTab}
      />,
    );
    expect(screen.getByTestId('swap-hook-fee-row')).toHaveTextContent('0% hook fee (vault out of range)');
    fireEvent.click(screen.getByTestId('swap-goto-faucet-btn'));
    expect(onNavigateTab).toHaveBeenCalledWith('faucet');
  });

  it('disallows 0% slippage and validates custom receiver address in Settings popover', () => {
    render(
      <SwapFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.change(screen.getByTestId('swap-input-amount'), { target: { value: '10' } });
    expect(screen.getByTestId('swap-submit-btn')).toBeEnabled();

    fireEvent.click(screen.getByTestId('swap-settings-btn'));
    expect(screen.getByTestId('swap-settings-panel')).toBeInTheDocument();

    // Disallow 0 bps
    fireEvent.change(screen.getByTestId('swap-slippage-input'), { target: { value: '0' } });
    expect(screen.getByTestId('swap-slippage-error')).toBeInTheDocument();
    expect(screen.getByTestId('swap-submit-btn')).toBeDisabled();

    // Restore preset 0.5%
    fireEvent.click(screen.getByTestId('swap-slippage-preset-50'));
    expect(screen.getByTestId('swap-submit-btn')).toBeEnabled();

    // Invalid custom receiver disables submit
    fireEvent.click(screen.getByTestId('swap-custom-receiver-toggle'));
    fireEvent.change(screen.getByTestId('swap-receiver-input'), { target: { value: '0xbad' } });
    expect(screen.getByTestId('swap-receiver-error')).toBeInTheDocument();
    expect(screen.getByTestId('swap-submit-btn')).toBeDisabled();
  });

  it('executes Exact-In (Approve -> swapExactTokensForTokens with amountOutMin > 0n) and Exact-Out (swapTokensForExactTokens) via useTxFlow', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const wallet = makeWallet();
    const state = makeProtocolState();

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
      blockNumber: 7_123_700n,
    } as never);

    const { result: txFlowHook } = renderHook(() => useTxFlow({ wallet, refetch }));

    render(
      <SwapFeature
        state={state}
        wallet={wallet}
        txFlow={txFlowHook.current}
        refetch={refetch}
      />,
    );

    // Exact-In cUSD -> cETH (requires direct ERC-20 approve to CONTRACTS.swapRouter)
    fireEvent.click(screen.getByTestId('swap-fill-25%'));
    expect(screen.getByTestId('swap-step-list')).toHaveTextContent('Approve cUSD directly to V4SwapRouter');

    await act(async () => {
      fireEvent.click(screen.getByTestId('swap-submit-btn'));
    });

    expect(simSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        address: CONTRACTS.token0,
        abi: ERC20_MINTABLE_ABI,
        functionName: 'approve',
        args: [CONTRACTS.swapRouter, 250n * 10n ** 18n],
      }),
    );

    const secondCallArgs = simSpy.mock.calls[1]?.[0] as unknown as {
      address: string;
      abi: unknown;
      functionName: string;
      args: [bigint, bigint, boolean, typeof POOL_KEY, string, string, bigint];
    };
    expect(secondCallArgs.address).toBe(CONTRACTS.swapRouter);
    expect(secondCallArgs.abi).toBe(V4_SWAP_ROUTER_ABI);
    expect(secondCallArgs.functionName).toBe('swapExactTokensForTokens');
    expect(secondCallArgs.args[0]).toBe(250n * 10n ** 18n);
    expect(secondCallArgs.args[1]).toBeGreaterThan(0n); // amountOutMin > 0n
    expect(secondCallArgs.args[2]).toBe(true); // zeroForOne
    expect(secondCallArgs.args[3]).toEqual(POOL_KEY);
    expect(secondCallArgs.args[4]).toBe('0x');
    expect(secondCallArgs.args[5]).toBe(USER_ADDR);

    // Flip to cETH -> cUSD (allowanceRouter1 is already 1000e18), switch to Exact Out + custom receiver
    fireEvent.click(screen.getByTestId('swap-flip-btn'));
    fireEvent.click(screen.getByTestId('swap-mode-exact-out'));
    fireEvent.click(screen.getByTestId('swap-settings-btn'));
    fireEvent.click(screen.getByTestId('swap-custom-receiver-toggle'));
    fireEvent.change(screen.getByTestId('swap-receiver-input'), {
      target: { value: OTHER_ADDR },
    });
    fireEvent.change(screen.getByTestId('swap-output-amount'), { target: { value: '50' } });

    await act(async () => {
      fireEvent.click(screen.getByTestId('swap-submit-btn'));
    });

    const thirdCallArgs = simSpy.mock.calls[2]?.[0] as unknown as {
      functionName: string;
      args: [bigint, bigint, boolean, typeof POOL_KEY, string, string, bigint];
    };
    expect(thirdCallArgs.functionName).toBe('swapTokensForExactTokens');
    expect(thirdCallArgs.args[0]).toBe(50n * 10n ** 18n);
    expect(thirdCallArgs.args[1]).toBeGreaterThan(50n * 10n ** 18n); // amountInMax
    expect(thirdCallArgs.args[2]).toBe(false); // zeroForOne flipped
    expect(thirdCallArgs.args[5]).toBe(OTHER_ADDR);
  });

  it('calls refetch() if approval confirms before subsequent swap error', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const wallet = makeWallet();
    const state = makeProtocolState();

    vi.spyOn(clients.publicClient, 'simulateContract')
      .mockImplementationOnce((async (params: unknown) => ({ request: params })) as never)
      .mockRejectedValueOnce(new Error('Swap simulation failed'));
    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: vi
        .fn()
        .mockResolvedValueOnce('0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'),
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 7_123_701n,
    } as never);

    const { result: txFlowHook } = renderHook(() => useTxFlow({ wallet, refetch }));

    render(
      <SwapFeature
        state={state}
        wallet={wallet}
        txFlow={txFlowHook.current}
        refetch={refetch}
      />,
    );

    fireEvent.change(screen.getByTestId('swap-input-amount'), { target: { value: '10' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('swap-submit-btn'));
    });

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('surfaces collapsed Settings validation errors in a role="alert" banner with reopen button and supports ArrowLeft/ArrowRight tablist navigation', () => {
    render(
      <SwapFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.change(screen.getByTestId('swap-input-amount'), { target: { value: '10' } });
    expect(screen.getByTestId('swap-submit-btn')).toBeEnabled();

    // Open settings, enter invalid custom receiver + invalid deadline, then collapse Settings
    fireEvent.click(screen.getByTestId('swap-settings-btn'));
    fireEvent.change(screen.getByTestId('swap-deadline-input'), { target: { value: '0' } });
    fireEvent.click(screen.getByTestId('swap-custom-receiver-toggle'));
    fireEvent.change(screen.getByTestId('swap-receiver-input'), {
      target: { value: 'not-an-address' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.queryByTestId('swap-settings-panel')).not.toBeInTheDocument();
    const collapsedAlert = screen.getByTestId('swap-collapsed-settings-error');
    expect(collapsedAlert).toHaveAttribute('role', 'alert');
    expect(collapsedAlert).toHaveTextContent(/Deadline must be a whole number/i);
    expect(collapsedAlert).toHaveTextContent(/valid Ethereum address/i);
    expect(screen.getByTestId('swap-submit-btn')).toBeDisabled();

    // Reopen Settings via banner action button
    fireEvent.click(screen.getByTestId('swap-reopen-settings-btn'));
    expect(screen.getByTestId('swap-settings-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('swap-collapsed-settings-error')).not.toBeInTheDocument();

    // Roving ArrowRight / ArrowLeft keyboard navigation on Swap mode tablist
    const exactInTab = screen.getByTestId('swap-mode-exact-in');
    const exactOutTab = screen.getByTestId('swap-mode-exact-out');
    expect(exactInTab).toHaveAttribute('aria-controls', 'swap-tabpanel-exact-in');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'swap-tab-exact-in');

    exactInTab.focus();
    fireEvent.keyDown(exactInTab, { key: 'ArrowRight' });
    expect(exactOutTab).toHaveAttribute('aria-selected', 'true');
    expect(exactOutTab).toHaveAttribute('tabIndex', '0');
    expect(exactOutTab).toHaveAttribute('aria-controls', 'swap-tabpanel-exact-out');
    expect(exactInTab).toHaveAttribute('tabIndex', '-1');
    expect(document.activeElement).toBe(exactOutTab);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'swap-tab-exact-out');

    fireEvent.keyDown(exactOutTab, { key: 'ArrowLeft' });
    expect(exactInTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(exactInTab);
  });
});
