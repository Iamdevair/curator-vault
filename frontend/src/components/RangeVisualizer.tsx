import { ArrowLeftRight } from 'lucide-react';
import { formatUsdOrRatio } from '../lib/format';
import { tickToPrice } from '../lib/v4Math';
import type { ProtocolState } from '../types';

export interface RangeVisualizerProps {
  state: ProtocolState;
  priceInverted: boolean;
  onTogglePriceInvert: () => void;
}

export function RangeVisualizer({
  state,
  priceInverted,
  onTogglePriceInvert,
}: RangeVisualizerProps) {
  const { pool, vault, hook, loading, rpcError, lastUpdatedBlock } = state;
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
    statusLabel = 'Idle';
    statusClass = 'pill';
  } else if (isInRange) {
    statusLabel = 'In Range';
    statusClass = 'pill success';
  } else if (hasLoaded) {
    statusLabel = 'Out of Range';
    statusClass = 'pill danger';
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

  // Light theme Sky Blue (In Range) vs Red (Out of Range)
  const bandStroke = isInRange ? '#0EA5E9' : '#DC2626';
  const bandFill = isInRange ? 'rgba(14, 165, 233, 0.18)' : 'rgba(220, 38, 38, 0.12)';
  const spotColor = isInRange || isUninitialized ? '#0284C7' : '#DC2626';

  const svgDescription = !hasLoaded
    ? 'Pool spot price and vault liquidity range awaiting Ethereum Sepolia data.'
    : isUninitialized
      ? `Spot price is ${formatUsdOrRatio(spotPrice, unitLabel, 6)}. Vault has no active liquidity position yet.`
      : `Spot price is ${formatUsdOrRatio(spotPrice, unitLabel, 6)}. Vault range is [${vault.tickLower}, ${vault.tickUpper}), status ${statusLabel}.`;

  return (
    <section
      aria-labelledby="range-viz-heading"
      className="card range-card"
      data-testid="range-visualizer"
    >
      <div className="range-header">
        <div className="range-title-group">
          <h2 id="range-viz-heading" style={{ fontSize: '1.1rem' }}>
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
                <span translate="no">{formatUsdOrRatio(spotPrice, unitLabel, 4)}</span>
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
            <span>Invert</span>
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
            rx={8}
            fill="#E0F2FE"
            stroke="rgba(14, 165, 233, 0.35)"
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
                rx={6}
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
                strokeWidth={2.5}
              />
              <line
                x1={bandRight}
                y1={40}
                x2={bandRight}
                y2={92}
                stroke={bandStroke}
                strokeWidth={2.5}
              />

              {isCompressedBand ? (
                <g data-testid="range-compressed-bound-labels">
                  <text
                    x={compressedLabelX}
                    y={108}
                    textAnchor="middle"
                    fill="#0A0A0A"
                    fontSize="11"
                    fontWeight="700"
                  >
                    Ticks [{vault.tickLower}, {vault.tickUpper})
                  </text>
                  <text
                    x={compressedLabelX}
                    y={124}
                    textAnchor="middle"
                    fill="#334155"
                    fontSize="11"
                    fontWeight="500"
                  >
                    {formatUsdOrRatio(leftBoundPrice, '', 4)} to{' '}
                    {formatUsdOrRatio(rightBoundPrice, '', 4)}
                  </text>
                </g>
              ) : (
                <>
                  <text
                    x={Math.max(railLeft, Math.min(railRight - 80, bandLeft))}
                    y={108}
                    fill="#0A0A0A"
                    fontSize="11"
                    fontWeight="700"
                  >
                    Tick {leftBoundTick}
                  </text>
                  <text
                    x={Math.max(railLeft, Math.min(railRight - 80, bandLeft))}
                    y={124}
                    fill="#334155"
                    fontSize="11"
                    fontWeight="500"
                  >
                    {formatUsdOrRatio(leftBoundPrice, '', 4)}
                  </text>

                  <text
                    x={Math.min(railRight, Math.max(railLeft + 80, bandRight))}
                    y={108}
                    textAnchor="end"
                    fill="#0A0A0A"
                    fontSize="11"
                    fontWeight="700"
                  >
                    Tick {rightBoundTick}
                  </text>
                  <text
                    x={Math.min(railRight, Math.max(railLeft + 80, bandRight))}
                    y={124}
                    textAnchor="end"
                    fill="#334155"
                    fontSize="11"
                    fontWeight="500"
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
              rx={6}
              fill="none"
              stroke="rgba(10, 10, 10, 0.25)"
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
                stroke={spotColor}
                strokeWidth={3}
                strokeLinecap="round"
              />
              <circle
                cx={spotX}
                cy={66}
                r={6}
                fill={spotColor}
                stroke="#FFFFFF"
                strokeWidth={2.5}
              />
              <text
                x={Math.max(76, Math.min(564, spotX))}
                y={20}
                textAnchor="middle"
                fill={spotColor}
                fontSize="12"
                fontWeight="700"
              >
                Spot {formatUsdOrRatio(spotPrice, '', 4)}
              </text>
            </g>
          )}
        </svg>
      </div>
    </section>
  );
}
