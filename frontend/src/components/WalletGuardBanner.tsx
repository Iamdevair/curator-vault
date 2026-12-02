import { useState } from 'react';
import { AlertTriangle, Fuel, WifiOff } from 'lucide-react';
import { SEPOLIA_CHAIN_ID, SEPOLIA_ETH_FAUCET_URL } from '../contracts';
import type { ProtocolState, RouteTab, WalletState } from '../types';

export interface WalletGuardBannerProps {
  wallet: WalletState;
  state: ProtocolState;
  onNavigateTab: (tab: RouteTab) => void;
}

export function WalletGuardBanner({
  wallet,
  state,
  onNavigateTab,
}: WalletGuardBannerProps) {
  const [dismissedError, setDismissedError] = useState<string | null>(null);

  const showWrongNetwork = wallet.isConnected && wallet.isWrongNetwork;
  const showWalletError = wallet.error !== null && wallet.error !== dismissedError;
  const showZeroEth =
    wallet.isConnected &&
    !wallet.isWrongNetwork &&
    state.lastUpdatedBlock !== null &&
    !state.loading &&
    state.user.ethBalance === 0n;

  if (!showWrongNetwork && !showWalletError && !showZeroEth) {
    return null;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {showWrongNetwork && (
        <div
          role="alert"
          data-testid="wrong-network-banner"
          className="banner warning"
        >
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              Connected to chain{' '}
              <span className="num" translate="no">
                {wallet.chainId ?? 'unknown'}
              </span>
              . Switch to Ethereum Sepolia (
              <span className="num" translate="no">
                {SEPOLIA_CHAIN_ID}
              </span>
              ) to simulate or submit transactions.
            </div>
          </div>
          <div className="banner-actions">
            <button
              type="button"
              className="btn warning sm"
              data-testid="switch-network-btn"
              onClick={() => void wallet.switchToSepolia()}
              disabled={wallet.isSwitching}
            >
              {wallet.isSwitching ? 'Switching…' : 'Switch to Sepolia'}
            </button>
          </div>
        </div>
      )}

      {showWalletError && (
        <div
          role="alert"
          data-testid="wallet-error-banner"
          className="banner danger"
        >
          <div className="banner-copy">
            <WifiOff size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>{wallet.error}</div>
          </div>
          <div className="banner-actions">
            <button
              type="button"
              className="btn danger sm"
              onClick={() => void wallet.connect()}
              disabled={wallet.isConnecting}
            >
              {wallet.isConnecting ? 'Connecting…' : 'Retry Connect'}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => setDismissedError(wallet.error)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {showZeroEth && (
        <div
          role="alert"
          data-testid="zero-eth-banner"
          className="banner warning"
        >
          <div className="banner-copy">
            <Fuel size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              Your wallet has <span className="num">0</span> Sepolia ETH for gas. Claim free testnet
              ETH from the Google Cloud faucet before sending transactions.
            </div>
          </div>
          <div className="banner-actions">
            <a
              className="btn warning sm"
              href={SEPOLIA_ETH_FAUCET_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="zero-eth-claim-link"
            >
              Claim Sepolia ETH ↗
            </a>
            <button
              type="button"
              className="btn warning sm"
              onClick={() => onNavigateTab('faucet')}
            >
              Open Faucet &amp; Gas Guide
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
