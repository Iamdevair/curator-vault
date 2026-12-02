import { ArrowLeftRight, ExternalLink } from 'lucide-react';
import { formatTimestamp, formatTokenAmount, formatUsdOrRatio, getTxUrl, shortenAddress } from '../lib/format';
import { tickToPrice } from '../lib/v4Math';
import type { ProtocolState } from '../types';

export interface RangeVisualizerProps {
  state: ProtocolState;
  priceInverted: boolean;
  onTogglePriceInvert: () => void;
}

function formatLiquidityCompact(val: bigint): string {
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

export function RangeVisualizer({
  state,
  priceInverted,
  onTogglePriceInvert,
}: RangeVisualizerProps) {
  const { pool, vault, hook, events, loading, rpcError, lastUpdatedBlock, lastUpdatedAt } = state;
  const isInitialLoading = loading && lastUpdatedBlock === null;
  const isUnavailable = lastUpdatedBlock === null && rpcError !== null;
  const hasLoaded = lastUpdatedBlock !== null;

  const isUninitialized = hasLoaded && vault.activeLiquidity === 0n;
  const isInRange = hasLoaded && vault.activeLiquidity > 0n && hook.isVaultInRange;

  let statusLabel = 'Loading…';
  let statusClass = 'pill';
  if (isUnavailable) {
    statusLabel = 'Unavailable';
    statusClass = 'pill danger';
  } else if (isUninitialized) {
    statusLabel = 'Uninitialized / Idle';
    statusClass = 'pill';
  } else if (isInRange) {
    statusLabel = 'In Range';
    statusClass = 'pill success';
  } else if (hasLoaded) {
    statusLabel = 'Out of Range';
    statusClass = 'pill warning';
  }

  const spotPrice = hasLoaded ? tickToPrice(pool.tick, priceInverted) : null;
  const unitLabel = priceInverted
    ? `${vault.symbol0} per ${vault.symbol1}`
    : `${vault.symbol1} per ${vault.symbol0}`;

  // SVG plot geometry
  const railLeft = 32;
  const railRight = 608;
  const railWidth = railRight - railLeft;

  const hasRange = hasLoaded && vault.activeLiquidity > 0n;
  const minVal = hasRange ? Math.min(vault.tickLower, pool.tick) : pool.tick - 600;
  const maxVal = hasRange ? Math.max(vault.tickUpper, pool.tick) : pool.tick + 600;
  const span = Math.max(1, maxVal - minVal);
  const pad = hasRange ? Math.max(300, Math.round(span * 0.25)) : 0;
  const minPlot = minVal - pad;
  const maxPlot = maxVal + pad;
  const plotSpan = Math.max(1, maxPlot - minPlot);

  const tickToX = (tick: number): number => {
    const ratio = priceInverted
      ? (maxPlot - tick) / plotSpan
      : (tick - minPlot) / plotSpan;
    const clamped = Math.max(0, Math.min(1, ratio));
    return railLeft + clamped * railWidth;
  };

  const spotX = hasLoaded ? tickToX(pool.tick) : railLeft + railWidth / 2;
  const lowerTickX = tickToX(vault.tickLower);
  const upperTickX = tickToX(vault.tickUpper);
  const bandLeft = Math.min(lowerTickX, upperTickX);
  const bandRight = Math.max(lowerTickX, upperTickX);
  const bandWidth = Math.max(2, bandRight - bandLeft);

  const leftBoundTick = priceInverted ? vault.tickUpper : vault.tickLower;
  const rightBoundTick = priceInverted ? vault.tickLower : vault.tickUpper;
  const leftBoundPrice = tickToPrice(leftBoundTick, priceInverted);
  const rightBoundPrice = tickToPrice(rightBoundTick, priceInverted);
  const isCompressedBand = bandRight - bandLeft < 175;
  const compressedLabelX = Math.max(
    railLeft + 96,
    Math.min(railRight - 96, (bandLeft + bandRight) / 2),
  );

  const bandStroke = isInRange ? '#34D399' : '#FBBF24';
  const bandFill = isInRange ? 'rgba(52, 211, 153, 0.22)' : 'rgba(251, 191, 36, 0.22)';

  const svgDescription = !hasLoaded
    ? 'Pool spot price and vault liquidity range awaiting Ethereum Sepolia data.'
    : isUninitialized
      ? `Spot tick is ${pool.tick} (${formatUsdOrRatio(spotPrice, unitLabel, 6)}). Vault has no active concentrated liquidity position initialized.`
      : `Spot tick is ${pool.tick} (${formatUsdOrRatio(spotPrice, unitLabel, 6)}). Vault range is [${vault.tickLower}, ${vault.tickUpper}), status ${statusLabel}.`;

  const visibleEvents = events.slice(0, 8);

  return (
    <section
      aria-labelledby="range-viz-heading"
      className="card range-card"
      data-testid="range-visualizer"
    >
      <div className="range-header">
        <div className="range-title-group">
          <h2 id="range-viz-heading" style={{ fontSize: '1.12rem' }}>
            Pool Spot Price &amp; Vault Range
          </h2>
          <span className={statusClass} data-testid="vault-range-status">
            {statusLabel}
          </span>
        </div>

        <div className="range-spot-controls">
          <div className="spot-price-readout num" data-testid="spot-price-readout">
            {isInitialLoading ? (
              <span className="skeleton" style={{ width: '140px' }} />
            ) : isUnavailable ? (
              <span>—</span>
            ) : (
              <>
                <span>Spot:</span>
                <span translate="no">
                  {formatUsdOrRatio(spotPrice, unitLabel, 6)}
                </span>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                  (tick {pool.tick})
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            className="btn sm"
            data-testid="price-invert-btn"
            aria-pressed={priceInverted}
            onClick={onTogglePriceInvert}
          >
            <ArrowLeftRight size={14} aria-hidden="true" />
            <span>Invert Price</span>
          </button>
        </div>
      </div>

      <div className="range-svg-wrap">
        <svg
          viewBox="0 0 640 136"
          role="img"
          aria-labelledby="range-viz-svg-title range-viz-svg-desc"
          className="range-svg"
        >
          <title id="range-viz-svg-title">Vault Concentrated Liquidity Range</title>
          <desc id="range-viz-svg-desc">{svgDescription}</desc>

          {/* Base pool tick rail */}
          <rect
            x={railLeft}
            y={52}
            width={railWidth}
            height={28}
            rx={6}
            fill="#1B2638"
            stroke="rgba(159, 177, 200, 0.58)"
            strokeWidth={1.5}
          />

          {/* Vault range band */}
          {hasRange ? (
            <g>
              <rect
                x={bandLeft}
                y={48}
                width={bandWidth}
                height={36}
                rx={4}
                fill={bandFill}
                stroke={bandStroke}
                strokeWidth={2}
              />
              <line
                x1={bandLeft}
                y1={40}
                x2={bandLeft}
                y2={92}
                stroke={bandStroke}
                strokeWidth={2}
              />
              <line
                x1={bandRight}
                y1={40}
                x2={bandRight}
                y2={92}
                stroke={bandStroke}
                strokeWidth={2}
              />

              {isCompressedBand ? (
                <g data-testid="range-compressed-bound-labels">
                  <text
                    x={compressedLabelX}
                    y={108}
                    textAnchor="middle"
                    fill="#F1F5F9"
                    fontSize="11"
                    fontWeight="600"
                  >
                    Ticks [{vault.tickLower}, {vault.tickUpper})
                  </text>
                  <text
                    x={compressedLabelX}
                    y={124}
                    textAnchor="middle"
                    fill="#9FB1C8"
                    fontSize="11"
                  >
                    {formatUsdOrRatio(leftBoundPrice, '', 4)} to{' '}
                    {formatUsdOrRatio(rightBoundPrice, '', 4)}
                  </text>
                </g>
              ) : (
                <>
                  {/* Left bound labels */}
                  <text
                    x={Math.max(railLeft, Math.min(railRight - 80, bandLeft))}
                    y={108}
                    fill="#F1F5F9"
                    fontSize="11"
                    fontWeight="600"
                  >
                    Tick {leftBoundTick}
                  </text>
                  <text
                    x={Math.max(railLeft, Math.min(railRight - 80, bandLeft))}
                    y={124}
                    fill="#9FB1C8"
                    fontSize="11"
                  >
                    {formatUsdOrRatio(leftBoundPrice, '', 4)}
                  </text>

                  {/* Right bound labels */}
                  <text
                    x={Math.min(railRight, Math.max(railLeft + 80, bandRight))}
                    y={108}
                    textAnchor="end"
                    fill="#F1F5F9"
                    fontSize="11"
                    fontWeight="600"
                  >
                    Tick {rightBoundTick}
                  </text>
                  <text
                    x={Math.min(railRight, Math.max(railLeft + 80, bandRight))}
                    y={124}
                    textAnchor="end"
                    fill="#9FB1C8"
                    fontSize="11"
                  >
                    {formatUsdOrRatio(rightBoundPrice, '', 4)}
                  </text>
                </>
              )}
            </g>
          ) : (
            <rect
              x={railLeft + 48}
              y={52}
              width={railWidth - 96}
              height={28}
              rx={4}
              fill="none"
              stroke="rgba(159, 177, 200, 0.45)"
              strokeDasharray="6 4"
              strokeWidth={1.5}
            />
          )}

          {/* Spot price needle */}
          {hasLoaded && (
            <g>
              <line
                x1={spotX}
                y1={28}
                x2={spotX}
                y2={92}
                stroke="#38BDF8"
                strokeWidth={3}
                strokeLinecap="round"
              />
              <circle cx={spotX} cy={66} r={5} fill="#38BDF8" stroke="#0D131C" strokeWidth={2} />
              <text
                x={Math.max(76, Math.min(564, spotX))}
                y={20}
                textAnchor="middle"
                fill="#38BDF8"
                fontSize="12"
                fontWeight="700"
              >
                Spot {pool.tick} ({formatUsdOrRatio(spotPrice, '', 4)})
              </text>
            </g>
          )}
        </svg>
      </div>

      <dl className="range-telemetry-grid">
        <div className="telemetry-cell">
          <dt>Vault Tick &amp; Price Bounds</dt>
          <dd className="num">
            {isInitialLoading ? (
              <span className="skeleton" />
            ) : !hasLoaded ? (
              '—'
            ) : isUninitialized ? (
              'No active position'
            ) : (
              <>
                [{vault.tickLower}, {vault.tickUpper}) (
                {formatUsdOrRatio(leftBoundPrice, '', 4)} to{' '}
                {formatUsdOrRatio(rightBoundPrice, '', 4)})
              </>
            )}
          </dd>
        </div>

        <div className="telemetry-cell">
          <dt>Active vs. Pool Liquidity</dt>
          <dd className="num">
            {isInitialLoading ? (
              <span className="skeleton" />
            ) : !hasLoaded ? (
              '—'
            ) : (
              <>
                {formatLiquidityCompact(vault.activeLiquidity)} /{' '}
                {formatLiquidityCompact(pool.poolLiquidity)}
              </>
            )}
          </dd>
        </div>

        <div className="telemetry-cell">
          <dt>Vault Idle Balances</dt>
          <dd className="num">
            {isInitialLoading ? (
              <span className="skeleton" />
            ) : !hasLoaded ? (
              '—'
            ) : (
              <span translate="no">
                {formatTokenAmount(vault.idle0, 18, 4)} {vault.symbol0},{' '}
                {formatTokenAmount(vault.idle1, 18, 4)} {vault.symbol1}
              </span>
            )}
          </dd>
        </div>

        <div className="telemetry-cell">
          <dt>Claimable Vault Hook Fees</dt>
          <dd className="num">
            {isInitialLoading ? (
              <span className="skeleton" />
            ) : !hasLoaded ? (
              '—'
            ) : (
              <span translate="no">
                {formatTokenAmount(hook.claimableVaultFees0, 18, 4)} {vault.symbol0},{' '}
                {formatTokenAmount(hook.claimableVaultFees1, 18, 4)} {vault.symbol1}
              </span>
            )}
          </dd>
        </div>

        <div className="telemetry-cell">
          <dt>Claimable Curator Fees</dt>
          <dd className="num">
            {isInitialLoading ? (
              <span className="skeleton" />
            ) : !hasLoaded ? (
              '—'
            ) : (
              <span translate="no">
                {formatTokenAmount(hook.claimableCuratorFees0, 18, 4)} {vault.symbol0},{' '}
                {formatTokenAmount(hook.claimableCuratorFees1, 18, 4)} {vault.symbol1}
              </span>
            )}
          </dd>
        </div>

        <div className="telemetry-cell">
          <dt>Last Sepolia Sync</dt>
          <dd className="num">
            {isInitialLoading ? (
              <span className="skeleton" />
            ) : !hasLoaded ? (
              '—'
            ) : (
              <>
                Block #{lastUpdatedBlock.toString()} ({formatTimestamp(lastUpdatedAt)})
              </>
            )}
          </dd>
        </div>
      </dl>

      <div className="disclosure-box" data-testid="total-assets-disclosure">
        <strong>Accounting disclosure:</strong>{' '}
        <span className="mono" style={{ fontSize: '0.82rem' }}>
          totalAssets()
        </span>{' '}
        reports active position principal plus idle balances only; uncollected Uniswap v4 LP fees
        and unclaimed <span translate="no">CuratorHook</span> vault fees (
        <span className="num" translate="no">
          {hasLoaded ? formatTokenAmount(hook.claimableVaultFees0, 18, 4) : '—'} {vault.symbol0}
        </span>
        ,{' '}
        <span className="num" translate="no">
          {hasLoaded ? formatTokenAmount(hook.claimableVaultFees1, 18, 4) : '—'} {vault.symbol1}
        </span>
        ) are accrued into vault reserves when <span className="mono">compound()</span>,{' '}
        <span className="mono">deposit()</span>, <span className="mono">withdraw()</span>, or{' '}
        <span className="mono">rebalance()</span> executes.
      </div>

      <div className="events-block">
        <div className="events-header">
          <h3 style={{ fontSize: '0.96rem' }}>Recent Pool &amp; Vault Activity</h3>
          <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Bounded 2,000-block Sepolia lookback
          </span>
        </div>

        <div data-testid="recent-events-list">
          {visibleEvents.length === 0 ? (
            <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>
              No vault, hook, or pool events found within the latest 2,000 Sepolia blocks.
            </p>
          ) : (
            <ul className="events-list">
              {visibleEvents.map((evt) => (
                <li key={evt.id} className="event-row">
                  <div className="event-main">
                    <span className="pill accent" style={{ minHeight: '26px', padding: '2px 10px' }}>
                      {evt.kind}
                    </span>
                    <span className="num">{evt.summary}</span>
                  </div>
                  <div className="event-meta num">
                    <span>Block #{evt.blockNumber.toString()}</span>
                    <a
                      href={getTxUrl(evt.txHash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mono"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <span translate="no">{shortenAddress(evt.txHash, 4)}</span>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
