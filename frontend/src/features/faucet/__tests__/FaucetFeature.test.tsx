import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clients from '../../../clients';
import { CONTRACTS, ERC20_MINTABLE_ABI, SEPOLIA_CHAIN_ID, ZERO_ADDRESS } from '../../../contracts';
import { useTxFlow } from '../../../hooks/useTxFlow';
import type { ProtocolState, TxFlowState, WalletState } from '../../../types';
import { FaucetFeature } from '../index';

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
      sqrtPriceX96: 79228162514264337593543950336n,
      tick: 0,
      lpFee: 3000,
      poolLiquidity: 2_000_000_000_000_000_000n,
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
      activeLiquidity: 1_000n * 10n ** 18n,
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
      ethBalance: 5n * 10n ** 17n,
      bal0: 500n * 10n ** 18n,
      bal1: 200n * 10n ** 18n,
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

describe('FaucetFeature', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces wallet connection and Sepolia network guards, and displays zero-ETH gas guidance with safe links', () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const switchToSepolia = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <FaucetFeature
        state={makeProtocolState()}
        wallet={makeWallet({ isConnected: false, address: undefined, connect })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByTestId('faucet-connect-btn'));
    expect(connect).toHaveBeenCalledTimes(1);

    rerender(
      <FaucetFeature
        state={makeProtocolState()}
        wallet={makeWallet({ chainId: 1, isWrongNetwork: true, switchToSepolia })}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByTestId('faucet-switch-network-btn'));
    expect(switchToSepolia).toHaveBeenCalledTimes(1);

    // Zero ETH warning + external faucet links
    const stateZeroEth = makeProtocolState({
      user: { ...makeProtocolState().user, ethBalance: 0n },
    });
    rerender(
      <FaucetFeature
        state={stateZeroEth}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByTestId('faucet-zero-eth-warning')).toBeInTheDocument();
    const guidance = screen.getByTestId('sepolia-gas-guidance');
    const links = guidance.querySelectorAll('a[target="_blank"]');
    expect(links.length).toBeGreaterThanOrEqual(2);
    links.forEach((a) => {
      expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    });
  });

  it('validates amount, custom recipient address, and prevents burn underflow (Panic 0x11 guard)', () => {
    render(
      <FaucetFeature
        state={makeProtocolState()}
        wallet={makeWallet()}
        txFlow={makeTxFlow()}
        refetch={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Default 1000 exceeds bal0 (500) and bal1 (200) -> burn buttons disabled with inline errors
    expect(screen.getByTestId('faucet-burn-token0')).toBeDisabled();
    expect(screen.getByTestId('faucet-burn-token1')).toBeDisabled();
    expect(screen.getByTestId('faucet-burn0-error')).toHaveTextContent(/Cannot burn more than/i);
    expect(screen.getByTestId('faucet-burn1-error')).toHaveTextContent(/Cannot burn more than/i);
    expect(screen.getByTestId('faucet-mint-token0')).toBeEnabled();

    // Select preset 100 -> both burns become enabled
    fireEvent.click(screen.getByTestId('faucet-preset-100'));
    expect(screen.getByTestId('faucet-burn-token0')).toBeEnabled();
    expect(screen.getByTestId('faucet-burn-token1')).toBeEnabled();

    // Invalid amount '0'
    fireEvent.change(screen.getByTestId('faucet-amount-input'), { target: { value: '0' } });
    expect(screen.getByTestId('faucet-mint-token0')).toBeDisabled();
    expect(screen.getByTestId('faucet-burn-token0')).toBeDisabled();

    // Valid amount + invalid custom recipient
    fireEvent.click(screen.getByTestId('faucet-preset-1000'));
    fireEvent.click(screen.getByTestId('faucet-custom-recipient-toggle'));
    fireEvent.change(screen.getByTestId('faucet-recipient-input'), {
      target: { value: 'not-an-address' },
    });
    expect(screen.getByTestId('faucet-mint-token0')).toBeDisabled();
    expect(screen.getByTestId('faucet-mint-token1')).toBeDisabled();
  });

  it('executes MockERC20.mint(to, amount) and 2-arg burn(from, amount) via useTxFlow', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    const wallet = makeWallet();
    const state = makeProtocolState();

    const simSpy = vi.spyOn(clients.publicClient, 'simulateContract').mockImplementation(
      (async (params: unknown) => ({ request: params })) as never,
    );
    const writeMock = vi
      .fn()
      .mockResolvedValueOnce('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
      .mockResolvedValueOnce('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    vi.spyOn(clients, 'getWalletClient').mockReturnValue({
      writeContract: writeMock,
    } as never);
    vi.spyOn(clients.publicClient, 'waitForTransactionReceipt').mockResolvedValue({
      status: 'success',
      blockNumber: 7_123_500n,
    } as never);

    const { result: txFlowHook } = renderHook(() => useTxFlow({ wallet, refetch }));

    render(
      <FaucetFeature
        state={state}
        wallet={wallet}
        txFlow={txFlowHook.current}
        refetch={refetch}
      />,
    );

    // Mint 1000 cUSD to custom recipient
    fireEvent.click(screen.getByTestId('faucet-custom-recipient-toggle'));
    fireEvent.change(screen.getByTestId('faucet-recipient-input'), {
      target: { value: OTHER_ADDR },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('faucet-mint-token0'));
    });

    expect(simSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        address: CONTRACTS.token0,
        abi: ERC20_MINTABLE_ABI,
        functionName: 'mint',
        args: [OTHER_ADDR, 1_000n * 10n ** 18n],
        account: USER_ADDR,
      }),
    );

    // Burn 100 cETH from connected user account (2-arg burn(from, value))
    fireEvent.click(screen.getByTestId('faucet-preset-100'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('faucet-burn-token1'));
    });

    expect(simSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        address: CONTRACTS.token1,
        abi: ERC20_MINTABLE_ABI,
        functionName: 'burn',
        args: [USER_ADDR, 100n * 10n ** 18n],
        account: USER_ADDR,
      }),
    );
    expect(refetch).toHaveBeenCalledTimes(2);
  });
});
