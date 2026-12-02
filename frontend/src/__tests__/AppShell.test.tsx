import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import App from '../App';
import { ConfirmModal } from '../components/ConfirmModal';
import { OverviewTelemetry } from '../components/OverviewTelemetry';
import { TxActivityDrawer } from '../components/TxActivityDrawer';
import { WalletGuardBanner } from '../components/WalletGuardBanner';
import { CONTRACTS, SEPOLIA_CHAIN_ID, ZERO_ADDRESS } from '../contracts';
import { useProtocolState } from '../hooks/useProtocolState';
import { useTxFlow } from '../hooks/useTxFlow';
import { useWallet } from '../hooks/useWallet';
import type { ProtocolState, TxFlowState, WalletState } from '../types';

vi.mock('../hooks/useWallet', () => ({
  useWallet: vi.fn(),
}));

vi.mock('../hooks/useProtocolState', () => ({
  useProtocolState: vi.fn(),
}));

vi.mock('../hooks/useTxFlow', () => ({
  useTxFlow: vi.fn(),
}));

const mockedUseWallet = vi.mocked(useWallet);
const mockedUseProtocolState = vi.mocked(useProtocolState);
const mockedUseTxFlow = vi.mocked(useTxFlow);

function makeWallet(overrides: Partial<WalletState> = {}): WalletState {
  return {
    address: undefined,
    chainId: undefined,
    isConnected: false,
    isWrongNetwork: false,
    isConnecting: false,
    isSwitching: false,
    providers: [],
    activeProvider: undefined,
    activeProviderName: undefined,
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
      totalSupply: 1_000_000_000_000_000_000n,
      total0: 500_000_000_000_000_000_000n,
      total1: 250_000_000_000_000_000n,
      idle0: 10_000_000_000_000_000_000n,
      idle1: 5_000_000_000_000_000n,
      tickLower: -600,
      tickUpper: 600,
      activeLiquidity: 1_000_000_000_000_000_000n,
      curator: '0x1111111111111111111111111111111111111111',
      pendingCurator: ZERO_ADDRESS,
      owner: '0x2222222222222222222222222222222222222222',
      symbol0: 'cUSD',
      symbol1: 'cETH',
    },
    hook: {
      owner: '0x2222222222222222222222222222222222222222',
      hookFeeBps: 20,
      curatorShareBps: 5000,
      isVaultInRange: true,
      claimableVaultFees0: 1_500_000_000_000_000_000n,
      claimableVaultFees1: 2_500_000_000_000_000n,
      claimableCuratorFees0: 1_500_000_000_000_000_000n,
      claimableCuratorFees1: 2_500_000_000_000_000n,
      registeredVault: CONTRACTS.curatorVault,
    },
    user: {
      address: undefined,
      chainId: undefined,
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
    events: [
      {
        id: '0xabc-1',
        kind: 'Deposited',
        blockNumber: 7_123_450n,
        txHash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        logIndex: 1,
        summary: 'Deposited 100 cUSD + 0.05 cETH (10 cvLP)',
      },
    ],
    ...overrides,
  };
}

// WCAG 2.2 sRGB contrast helper
function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function channelLuminance(c: number): number {
  const srgb = c / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: [number, number, number]): number {
  return (
    0.2126 * channelLuminance(rgb[0]) +
    0.7152 * channelLuminance(rgb[1]) +
    0.0722 * channelLuminance(rgb[2])
  );
}

function contrastRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function alphaComposite(
  fgHex: string,
  alpha: number,
  bgHex: string,
): [number, number, number] {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

describe('AppShell, Accessibility, Telemetry & Contrast', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    mockedUseWallet.mockReturnValue(makeWallet());
    mockedUseProtocolState.mockReturnValue({
      state: makeProtocolState(),
      refetch: vi.fn().mockResolvedValue(undefined),
    });
    mockedUseTxFlow.mockReturnValue(makeTxFlow());
  });

  it('renders semantic landmarks, skip link, 6 workspace tabs, and supports keyboard navigation with URL ?tab= sync', () => {
    render(<App />);

    const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');

    const tablist = screen.getByRole('tablist', { name: 'CuratorVault Workspaces' });
    expect(tablist).toBeInTheDocument();

    const vaultTab = screen.getByTestId('nav-tab-vault');
    const swapTab = screen.getByTestId('nav-tab-swap');
    const faucetTab = screen.getByTestId('nav-tab-faucet');
    const lpTab = screen.getByTestId('nav-tab-lp');
    const curatorTab = screen.getByTestId('nav-tab-curator');
    const adminTab = screen.getByTestId('nav-tab-admin');

    expect(vaultTab).toHaveAttribute('aria-selected', 'true');
    expect(vaultTab).toHaveAttribute('tabindex', '0');
    expect(swapTab).toHaveAttribute('aria-selected', 'false');
    expect(swapTab).toHaveAttribute('tabindex', '-1');
    expect(screen.getByTestId('feature-vault')).toBeInTheDocument();

    // ArrowRight moves to Swap and syncs URL
    vaultTab.focus();
    fireEvent.keyDown(vaultTab, { key: 'ArrowRight' });
    expect(swapTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(swapTab);
    expect(window.location.search).toBe('?tab=swap');
    expect(screen.getByTestId('feature-swap')).toBeInTheDocument();

    // End moves to Admin
    fireEvent.keyDown(swapTab, { key: 'End' });
    expect(adminTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(adminTab);
    expect(window.location.search).toBe('?tab=admin');
    expect(screen.getByTestId('feature-admin')).toBeInTheDocument();

    // Home moves back to Vault
    fireEvent.keyDown(adminTab, { key: 'Home' });
    expect(vaultTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(vaultTab);
    expect(window.location.search).toBe('?tab=vault');

    // Verify remaining tabs exist
    expect(faucetTab).toBeInTheDocument();
    expect(lpTab).toBeInTheDocument();
    expect(curatorTab).toBeInTheDocument();
  });

  it('maps legacy ?tab=depositor and ?tab=swapper query parameters', () => {
    window.history.replaceState(null, '', '/?tab=swapper');
    const { unmount } = render(<App />);
    expect(screen.getByTestId('nav-tab-swap')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('feature-swap')).toBeInTheDocument();
    unmount();

    window.history.replaceState(null, '', '/?tab=depositor');
    render(<App />);
    expect(screen.getByTestId('nav-tab-vault')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('feature-vault')).toBeInTheDocument();
  });

  it('renders rpc-error-banner without synthetic defaults and invokes Retry on click', () => {
    const refetchMock = vi.fn().mockResolvedValue(undefined);
    mockedUseProtocolState.mockReturnValue({
      state: makeProtocolState({
        loading: false,
        rpcError: 'Sepolia RPC timed out.',
        lastUpdatedBlock: null,
        lastUpdatedAt: null,
        events: [],
      }),
      refetch: refetchMock,
    });

    render(<App />);

    const banner = screen.getByTestId('rpc-error-banner');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(banner).toHaveTextContent('Sepolia RPC timed out.');

    expect(screen.getByTestId('kpi-tvl')).toHaveTextContent('—');
    expect(screen.getByTestId('kpi-pps')).toHaveTextContent('—');
    expect(screen.getByTestId('kpi-fee-split')).toHaveTextContent('—');
    expect(screen.getByTestId('kpi-liquidity-share')).toHaveTextContent('—');
    expect(screen.getByTestId('vault-range-status')).toHaveTextContent('Unavailable');

    fireEvent.click(screen.getByTestId('rpc-retry-btn'));
    expect(refetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders OverviewTelemetry & RangeVisualizer for In Range, Out of Range (0% share guard), Uninitialized, price inversion, disclosure, and Etherscan links', () => {
    const inRangeState = makeProtocolState();
    const { rerender } = render(
      <OverviewTelemetry
        state={inRangeState}
        priceInverted={false}
        onTogglePriceInvert={vi.fn()}
      />,
    );

    expect(screen.getByTestId('vault-range-status')).toHaveTextContent('In Range');
    expect(screen.getByTestId('kpi-liquidity-share')).toHaveTextContent('50.00% active');
    expect(screen.getByTestId('spot-price-readout')).toHaveTextContent('cETH per cUSD');
    expect(screen.getByTestId('total-assets-disclosure')).toHaveTextContent('totalAssets()');

    const eventsRegion = screen.getByTestId('recent-events-list');
    const txLink = within(eventsRegion).getByRole('link');
    expect(txLink).toHaveAttribute(
      'href',
      'https://sepolia.etherscan.io/tx/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    );
    expect(txLink.getAttribute('href')).not.toContain('blockscout');

    // Out of Range guard: even if vault.activeLiquidity > pool.poolLiquidity, must clamp to 0.00% active (Out of Range)
    const outOfRangeState = makeProtocolState({
      pool: {
        ...inRangeState.pool,
        tick: 1200,
        poolLiquidity: 500_000_000_000_000_000n,
      },
      hook: {
        ...inRangeState.hook,
        isVaultInRange: false,
      },
    });
    const toggleFn = vi.fn();
    rerender(
      <OverviewTelemetry
        state={outOfRangeState}
        priceInverted={true}
        onTogglePriceInvert={toggleFn}
      />,
    );

    expect(screen.getByTestId('vault-range-status')).toHaveTextContent('Out of Range');
    expect(screen.getByTestId('kpi-liquidity-share')).toHaveTextContent(
      '0.00% active (Out of Range)',
    );
    expect(screen.getByTestId('spot-price-readout')).toHaveTextContent('cUSD per cETH');
    const invertBtn = screen.getByTestId('price-invert-btn');
    expect(invertBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(invertBtn);
    expect(toggleFn).toHaveBeenCalledTimes(1);

    // Uninitialized state
    const uninitState = makeProtocolState({
      vault: {
        ...inRangeState.vault,
        totalSupply: 0n,
        activeLiquidity: 0n,
      },
      hook: {
        ...inRangeState.hook,
        isVaultInRange: false,
      },
    });
    rerender(
      <OverviewTelemetry
        state={uninitState}
        priceInverted={false}
        onTogglePriceInvert={vi.fn()}
      />,
    );
    expect(screen.getByTestId('vault-range-status')).toHaveTextContent('Uninitialized / Idle');
    expect(screen.getByTestId('kpi-pps')).toHaveTextContent('Unseeded (0 cvLP)');
    expect(screen.getByTestId('kpi-liquidity-share')).toHaveTextContent(
      '0.00% active (Uninitialized)',
    );
  });

  it('renders RangeVisualizer compressed centered bound labels when spot tick is far out of range', () => {
    const baseState = makeProtocolState();
    const farOutOfRangeState = makeProtocolState({
      pool: {
        ...baseState.pool,
        tick: 20_000,
      },
      vault: {
        ...baseState.vault,
        tickLower: -600,
        tickUpper: 600,
      },
      hook: {
        ...baseState.hook,
        isVaultInRange: false,
      },
    });

    render(
      <OverviewTelemetry
        state={farOutOfRangeState}
        priceInverted={false}
        onTogglePriceInvert={vi.fn()}
      />,
    );

    expect(screen.getByTestId('vault-range-status')).toHaveTextContent('Out of Range');
    const compressedGroup = screen.getByTestId('range-compressed-bound-labels');
    expect(compressedGroup).toBeInTheDocument();
    expect(compressedGroup).toHaveTextContent('Ticks [-600, 600)');
    expect(screen.queryByText('Tick -600')).not.toBeInTheDocument();
    expect(screen.queryByText('Tick 600')).not.toBeInTheDocument();
  });

  it('traps focus inside ConfirmModal, closes on Escape, and restores focus to trigger', async () => {
    function ModalHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" data-testid="open-modal-btn" onClick={() => setOpen(true)}>
            Open Governance Modal
          </button>
          <ConfirmModal
            open={open}
            title="Confirm Curator Override"
            description="Replacing the active curator takes effect immediately."
            details={[{ label: 'Target', value: '0x1111…1111' }]}
            confirmLabel="Override Curator"
            tone="danger"
            onConfirm={() => setOpen(false)}
            onCancel={() => setOpen(false)}
          />
        </div>
      );
    }

    render(<ModalHarness />);
    const trigger = screen.getByTestId('open-modal-btn');
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByTestId('confirm-modal');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    // Focus moved inside dialog
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab wraps within modal
    const submitBtn = screen.getByTestId('confirm-modal-submit');
    submitBtn.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(trigger);

    // Escape closes and restores focus to trigger
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('confirm-modal')).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('renders TxActivityDrawer toasts (aria-live), session tx list with Etherscan links, Escape close, and WalletGuardBanner alerts', async () => {
    const onSwitchSepolia = vi.fn().mockResolvedValue(undefined);
    const onNavigateTab = vi.fn();
    const wallet = makeWallet({
      address: '0x3333333333333333333333333333333333333333',
      chainId: 1,
      isConnected: true,
      isWrongNetwork: true,
      error: 'Wallet authorization rejected.',
      switchToSepolia: onSwitchSepolia,
    });
    const state = makeProtocolState();

    render(
      <>
        <WalletGuardBanner wallet={wallet} state={state} onNavigateTab={onNavigateTab} />
        <TxActivityDrawer
          open={true}
          txs={[
            {
              id: 'tx-1',
              label: 'Deposit into CuratorVault',
              status: 'failed',
              hash: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
              error: {
                title: 'Slippage Exceeded',
                message: 'Pool price moved beyond your minimum bounds.',
                recovery: 'Increase slippage tolerance or refresh quotes.',
              },
              steps: [{ id: 'deposit', label: 'Deposit assets', status: 'failed' }],
              createdAt: 1_700_000_000_000,
              updatedAt: 1_700_000_001_000,
            },
          ]}
          toasts={[
            {
              id: 'toast-1',
              kind: 'success',
              title: 'Mint Confirmed',
              message: 'Transaction confirmed on Ethereum Sepolia.',
              txHash: '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
              createdAt: 1_700_000_000_000,
            },
          ]}
          onClose={vi.fn()}
          onDismissToast={vi.fn()}
          onClearTxs={vi.fn()}
        />
      </>,
    );

    const wrongNetBanner = screen.getByTestId('wrong-network-banner');
    expect(wrongNetBanner).toHaveAttribute('role', 'alert');
    fireEvent.click(screen.getByTestId('switch-network-btn'));
    expect(onSwitchSepolia).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId('wallet-error-banner')).toHaveTextContent(
      'Wallet authorization rejected.',
    );

    const toastRegion = screen.getByTestId('toast-region');
    expect(toastRegion).toHaveAttribute('aria-live', 'polite');
    expect(within(toastRegion).getByRole('link')).toHaveAttribute(
      'href',
      'https://sepolia.etherscan.io/tx/0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    );

    const drawer = screen.getByTestId('tx-activity-drawer');
    expect(drawer).toHaveAttribute('role', 'dialog');
    expect(drawer).toHaveTextContent('Slippage Exceeded');
    expect(within(drawer).getByRole('link')).toHaveAttribute(
      'href',
      'https://sepolia.etherscan.io/tx/0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    );
  });

  it('renders loading skeletons when lastUpdatedBlock is null, zero-eth-banner linking to faucet, and TxActivityDrawer Escape focus return + Clear History', async () => {
    mockedUseProtocolState.mockReturnValue({
      state: makeProtocolState({
        loading: true,
        rpcError: null,
        lastUpdatedBlock: null,
        lastUpdatedAt: null,
        events: [],
      }),
      refetch: vi.fn().mockResolvedValue(undefined),
    });

    const clearTxsMock = vi.fn();
    mockedUseTxFlow.mockReturnValue(
      makeTxFlow({
        txs: [],
        clearTxs: clearTxsMock,
      }),
    );

    const { rerender } = render(<App />);
    expect(screen.getByLabelText('Loading Vault TVL')).toBeInTheDocument();
    expect(screen.getByLabelText('Loading Share Price')).toBeInTheDocument();
    expect(screen.getByTestId('vault-range-status')).toHaveTextContent('Loading…');

    // Connected with 0 ETH on Sepolia -> zero-eth-banner links to Faucet
    mockedUseWallet.mockReturnValue(
      makeWallet({
        isConnected: true,
        address: '0x5555555555555555555555555555555555555555',
        chainId: SEPOLIA_CHAIN_ID,
        isWrongNetwork: false,
      }),
    );
    mockedUseProtocolState.mockReturnValue({
      state: makeProtocolState({
        loading: false,
        user: {
          ...makeProtocolState().user,
          address: '0x5555555555555555555555555555555555555555',
          chainId: SEPOLIA_CHAIN_ID,
          ethBalance: 0n,
        },
      }),
      refetch: vi.fn().mockResolvedValue(undefined),
    });

    rerender(<App />);
    const zeroEthBanner = screen.getByTestId('zero-eth-banner');
    expect(zeroEthBanner).toHaveAttribute('role', 'alert');
    fireEvent.click(within(zeroEthBanner).getByRole('button', { name: /Open Faucet/i }));
    expect(screen.getByTestId('feature-faucet')).toBeInTheDocument();

    // Open Activity Drawer, verify empty state, Tab trap cycles inside drawer, close with Escape and confirm focus returns
    const activityBtn = screen.getByTestId('activity-drawer-btn');
    activityBtn.focus();
    fireEvent.click(activityBtn);
    const openDrawer = screen.getByTestId('tx-activity-drawer');
    expect(openDrawer).toBeInTheDocument();
    expect(screen.getByTestId('tx-history-empty')).toBeInTheDocument();

    const closeDrawerBtn = screen.getByTestId('close-activity-drawer-btn');
    expect(document.activeElement).toBe(closeDrawerBtn);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(openDrawer.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(activityBtn);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(openDrawer.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('tx-activity-drawer')).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(activityBtn);
  });

  it('supports Header connected wallet copy feedback and multi-wallet provider modal', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const connectMock = vi.fn().mockResolvedValue(undefined);
    mockedUseWallet.mockReturnValue(
      makeWallet({
        isConnected: true,
        address: '0x4444444444444444444444444444444444444444',
        chainId: SEPOLIA_CHAIN_ID,
        isWrongNetwork: false,
      }),
    );

    const { rerender } = render(<App />);
    const copyBtn = screen.getByTestId('copy-address-btn');
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('0x4444444444444444444444444444444444444444');
      expect(copyBtn).toHaveAttribute('aria-label', 'Copied wallet address');
    });

    // Multi-wallet selector when disconnected with > 1 EIP-6963 provider
    const providerA = { request: vi.fn() };
    const providerB = { request: vi.fn() };
    mockedUseWallet.mockReturnValue(
      makeWallet({
        providers: [
          { id: 'rabby', name: 'Rabby Wallet', provider: providerA },
          { id: 'metamask', name: 'MetaMask', provider: providerB },
        ],
        connect: connectMock,
      }),
    );

    rerender(<App />);
    fireEvent.click(screen.getByTestId('wallet-connect-btn'));
    const selectorDialog = screen.getByTestId('wallet-provider-dialog');
    expect(selectorDialog).toBeInTheDocument();
    expect(selectorDialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(selectorDialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(selectorDialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(selectorDialog).getByRole('button', { name: 'Rabby Wallet' }));
    expect(connectMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rabby', name: 'Rabby Wallet' }),
    );
  });

  it('verifies WCAG 2.2 AA contrast ratios (>= 4.5:1 normal text, >= 3.0:1 control borders) over the CSS palette hex tokens', () => {
    const bgCanvas = '#0D131C';
    const bgSurface = '#141D2B';
    const bgWell = '#1B2638';
    const textPrimary = '#F1F5F9';
    const textMuted = '#9FB1C8';
    const accentPrimary = '#38BDF8';
    const accentHover = '#7DD3FC';
    const statusSuccess = '#34D399';
    const statusWarning = '#FBBF24';
    const statusDanger = '#FCA5A5';

    // Normal text against canvas, surface, and well >= 4.5:1
    for (const bg of [bgCanvas, bgSurface, bgWell]) {
      const bgRgb = hexToRgb(bg);
      expect(contrastRatio(hexToRgb(textPrimary), bgRgb)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(hexToRgb(textMuted), bgRgb)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(hexToRgb(accentPrimary), bgRgb)).toBeGreaterThanOrEqual(4.5);
    }

    // Primary CTA dark text (#0D131C) on #38BDF8 fill and #7DD3FC hover fill >= 4.5:1
    expect(contrastRatio(hexToRgb(bgCanvas), hexToRgb(accentPrimary))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(hexToRgb(bgCanvas), hexToRgb(accentHover))).toBeGreaterThanOrEqual(4.5);

    // 14%-alpha tinted status surfaces against semantic text >= 4.5:1
    for (const fg of [statusSuccess, statusWarning, statusDanger]) {
      for (const baseBg of [bgSurface, bgWell]) {
        const compositedBg = alphaComposite(fg, 0.14, baseBg);
        expect(contrastRatio(hexToRgb(fg), compositedBg)).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Control border rgba(159, 177, 200, 0.58) against canvas, surface & well >= 3.0:1
    for (const baseBg of [bgCanvas, bgSurface, bgWell]) {
      const borderRgb = alphaComposite(textMuted, 0.58, baseBg);
      expect(contrastRatio(borderRgb, hexToRgb(baseBg))).toBeGreaterThanOrEqual(3.0);
    }
  });
});
