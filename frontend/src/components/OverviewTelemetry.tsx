import { formatNumber, formatTokenAmount } from '../lib/format';
import { computeSharePrice } from '../lib/v4Math';
import type { ProtocolState } from '../types';
import { RangeVisualizer } from './RangeVisualizer';

export interface OverviewTelemetryProps {
  state: ProtocolState;
  priceInverted: boolean;
  onTogglePriceInvert: () => void;
}

function formatLiquidityDisplay(val: bigint): string {
  if (val === 0n) return '0';
  const asNum = Number(val);
  if (Number.isFinite(asNum)) {
    return new Intl.NumberFormat('en-US', {
      notation: val >= 1_000_000n ? 'compact' : 'standard',
      maximumFractionDigits: 2,
    }).format(asNum);
  }
  return val.toString();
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

  let liquidityShareHeadline = '—';
  if (hasLoaded) {
    if (vault.activeLiquidity === 0n) {
      liquidityShareHeadline = '0.00% active (Uninitialized)';
    } else if (!hook.isVaultInRange) {
      liquidityShareHeadline = '0.00% active (Out of Range)';
    } else if (pool.poolLiquidity === 0n) {
      liquidityShareHeadline = '0.00% active';
    } else {
      const bps = Number((vault.activeLiquidity * 10_000n) / pool.poolLiquidity);
      const pct = Math.min(100, Math.max(0, bps / 100));
      liquidityShareHeadline = `${pct.toFixed(2)}% active`;
    }
  }

  return (
    <div className="overview-section">
      <section aria-label="Protocol Overview Metrics" data-testid="overview-kpis" className="kpi-grid">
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
          <div className="kpi-sub num">
            {isInitialLoading ? (
              'Syncing Sepolia state…'
            ) : isUnavailable ? (
              'Unavailable while RPC offline'
            ) : (
              <>
                {vault.activeLiquidity > 0n ? 'Active in pool' : 'Idle in vault'} | Idle:{' '}
                <span translate="no">
                  {formatTokenAmount(vault.idle0, 18, 2)} {vault.symbol0},{' '}
                  {formatTokenAmount(vault.idle1, 18, 4)} {vault.symbol1}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="kpi-pps">
          <div className="kpi-label">Share Price (PPS)</div>
          <div className="kpi-value">
            {isInitialLoading ? (
              <span className="skeleton" aria-label="Loading Share Price" />
            ) : isUnavailable ? (
              '—'
            ) : vault.totalSupply === 0n ? (
              'Unseeded (0 cvLP)'
            ) : (
              <span translate="no">
                1 cvLP = {formatNumber(pps?.pps0, 4)} {vault.symbol0} +{' '}
                {formatNumber(pps?.pps1, 6)} {vault.symbol1}
              </span>
            )}
          </div>
          <div className="kpi-sub num">
            {isInitialLoading ? (
              'Syncing supply…'
            ) : isUnavailable ? (
              'Unavailable while RPC offline'
            ) : (
              <>
                Total supply:{' '}
                <span translate="no">{formatTokenAmount(vault.totalSupply, 18, 4)} cvLP</span>
                {user.address ? (
                  <>
                    {' '}
                    | Yours:{' '}
                    <span translate="no">{formatTokenAmount(user.shares, 18, 4)} cvLP</span>
                  </>
                ) : null}
              </>
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="kpi-fee-split">
          <div className="kpi-label">Active Fee Split</div>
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
              'Syncing fee config…'
            ) : isUnavailable ? (
              'Unavailable while RPC offline'
            ) : (
              <>
                {formatNumber(hook.curatorShareBps / 100, 1)}% Curator /{' '}
                {formatNumber(vaultShareLpBps / 100, 1)}% Vault LPs /{' '}
                {formatNumber(pool.lpFee / 10_000, 2)}% Base Pool LP
              </>
            )}
          </div>
        </div>

        <div className="kpi-card" data-testid="kpi-liquidity-share">
          <div className="kpi-label">Pool Liquidity Share</div>
          <div className="kpi-value">
            {isInitialLoading ? (
              <span className="skeleton" aria-label="Loading Liquidity Share" />
            ) : isUnavailable ? (
              '—'
            ) : (
              liquidityShareHeadline
            )}
          </div>
          <div className="kpi-sub num">
            {isInitialLoading ? (
              'Syncing liquidity…'
            ) : isUnavailable ? (
              'Unavailable while RPC offline'
            ) : (
              <>
                Vault L: {formatLiquidityDisplay(vault.activeLiquidity)} / Pool L:{' '}
                {formatLiquidityDisplay(pool.poolLiquidity)}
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
