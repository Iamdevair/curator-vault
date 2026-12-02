import { Fragment, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useFocusTrap } from '../lib/focusTrap';
import { formatTokenAmount, shortenAddress } from '../lib/format';
import type { ProtocolState, RouteTab, WalletProviderOption, WalletState } from '../types';

interface TabConfig {
  id: RouteTab;
  label: string;
  group: 'primary' | 'secondary';
}

const TAB_CONFIGS: readonly TabConfig[] = [
  { id: 'home', label: 'Home', group: 'primary' },
  { id: 'vault', label: 'Vault', group: 'primary' },
  { id: 'swap', label: 'Swap', group: 'primary' },
  { id: 'faucet', label: 'Faucet', group: 'primary' },
  { id: 'lp', label: 'Pool / LP', group: 'secondary' },
  { id: 'curator', label: 'Curator', group: 'secondary' },
];

export interface HeaderProps {
  activeTab: RouteTab;
  onSelectTab: (tab: RouteTab) => void;
  wallet: WalletState;
  state: ProtocolState;
  onRefresh: () => Promise<void>;
  isDrawerOpen: boolean;
  pendingTxCount: number;
  onOpenDrawer: () => void;
  activityBtnRef: React.RefObject<HTMLButtonElement>;
}

export function Header({
  activeTab,
  onSelectTab,
  wallet,
  state,
  onRefresh,
  isDrawerOpen,
  pendingTxCount,
  onOpenDrawer,
  activityBtnRef,
}: HeaderProps) {
  const tabRefs = useRef<Partial<Record<RouteTab, HTMLButtonElement | null>>>({});
  const connectBtnRef = useRef<HTMLButtonElement | null>(null);
  const providerDialogRef = useRef<HTMLDivElement | null>(null);
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  useFocusTrap({
    open: providerModalOpen,
    containerRef: providerDialogRef,
    onClose: () => setProviderModalOpen(false),
    returnFocusRef: connectBtnRef,
  });

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    const count = TAB_CONFIGS.length;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % count;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = TAB_CONFIGS[nextIndex].id;
      onSelectTab(targetTab);
      tabRefs.current[targetTab]?.focus();
    }
  };

  const handleConnectClick = () => {
    if (wallet.providers.length > 1) {
      setProviderModalOpen(true);
      return;
    }
    void wallet.connect();
  };

  const handleChooseProvider = (option: WalletProviderOption) => {
    setProviderModalOpen(false);
    void wallet.connect(option);
  };

  const handleCopyAddress = async () => {
    if (!wallet.address) return;
    try {
      await navigator.clipboard?.writeText(wallet.address);
      setCopied(true);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const isWrongNetwork = wallet.isConnected && wallet.isWrongNetwork;

  return (
    <header className="site-header">
      <div className="header-top-row">
        <button
          type="button"
          className="brand brand-btn"
          onClick={() => onSelectTab('home')}
          aria-label="Go to CuratorVault Home"
        >
          <div className="brand-badge">
            <ShieldCheck size={20} aria-hidden="true" />
          </div>
          <div className="brand-copy">
            <h1 className="brand-title">
              <span translate="no">CuratorVault</span>
            </h1>
            <p className="brand-subtitle">Uniswap v4 Active Liquidity Vault</p>
          </div>
        </button>

        <div className="header-controls">
          <span
            data-testid="network-pill"
            className={`pill ${isWrongNetwork ? 'warning' : 'success'}`}
          >
            {isWrongNetwork ? (
              'Wrong Network'
            ) : (
              <span translate="no">Sepolia</span>
            )}
          </span>

          <button
            type="button"
            className="btn btn-icon"
            aria-label="Refresh Sepolia state"
            onClick={() => void onRefresh()}
            disabled={state.loading}
            data-testid="refresh-state-btn"
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={state.loading ? 'spin' : undefined}
            />
          </button>

          <button
            ref={activityBtnRef}
            type="button"
            className="btn sm"
            data-testid="activity-drawer-btn"
            aria-expanded={isDrawerOpen}
            aria-controls="tx-activity-drawer"
            onClick={onOpenDrawer}
          >
            <Activity size={16} aria-hidden="true" />
            <span>Activity</span>
            {pendingTxCount > 0 && (
              <span className="pill accent num" style={{ minHeight: '22px', padding: '0 8px' }}>
                {pendingTxCount}
              </span>
            )}
          </button>

          {wallet.isConnected && wallet.address ? (
            <>
              <div className="wallet-balances num" aria-label="Connected wallet balances">
                <span>
                  {formatTokenAmount(state.user.ethBalance, 18, 3)}{' '}
                  <span translate="no">ETH</span>
                </span>
                <span>
                  {formatTokenAmount(state.user.bal0, 18, 2)}{' '}
                  <span translate="no">{state.vault.symbol0}</span>
                </span>
                <span>
                  {formatTokenAmount(state.user.bal1, 18, 4)}{' '}
                  <span translate="no">{state.vault.symbol1}</span>
                </span>
              </div>

              <div className="wallet-address-group">
                <span className="mono" translate="no" style={{ fontSize: '0.84rem' }}>
                  {shortenAddress(wallet.address)}
                </span>
                <button
                  type="button"
                  className="btn btn-icon-sm"
                  data-testid="copy-address-btn"
                  aria-label={copied ? 'Copied wallet address' : 'Copy wallet address'}
                  onClick={() => void handleCopyAddress()}
                >
                  {copied ? (
                    <Check size={14} aria-hidden="true" color="var(--status-success)" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                </button>
                <span className="sr-only" aria-live="polite">
                  {copied ? 'Copied' : ''}
                </span>
                <button
                  type="button"
                  className="btn btn-icon-sm"
                  data-testid="wallet-disconnect-btn"
                  aria-label="Disconnect wallet"
                  onClick={wallet.disconnect}
                >
                  <LogOut size={14} aria-hidden="true" />
                </button>
              </div>
            </>
          ) : (
            <button
              ref={connectBtnRef}
              type="button"
              className="btn primary sm"
              data-testid="wallet-connect-btn"
              onClick={handleConnectClick}
              disabled={wallet.isConnecting}
            >
              <Wallet size={16} aria-hidden="true" />
              <span>{wallet.isConnecting ? 'Connecting…' : 'Connect Wallet'}</span>
            </button>
          )}
        </div>
      </div>

      <nav aria-label="Primary navigation" className="primary-nav">
        <div
          role="tablist"
          aria-label="CuratorVault Workspaces"
          className="workspace-tablist"
        >
          {TAB_CONFIGS.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            const prevTab = idx > 0 ? TAB_CONFIGS[idx - 1] : null;
            const showDivider = prevTab !== null && prevTab.group !== tab.group;

            return (
              <Fragment key={tab.id}>
                {showDivider && <span className="tablist-divider" aria-hidden="true" />}
                <button
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${tab.id}`}
                  data-testid={`nav-tab-${tab.id}`}
                  aria-selected={isSelected}
                  aria-controls={`panel-${tab.id}`}
                  tabIndex={isSelected ? 0 : -1}
                  className="workspace-tab"
                  onClick={() => onSelectTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  {tab.label}
                </button>
              </Fragment>
            );
          })}
        </div>
      </nav>

      {providerModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            setProviderModalOpen(false);
            connectBtnRef.current?.focus();
          }}
        >
          <div
            ref={providerDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Choose wallet provider"
            className="modal-dialog"
            data-testid="wallet-provider-dialog"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 style={{ fontSize: '1.05rem' }}>Select Wallet Provider</h2>
              <button
                type="button"
                className="btn btn-icon-sm"
                aria-label="Close wallet selector"
                onClick={() => {
                  setProviderModalOpen(false);
                  connectBtnRef.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="provider-list">
              {wallet.providers.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  className="btn provider-option"
                  onClick={() => handleChooseProvider(provider)}
                >
                  <Wallet size={16} aria-hidden="true" />
                  <span>{provider.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
