import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACTS, SEPOLIA_CHAIN_ID, ZERO_ADDRESS } from '../../../contracts';
import type { ProtocolState, TxFlowInput, TxFlowState, WalletState } from '../../../types';
import { AdminFeature } from '../index';

const OWNER_ADDR = '0x5555555555555555555555555555555555555555' as const;
const CURATOR_ADDR = '0x1111111111111111111111111111111111111111' as const;
const NEW_CURATOR_ADDR = '0x2222222222222222222222222222222222222222' as const;
const VIEWER_ADDR = '0x3333333333333333333333333333333333333333' as const;

function makeWallet(overrides: Partial<WalletState> = {}): WalletState {
  return {
    address: OWNER_ADDR,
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
      owner: OWNER_ADDR,
      symbol0: 'cUSD',
      symbol1: 'cETH',
    },
    hook: {
      owner: OWNER_ADDR,
      curator: CURATOR_ADDR,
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
      address: OWNER_ADDR,
      chainId: SEPOLIA_CHAIN_ID,
      ethBalance: 3n * 10n ** 18n,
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
    ...overrides,
  };
}

describe('AdminFeature', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('disables governance writes for non-owners and marks Register Vault immutable when registered', () => {
    render(
      <AdminFeature
        state={makeProtocolState()}
        wallet={makeWallet({ address: VIEWER_ADDR })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const panel = screen.getByTestId('feature-admin');
    expect(panel).toHaveTextContent(/Read-Only/i);
    expect(panel).toHaveTextContent(/Immutable/i);
    expect(within(panel).getByRole('button', { name: /Update Fee Config/i })).toBeDisabled();
    expect(within(panel).getByRole('button', { name: /Override Curator/i })).toBeDisabled();
    expect(within(panel).getByRole('button', { name: /Register Vault/i })).toBeDisabled();
  });

  it('enforces hookFeeBps <= 100 and curatorShareBps <= 10000 and submits setFeeConfig behind ConfirmModal', () => {
    const executeTx = vi.fn().mockResolvedValue(true);

    render(
      <AdminFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const feeInput = screen.getByLabelText(/Hook Fee/i);
    const shareInput = screen.getByLabelText(/Curator Share/i);
    const updateBtn = screen.getByRole('button', { name: /Update Fee Config/i });

    fireEvent.change(feeInput, { target: { value: '101' } });
    expect(screen.getByText(/FeeTooHigh/i)).toBeInTheDocument();
    expect(updateBtn).toBeDisabled();

    fireEvent.change(feeInput, { target: { value: '30' } });
    fireEvent.change(shareInput, { target: { value: '10001' } });
    expect(screen.getByText(/InvalidShareBps/i)).toBeInTheDocument();
    expect(updateBtn).toBeDisabled();

    fireEvent.change(shareInput, { target: { value: '4500' } });
    expect(updateBtn).toBeEnabled();

    fireEvent.click(updateBtn);
    expect(screen.getByTestId('confirm-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-modal-submit'));

    expect(executeTx).toHaveBeenCalledTimes(1);
    expect((executeTx.mock.calls[0]?.[0] as TxFlowInput).label).toBe('Update Fee Config');
  });

  it('requires exact RENOUNCE phrase for renounceOwnership and blocks zero-address overrides', () => {
    const executeTx = vi.fn().mockResolvedValue(true);

    render(
      <AdminFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Override Curator/i), {
      target: { value: ZERO_ADDRESS },
    });
    expect(screen.getByRole('button', { name: /Override Curator/i })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Override Curator/i), {
      target: { value: NEW_CURATOR_ADDR },
    });
    expect(screen.getByRole('button', { name: /Override Curator/i })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: /Renounce Ownership/i }));
    const modal = screen.getByTestId('confirm-modal');
    const submitBtn = screen.getByTestId('confirm-modal-submit');
    expect(submitBtn).toBeDisabled();

    fireEvent.change(within(modal).getByRole('textbox'), { target: { value: 'RENOUNCE' } });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(screen.getByTestId('confirm-modal-cancel'));
    expect(executeTx).not.toHaveBeenCalled();
  });
});
