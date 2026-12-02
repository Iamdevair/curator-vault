import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Header } from './components/Header';
import { OverviewTelemetry } from './components/OverviewTelemetry';
import { RangeVisualizer } from './components/RangeVisualizer';
import { TxActivityDrawer } from './components/TxActivityDrawer';
import { WalletGuardBanner } from './components/WalletGuardBanner';
import { AdminFeature } from './features/admin';
import { CuratorFeature } from './features/curator';
import { FaucetFeature } from './features/faucet';
import { LandingPage } from './features/landing';
import { LpFeature } from './features/lp';
import { SwapFeature } from './features/swap';
import { VaultFeature } from './features/vault';
import { useProtocolState } from './hooks/useProtocolState';
import { useTxFlow } from './hooks/useTxFlow';
import { useWallet } from './hooks/useWallet';
import type { FeatureWorkspaceProps, RouteTab } from './types';

const VALID_TABS = new Set<RouteTab>(['home', 'vault', 'swap', 'faucet', 'lp', 'curator', 'admin']);

export function resolveRouteTab(rawTab: string | null): RouteTab {
  if (!rawTab) return 'home';
  const normalized = rawTab.trim().toLowerCase();
  if (normalized === 'depositor') return 'vault';
  if (normalized === 'swapper') return 'swap';
  if (VALID_TABS.has(normalized as RouteTab)) {
    return normalized as RouteTab;
  }
  return 'home';
}

function getTabFromLocation(): RouteTab {
  if (typeof window === 'undefined') return 'home';
  const params = new URLSearchParams(window.location.search);
  return resolveRouteTab(params.get('tab'));
}

export default function App() {
  const wallet = useWallet();
  const { state, refetch } = useProtocolState(wallet.address, wallet.chainId);
  const txFlow = useTxFlow({ wallet, refetch });

  const [activeTab, setActiveTab] = useState<RouteTab>(() => getTabFromLocation());
  const [priceInverted, setPriceInverted] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const activityBtnRef = useRef<HTMLButtonElement>(null);

  const handleSelectTab = useCallback((tab: RouteTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      window.history.replaceState(null, '', url.toString());
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setActiveTab(getTabFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const pendingTxCount = txFlow.txs.filter(
    (tx) => tx.status === 'simulating' || tx.status === 'pending',
  ).length;

  const featureProps: FeatureWorkspaceProps = {
    state,
    wallet,
    txFlow,
    refetch,
    onNavigateTab: handleSelectTab,
  };

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <Header
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        wallet={wallet}
        state={state}
        onRefresh={refetch}
        isDrawerOpen={isDrawerOpen}
        pendingTxCount={pendingTxCount}
        onOpenDrawer={() => setIsDrawerOpen(true)}
        activityBtnRef={activityBtnRef}
      />

      <main id="main-content" tabIndex={-1} className="app-main">
        {state.rpcError !== null && (
          <div role="alert" data-testid="rpc-error-banner" className="banner danger">
            <div className="banner-copy">
              <AlertCircle
                size={18}
                aria-hidden="true"
                style={{ flexShrink: 0, marginTop: '2px' }}
              />
              <div>
                <strong>Sepolia RPC Error:</strong> {state.rpcError} Verify network connectivity
                and retry to refresh live onchain telemetry.
              </div>
            </div>
            <div className="banner-actions">
              <button
                type="button"
                className="btn danger sm"
                onClick={() => void refetch()}
                disabled={state.loading}
                data-testid="rpc-retry-btn"
              >
                {state.loading ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          </div>
        )}

        <WalletGuardBanner wallet={wallet} state={state} onNavigateTab={handleSelectTab} />

        {activeTab === 'vault' ? (
          <section
            role="tabpanel"
            id="panel-vault"
            aria-labelledby="tab-vault"
            tabIndex={0}
            className="workspace-panel vault-split-layout"
          >
            <OverviewTelemetry
              state={state}
              priceInverted={priceInverted}
              onTogglePriceInvert={() => setPriceInverted((prev) => !prev)}
            />
            <VaultFeature {...featureProps} />
          </section>
        ) : (
          <section
            role="tabpanel"
            id={`panel-${activeTab}`}
            aria-labelledby={`tab-${activeTab}`}
            tabIndex={0}
            className="workspace-panel"
          >
            {activeTab === 'home' && <LandingPage state={state} onNavigateTab={handleSelectTab} />}
            {activeTab === 'swap' && <SwapFeature {...featureProps} />}
            {activeTab === 'faucet' && <FaucetFeature {...featureProps} />}
            {activeTab === 'lp' && <LpFeature {...featureProps} />}
            {activeTab === 'curator' && (
              <div className="feature-stack">
                <RangeVisualizer
                  state={state}
                  priceInverted={priceInverted}
                  onTogglePriceInvert={() => setPriceInverted((prev) => !prev)}
                />
                <CuratorFeature {...featureProps} />
              </div>
            )}
            {activeTab === 'admin' && <AdminFeature {...featureProps} />}
          </section>
        )}
      </main>

      <TxActivityDrawer
        open={isDrawerOpen}
        txs={txFlow.txs}
        toasts={txFlow.toasts}
        onClose={() => setIsDrawerOpen(false)}
        onDismissToast={txFlow.dismissToast}
        onClearTxs={txFlow.clearTxs}
        returnFocusRef={activityBtnRef}
      />
    </div>
  );
}
