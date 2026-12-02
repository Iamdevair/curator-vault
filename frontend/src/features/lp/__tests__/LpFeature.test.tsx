import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { pad, toHex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publicClient } from '../../../clients';
import {
  CONTRACTS,
  MAX_TICK,
  MIN_TICK,
  POOL_ID,
  POOL_KEY,
  SEPOLIA_CHAIN_ID,
  ZERO_ADDRESS,
} from '../../../contracts';
import type { ProtocolState, TxFlowInput, TxFlowState, WalletState } from '../../../types';
import { LpFeature } from '../index';

const USER_ADDR = '0x3333333333333333333333333333333333333333' as const;

function packPositionInfo(poolId: `0x${string}`, tickLower: number, tickUpper: number): bigint {
  const poolIdPrefix = BigInt(poolId) >> 56n;
  const lowerU24 = BigInt(tickLower < 0 ? tickLower + 0x1000000 : tickLower) & 0xffffffn;
  const upperU24 = BigInt(tickUpper < 0 ? tickUpper + 0x1000000 : tickUpper) & 0xffffffn;
  return (poolIdPrefix << 56n) | (upperU24 << 32n) | (lowerU24 << 8n);
}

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
  const futureExp = Math.floor(Date.now() / 1000) + 86_400;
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
      curator: '0x1111111111111111111111111111111111111111',
      pendingCurator: ZERO_ADDRESS,
      owner: '0x5555555555555555555555555555555555555555',
      symbol0: 'cUSD',
      symbol1: 'cETH',
    },
    hook: {
      owner: '0x5555555555555555555555555555555555555555',
      curator: '0x1111111111111111111111111111111111111111',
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
      ethBalance: 1n * 10n ** 18n,
      bal0: 1000n * 10n ** 18n,
      bal1: 10n * 10n ** 18n,
      shares: 0n,
      allowanceVault0: 0n,
      allowanceVault1: 0n,
      allowanceRouter0: 0n,
      allowanceRouter1: 0n,
      permit2Allowance0: 100_000n * 10n ** 18n,
      permit2Allowance1: 1_000n * 10n ** 18n,
      posmAllowance0: 100_000n * 10n ** 18n,
      posmAllowance1: 1_000n * 10n ** 18n,
      posmPermit2Details0: { amount: 100_000n * 10n ** 18n, expiration: futureExp, nonce: 0 },
      posmPermit2Details1: { amount: 1_000n * 10n ** 18n, expiration: futureExp, nonce: 0 },
    },
    events: [],
    ...overrides,
  };
}

describe('LpFeature', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('aligns range presets to tickSpacing=60, warns on single-sided ranges, and blocks Mint Position when Permit2 allowances are missing', async () => {
    const executeTx = vi.fn().mockResolvedValue(true);
    const base = makeProtocolState();

    render(
      <LpFeature
        state={{
          ...base,
          user: {
            ...base.user,
            permit2Allowance0: 0n,
            posmAllowance0: 0n,
          },
        }}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Full' }));
    expect(screen.getByLabelText(/Min Tick/i)).toHaveValue(String(MIN_TICK));
    expect(screen.getByLabelText(/Max Tick/i)).toHaveValue(String(MAX_TICK));

    // Out-of-range single-sided warning
    fireEvent.change(screen.getByLabelText(/Min Tick/i), { target: { value: '600' } });
    fireEvent.change(screen.getByLabelText(/Max Tick/i), { target: { value: '1200' } });
    expect(screen.getByText(/Single-Sided/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Wide' }));
    fireEvent.change(screen.getByLabelText(/cUSD Amount/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/cETH Amount/i), { target: { value: '0.1' } });

    expect(screen.getByRole('button', { name: /Mint Position/i })).toBeDisabled();

    // Step 1 + Step 2 approvals unlock Mint Position
    fireEvent.click(screen.getByRole('button', { name: /Approve Permit2/i }));
    await waitFor(() => expect(executeTx).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Approve PositionManager/i }));
    await waitFor(() => expect(executeTx).toHaveBeenCalledTimes(2));

    const mintBtn = screen.getByRole('button', { name: /Mint Position/i });
    expect(mintBtn).toBeEnabled();
    fireEvent.click(mintBtn);
    expect((executeTx.mock.calls[2]?.[0] as TxFlowInput).label).toBe('Mint Position');
  });

  it('loads UNI-V4-POSM position #101, disables Burn when liquidity > 0n, and handles nonexistent tokenId gracefully', async () => {
    const executeTx = vi.fn().mockResolvedValue(true);
    const info = packPositionInfo(pad(toHex(BigInt(POOL_ID)), { size: 32 }), -1200, 1200);

    const readSpy = vi.spyOn(publicClient, 'readContract').mockImplementation(async (args) => {
      const fn = (args as unknown as { functionName: string }).functionName;
      const id = (args as unknown as { args: readonly [bigint] }).args[0];
      if (id === 999999n) {
        throw new Error('InvalidTokenId(999999)');
      }
      if (fn === 'ownerOf') return USER_ADDR as never;
      if (fn === 'getPoolAndPositionInfo') return [POOL_KEY, info] as never;
      if (fn === 'getPositionLiquidity') return 15_000_000_000_000_000_000n as never;
      return 0n as never;
    });

    render(
      <LpFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow({ executeTx })}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const idInput = screen.getByLabelText(/Position Token ID/i);
    fireEvent.change(idInput, { target: { value: '101' } });
    fireEvent.click(screen.getByRole('button', { name: /Lookup Position/i }));

    await waitFor(() => expect(screen.getByText(/#101/)).toBeInTheDocument());
    expect(screen.getByText('[-1200, 1200)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Burn Position/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Collect Fees/i }));
    expect(executeTx).toHaveBeenCalledTimes(1);

    // Nonexistent tokenId
    fireEvent.change(idInput, { target: { value: '999999' } });
    fireEvent.click(screen.getByRole('button', { name: /Lookup Position/i }));
    await waitFor(() => expect(screen.getByText(/NOT_MINTED/i)).toBeInTheDocument());
    expect(readSpy).toHaveBeenCalled();
  });
});
