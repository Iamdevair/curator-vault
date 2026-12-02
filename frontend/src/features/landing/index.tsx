import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  ArrowLeftRight,
  Droplets,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type { ProtocolState, RouteTab } from '../../types';

export interface LandingPageProps {
  state: ProtocolState;
  onNavigateTab: (tab: RouteTab) => void;
}

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const;

export function LandingPage({ state, onNavigateTab }: LandingPageProps) {
  const [simMode, setSimMode] = useState<'in-range' | 'out-of-range'>('in-range');
  const isSimInRange = simMode === 'in-range';
  const liveInRange = state.hook.isVaultInRange;

  return (
    <div className="landing-page" data-testid="landing-page">
      {/* 1. HERO: Interactive Live Visual + Minimal Pitch */}
      <section className="landing-hero">
        <motion.div
          className="landing-hero-copy"
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: REVEAL_EASE }}
        >
          <div className="landing-live-chip">
            <span
              className={`landing-dot ${liveInRange ? 'sky' : 'red'}`}
              aria-hidden="true"
            />
            <span>
              Live on Sepolia — Vault is{' '}
              <strong>{liveInRange ? 'In Range' : 'Out of Range'}</strong>
            </span>
          </div>

          <h2 className="landing-headline">
            Curators get paid only when your liquidity is in range.
          </h2>

          <p className="landing-subhead">
            Uniswap v4 active liquidity vault enforced on-chain by CuratorHook.
          </p>

          <div className="landing-cta-row">
            <motion.button
              type="button"
              className="btn primary landing-cta-primary"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onNavigateTab('vault')}
              data-testid="landing-launch-vault"
            >
              <span>Open Vault</span>
              <ArrowRight size={17} aria-hidden="true" />
            </motion.button>

            <motion.button
              type="button"
              className="btn landing-cta-secondary"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onNavigateTab('swap')}
              data-testid="landing-try-swap"
            >
              <ArrowLeftRight size={16} aria-hidden="true" />
              <span>Try Swap</span>
            </motion.button>
          </div>
        </motion.div>

        {/* Interactive Animated Hook Graphic */}
        <motion.div
          className="landing-hero-visual"
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.6, delay: 0.1, ease: REVEAL_EASE }}
        >
          <div className="sim-toggle-bar" role="group" aria-label="Simulate pool price state">
            <button
              type="button"
              className={`sim-toggle-btn ${isSimInRange ? 'active-sky' : ''}`}
              onClick={() => setSimMode('in-range')}
            >
              In Range
            </button>
            <button
              type="button"
              className={`sim-toggle-btn ${!isSimInRange ? 'active-red' : ''}`}
              onClick={() => setSimMode('out-of-range')}
            >
              Out of Range
            </button>
          </div>

          <svg
            viewBox="0 0 540 250"
            className="landing-svg"
            role="img"
            aria-label={
              isSimInRange
                ? 'Price inside vault range: 0.20% hook fee split 50/50 between curator and vault'
                : 'Price outside vault range: 0% hook fee, curator earns nothing until rebalance'
            }
          >
            {/* Background Grid Lines */}
            <line x1="36" y1="92" x2="504" y2="92" stroke="#E0F2FE" strokeWidth="2" />
            <line x1="150" y1="42" x2="150" y2="142" stroke="#E0F2FE" strokeWidth="1.5" strokeDasharray="4 4" />
            <line x1="390" y1="42" x2="390" y2="142" stroke="#E0F2FE" strokeWidth="1.5" strokeDasharray="4 4" />

            {/* Price Rail */}
            <rect x="36" y="84" width="468" height="16" rx="8" fill="#E0F2FE" />

            {/* Active Vault Range Window */}
            <motion.rect
              x="150"
              y="66"
              width="240"
              height="52"
              rx="12"
              animate={{
                fill: isSimInRange ? 'rgba(14, 165, 233, 0.16)' : 'rgba(220, 38, 38, 0.08)',
                stroke: isSimInRange ? '#0EA5E9' : '#DC2626',
              }}
              transition={{ duration: 0.35 }}
              strokeWidth="2.5"
            />

            <text
              x="270"
              y="54"
              textAnchor="middle"
              fontSize="12"
              fontWeight="600"
              fill={isSimInRange ? '#0284C7' : '#DC2626'}
            >
              Vault Active Range [tickLower, tickUpper]
            </text>

            {/* Animated Live Price Marker */}
            <motion.g
              animate={{ x: isSimInRange ? 270 : 455 }}
              transition={{ type: 'spring', stiffness: 180, damping: 20 }}
            >
              <line
                x1="0"
                y1="60"
                x2="0"
                y2="128"
                stroke={isSimInRange ? '#0A0A0A' : '#DC2626'}
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle
                cx="0"
                cy="92"
                r="10"
                fill={isSimInRange ? '#0EA5E9' : '#DC2626'}
                stroke="#FFFFFF"
                strokeWidth="3"
              />
              <rect
                x="-38"
                y="132"
                width="76"
                height="24"
                rx="12"
                fill={isSimInRange ? '#0A0A0A' : '#DC2626'}
              />
              <text
                x="0"
                y="148"
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fill="#FFFFFF"
              >
                Spot Price
              </text>
            </motion.g>

            {/* Fee Flow Outcome Cards inside SVG */}
            <motion.g
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25 }}
            >
              {/* Left Outcome: Curator */}
              <rect
                x="48"
                y="176"
                width="206"
                height="58"
                rx="12"
                fill={isSimInRange ? '#F0F9FF' : '#FEF2F2'}
                stroke={isSimInRange ? '#0EA5E9' : '#DC2626'}
                strokeWidth="1.8"
              />
              <text x="68" y="199" fontSize="11" fontWeight="600" fill="#334155">
                Curator Fee
              </text>
              <text
                x="68"
                y="221"
                fontSize="16"
                fontWeight="700"
                fill={isSimInRange ? '#0284C7' : '#DC2626'}
              >
                {isSimInRange ? '50% of 0.20% Hook Fee' : '$0 — Out of Range'}
              </text>

              {/* Right Outcome: Vault Depositors */}
              <rect
                x="286"
                y="176"
                width="206"
                height="58"
                rx="12"
                fill={isSimInRange ? '#F0F9FF' : '#F8FAFC'}
                stroke={isSimInRange ? '#0EA5E9' : '#CBD5E1'}
                strokeWidth="1.8"
              />
              <text x="306" y="199" fontSize="11" fontWeight="600" fill="#334155">
                Vault Depositors
              </text>
              <text
                x="306"
                y="221"
                fontSize="16"
                fontWeight="700"
                fill={isSimInRange ? '#0A0A0A' : '#334155'}
              >
                {isSimInRange ? '50% Yield Boost' : 'No Fee Charged'}
              </text>
            </motion.g>
          </svg>
        </motion.div>
      </section>

      {/* 2. THE PROBLEM (Visual-First) */}
      <motion.section
        className="landing-section"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.5, ease: REVEAL_EASE }}
      >
        <div className="landing-section-head">
          <span className="landing-tag red">The Problem</span>
          <h3>When price moves, passive LPs earn $0 — old vaults still charge.</h3>
        </div>

        <div className="landing-compare-grid">
          <div className="landing-visual-card problem">
            <div className="landing-card-icon red">
              <XCircle size={22} aria-hidden="true" />
            </div>
            <h4>Price leaves the range</h4>
            <svg viewBox="0 0 320 110" className="mini-svg" aria-hidden="true">
              <rect x="16" y="48" width="288" height="10" rx="5" fill="#FEE2E2" />
              <rect x="44" y="32" width="106" height="42" rx="8" fill="#FFFFFF" stroke="#DC2626" strokeWidth="2" strokeDasharray="5 4" />
              <text x="97" y="57" textAnchor="middle" fontSize="11" fontWeight="700" fill="#DC2626">
                Idle: 0% Yield
              </text>
              <motion.circle
                cy="53"
                r="9"
                fill="#DC2626"
                animate={{ cx: [180, 272, 180] }}
                transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
              />
              <text x="230" y="92" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0A0A0A">
                Market trading elsewhere
              </text>
            </svg>
          </div>

          <div className="landing-visual-card problem">
            <div className="landing-card-icon red">
              <Lock size={22} aria-hidden="true" />
            </div>
            <h4>Flat fees &amp; lock-in</h4>
            <svg viewBox="0 0 320 110" className="mini-svg" aria-hidden="true">
              <rect x="24" y="20" width="272" height="32" rx="8" fill="#FEF2F2" stroke="#DC2626" strokeWidth="1.5" />
              <text x="40" y="40" fontSize="12" fontWeight="700" fill="#DC2626">
                Manager Fee: Charged Anyway
              </text>
              <rect x="24" y="64" width="272" height="32" rx="8" fill="#FFFFFF" stroke="#0A0A0A" strokeWidth="1.5" />
              <text x="40" y="84" fontSize="12" fontWeight="600" fill="#0A0A0A">
                Withdrawals: Waiting on Manager
              </text>
            </svg>
          </div>
        </div>
      </motion.section>

      {/* 3. THE SOLUTION (3 Visual Pillars) */}
      <motion.section
        className="landing-section"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.5, ease: REVEAL_EASE }}
      >
        <div className="landing-section-head">
          <span className="landing-tag sky">The Solution</span>
          <h3>CuratorHook enforces alignment on every swap.</h3>
        </div>

        <div className="landing-pillars-grid">
          <motion.div
            className="landing-pillar-card"
            whileHover={{ y: -4 }}
            transition={{ duration: 0.2 }}
          >
            <div className="landing-card-icon sky">
              <ShieldCheck size={22} aria-hidden="true" />
            </div>
            <h4>In-Range = Paid</h4>
            <div className="pillar-metric sky">0.20% Hook Fee</div>
            <p>Split 50% Curator / 50% Vault only when active liquidity covers spot price.</p>
          </motion.div>

          <motion.div
            className="landing-pillar-card"
            whileHover={{ y: -4 }}
            transition={{ duration: 0.2 }}
          >
            <div className="landing-card-icon red">
              <RefreshCw size={22} aria-hidden="true" />
            </div>
            <h4>Out-of-Range = $0</h4>
            <div className="pillar-metric red">0% Fee</div>
            <p>Curator earns nothing until they rebalance liquidity back into range.</p>
          </motion.div>

          <motion.div
            className="landing-pillar-card"
            whileHover={{ y: -4 }}
            transition={{ duration: 0.2 }}
          >
            <div className="landing-card-icon black">
              <LockOpen size={22} aria-hidden="true" />
            </div>
            <h4>Always Liquid</h4>
            <div className="pillar-metric black">Permissionless Exit</div>
            <p>Depositors withdraw anytime, even if the curator is offline.</p>
          </motion.div>

          <motion.div
            className="landing-pillar-card"
            whileHover={{ y: -4 }}
            transition={{ duration: 0.2 }}
          >
            <div className="landing-card-icon sky">
              <Users size={22} aria-hidden="true" />
            </div>
            <h4>Open Pool</h4>
            <div className="pillar-metric sky">Public LPs Welcome</div>
            <p>No walled garden. Anyone can LP alongside CuratorVault in the same pool.</p>
          </motion.div>
        </div>
      </motion.section>

      {/* 4. QUICK START STRIP */}
      <motion.section
        className="landing-footer-cta"
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.45, ease: REVEAL_EASE }}
      >
        <div>
          <h3>Try it live on Ethereum Sepolia</h3>
          <p>Mint demo tokens, deposit into the vault, and swap to watch CuratorHook in action.</p>
        </div>
        <div className="landing-cta-row">
          <button
            type="button"
            className="btn"
            onClick={() => onNavigateTab('faucet')}
          >
            <Droplets size={16} aria-hidden="true" />
            <span>Get Demo Tokens</span>
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => onNavigateTab('vault')}
          >
            <span>Enter Vault</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </motion.section>
    </div>
  );
}
