import { formatNumber, formatTokenAmount } from '../lib/format';
import { computeSharePrice } from '../lib/v4Math';
import type { ProtocolState } from '../types';
import { RangeVisualizer } from './RangeVisualizer';

export interface OverviewTelemetryProps {
  state: ProtocolState;
  priceInverted: boolean;
  onTogglePriceInvert: () => void;
}

export function OverviewTelemetry({
  state,
  priceInverted,
  onTogglePriceInvert,
}: OverviewTelemetryProps) {
  const { loading, rpcError, lastUpdatedBlock, vault, hook, pool, user } = state;
  const isInitialLoading = loading && lastUpdatedBlock === null;
  const isUnavailable = lastUpdatedBlock === null && rpcError !== null;
  const hasLoaded = lastUpdatedBlock !== null;

  const pps = hasLoaded
    ? computeSharePrice(vault.total0, vault.total1, vault.totalSupply, pool.tick)
    : null;

  const vaultShareLpBps = 10_000 - hook.curatorShareBps;

  return (
    <div className="overview-section">
      <section
        aria-label="Vault Overview Metrics"
        data-testid="overview-kpis"
        className="kpi-grid kpi-grid-3"
      >
        <div className="kpi-card" data-testid="kpi-tvl">
          <div className="kpi-label">Vault TVL</div>
          <div className="kpi-value">
            {isInitialLoading ? (
              <span className="skeleton" aria-label="Loading Vault TVL" />
            ) : isUnavailable ? (
              '—'
            ) : (
              <span translate="no">
                {formatTokenAmount(vault.total0, 18, 2)} {vault.symbol0} +{' '}
                {formatTokenAmount(vault.total1, 18, 4)} {vault.symbol1}
              </span>
            )}
          </div>
          <div className="kpi-sub">
            {isInitialLoading
              ? 'Syncing Sepolia…'
              : isUnavailable
                ? 'RPC unavailable'
                : vault.activeLiquidity > 0n
                  ? 'Actively deployed in pool'
                  : 'Idle in vault'}
          </div>
        </div>

        <div className="kpi-card" data-testid="kpi-pps">
          <div className="kpi-label">Share Price</div>
          <div className="kpi-value">
            {isInitialLoading ? (
              <span className="skeleton" aria-label="Loading Share Price" />
            ) : isUnavailable ? (
              '—'
            ) : vault.totalSupply === 0n ? (
              'Unseeded'
            ) : (
              <span translate="no">
                1 cvLP = {formatNumber(pps?.pps0, 4)} {vault.symbol0} +{' '}
                {formatNumber(pps?.pps1, 4)} {vault.symbol1}
              </span>
            )}
          </div>
          <div className="kpi-sub num">
            {isInitialLoading ? (
              'Syncing…'
            ) : isUnavailable ? (
              'RPC unavailable'
            ) : user.address ? (
              <>
                Your balance:{' '}
                <span translate="no">{formatTokenAmount(user.shares, 18, 4)} cvLP</span>
              </>
            ) : (
              'ERC-20 vault share (cvLP)'
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="kpi-fee-split">
          <div className="kpi-label">Active Hook Fee</div>
          <div className="kpi-value">
            {isInitialLoading ? (
              <span className="skeleton" aria-label="Loading Fee Split" />
            ) : isUnavailable ? (
              '—'
            ) : (
              `${(hook.hookFeeBps / 100).toFixed(2)}% Hook Fee`
            )}
          </div>
          <div className="kpi-sub num">
            {isInitialLoading ? (
              'Syncing…'
            ) : isUnavailable ? (
              'RPC unavailable'
            ) : (
              <>
                {formatNumber(hook.curatorShareBps / 100, 0)}% Curator /{' '}
                {formatNumber(vaultShareLpBps / 100, 0)}% Vault (in-range only)
              </>
            )}
          </div>
        </div>
      </section>

      <RangeVisualizer
        state={state}
        priceInverted={priceInverted}
        onTogglePriceInvert={onTogglePriceInvert}
      />
    </div>
  );
}
