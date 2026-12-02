import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACTS, SEPOLIA_CHAIN_ID, ZERO_ADDRESS } from '../../../contracts';
import type { ProtocolState, TxFlowInput, TxFlowState, WalletState } from '../../../types';
import { CuratorFeature } from '../index';

const CURATOR_ADDR = '0x1111111111111111111111111111111111111111' as const;
const PENDING_ADDR = '0x2222222222222222222222222222222222222222' as const;
const VIEWER_ADDR = '0x3333333333333333333333333333333333333333' as const;
const RECIPIENT_ADDR = '0x4444444444444444444444444444444444444444' as const;

function makeWallet(overrides: Partial<WalletState> = {}): WalletState {
  return {
    address: CURATOR_ADDR,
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
    lastUpdatedBlock: 7_450_120n,
    lastUpdatedAt: 1_700_000_000_000,
    pool: {
      sqrtPriceX96: 79228162514264337593543950336n,
      tick: 0,
      lpFee: 3000,
      poolLiquidity: 500_000_000_000_000_000_000n,
      protocolFee: 0,
      feeGrowthGlobal0X128: 0n,
      feeGrowthGlobal1X128: 0n,
    },
    vault: {
      totalSupply: 50n * 10n ** 18n,
      total0: 2500n * 10n ** 18n,
      total1: 125n * 10n ** 16n,
      idle0: 250n * 10n ** 18n,
      idle1: 125n * 10n ** 15n,
      tickLower: -600,
      tickUpper: 600,
      activeLiquidity: 250_000_000_000_000_000_000n,
      curator: CURATOR_ADDR,
      pendingCurator: ZERO_ADDRESS,
      owner: '0x5555555555555555555555555555555555555555',
      symbol0: 'cUSD',
      symbol1: 'cETH',
    },
    hook: {
      owner: '0x5555555555555555555555555555555555555555',
      curator: CURATOR_ADDR,
      hookFeeBps: 20,
      curatorShareBps: 5000,
      isVaultInRange: true,
      claimableVaultFees0: 12n * 10n ** 18n,
      claimableVaultFees1: 8n * 10n ** 15n,
      claimableCuratorFees0: 6n * 10n ** 18n,
      claimableCuratorFees1: 4n * 10n ** 15n,
      registeredVault: CONTRACTS.curatorVault,
    },
    user: {
      address: CURATOR_ADDR,
      chainId: SEPOLIA_CHAIN_ID,
      ethBalance: 2n * 10n ** 18n,
      bal0: 1000n * 10n ** 18n,
      bal1: 5n * 10n ** 18n,
      shares: 10n * 10n ** 18n,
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

describe('CuratorFeature', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows read-only viewer lock for non-curator wallets and desync banner when vault vs hook curator differ', () => {
    const base = makeProtocolState();
    render(
      <CuratorFeature
        state={{
          ...base,
          hook: { ...base.hook, curator: PENDING_ADDR },
        }}
        wallet={makeWallet({ address: VIEWER_ADDR })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const panel = screen.getByTestId('feature-curator');
    expect(panel).toHaveTextContent(/Read-Only Inspection/i);
    expect(screen.getByTestId('curator-viewer-banner')).toBeInTheDocument();
    expect(screen.getByTestId('curator-desync-banner')).toHaveTextContent(/Desync/i);
    expect(within(panel).getByRole('button', { name: /Rebalance/i })).toBeDisabled();
    expect(within(panel).getByRole('button', { name: /Compound/i })).toBeDisabled();
  });

  it('enables Initialize Position only when activeLiquidity === 0n and executes Rebalance via ConfirmModal', () => {
    const executeTx = vi.fn().mockResolvedValue(true);
    const base = makeProtocolState();

    const { rerender } = render(
      <CuratorFeature
        state={{
          ...base,
          vault: { ...base.vault, activeLiquidity: 0n },
        }}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const initBtn = screen.getByRole('button', { name: /Initialize Position/i });
    expect(initBtn).toBeEnabled();
    expect(screen.getByRole('button', { name: /Rebalance/i })).toBeDisabled();

    fireEvent.click(initBtn);
    expect(executeTx).toHaveBeenCalledTimes(1);
    expect((executeTx.mock.calls[0]?.[0] as TxFlowInput).label).toBe('Initialize Position');

    // Rerender with activeLiquidity > 0n: Initialize disabled, Rebalance opens ConfirmModal
    rerender(
      <CuratorFeature
        state={base}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByRole('button', { name: /Initialize Position/i })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Lower Tick/i), { target: { value: '-1200' } });
    fireEvent.change(screen.getByLabelText(/Upper Tick/i), { target: { value: '1200' } });

    fireEvent.click(screen.getByRole('button', { name: /Rebalance/i }));
    const modal = screen.getByTestId('confirm-modal');
    expect(modal).toHaveTextContent('[-1200, 1200)');

    fireEvent.click(screen.getByTestId('confirm-modal-submit'));
    expect(executeTx).toHaveBeenCalledTimes(2);
    expect((executeTx.mock.calls[1]?.[0] as TxFlowInput).label).toBe('Rebalance Position');
  });

  it('validates tick spacing, recipient address, and two-step curator handover controls', () => {
    const executeTx = vi.fn().mockResolvedValue(true);
    const base = makeProtocolState();

    const { rerender } = render(
      <CuratorFeature
        state={{
          ...base,
          vault: { ...base.vault, pendingCurator: PENDING_ADDR },
        }}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Unaligned tick blocks Rebalance
    fireEvent.change(screen.getByLabelText(/Lower Tick/i), { target: { value: '-605' } });
    expect(screen.getByText(/multiples of tick spacing/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rebalance/i })).toBeDisabled();

    // Zero recipient blocks Claim Curator Fees; valid recipient enables it
    fireEvent.change(screen.getByLabelText(/Claim Recipient/i), {
      target: { value: ZERO_ADDRESS },
    });
    expect(screen.getByRole('button', { name: /Claim Curator Fees/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Claim Recipient/i), {
      target: { value: RECIPIENT_ADDR },
    });
    const claimBtn = screen.getByRole('button', { name: /Claim Curator Fees/i });
    expect(claimBtn).toBeEnabled();
    fireEvent.click(claimBtn);
    expect(executeTx).toHaveBeenCalledTimes(1);

    // Active curator cannot accept; pending curator can accept
    expect(screen.getByRole('button', { name: /Accept Curator/i })).toBeDisabled();

    rerender(
      <CuratorFeature
        state={{
          ...base,
          vault: { ...base.vault, pendingCurator: PENDING_ADDR },
        }}
        wallet={makeWallet({ address: PENDING_ADDR })}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const acceptBtn = screen.getByRole('button', { name: /Accept Curator/i });
    expect(acceptBtn).toBeEnabled();
    fireEvent.click(acceptBtn);
    expect(executeTx).toHaveBeenCalledTimes(2);
  });
});
