import { useId, useState } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { getAddress, isAddress } from 'viem';
import { ConfirmModal } from '../../components/ConfirmModal';
import {
  CONTRACTS,
  CURATOR_HOOK_ABI,
  CURATOR_VAULT_ABI,
  MAX_TICK,
  MIN_TICK,
  POOL_ID,
  SEPOLIA_CHAIN_ID,
  TICK_SPACING,
  ZERO_ADDRESS,
} from '../../contracts';
import { formatTokenAmount, shortenAddress } from '../../lib/format';
import { snapTickToSpacing, tickToPrice, validateTickRange } from '../../lib/v4Math';
import type { FeatureWorkspaceProps, TxStepDefinition } from '../../types';

const RANGE_PRESETS = [
  { label: '±300', halfWidth: 300 },
  { label: '±600', halfWidth: 600 },
  { label: '±1200', halfWidth: 1200 },
] as const;

function validateNonZeroAddress(raw: string, fieldName: string): {
  valid: boolean;
  address?: `0x${string}`;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false };
  }
  if (!isAddress(trimmed)) {
    return { valid: false, error: `${fieldName} must be a valid 20-byte EVM address.` };
  }
  if (trimmed.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    return { valid: false, error: `ZeroAddress: ${fieldName} cannot be ${ZERO_ADDRESS}.` };
  }
  return { valid: true, address: getAddress(trimmed) };
}

export function CuratorFeature({ state, wallet, txFlow }: FeatureWorkspaceProps) {
  const { pool, vault, hook, lastUpdatedBlock } = state;
  const loaded = lastUpdatedBlock !== null;

  const lowerTickId = useId();
  const upperTickId = useId();
  const recipientId = useId();
  const newCuratorId = useId();

  const [tickLowerStr, setTickLowerStr] = useState('-600');
  const [tickUpperStr, setTickUpperStr] = useState('600');
  const [claimRecipientStr, setClaimRecipientStr] = useState('');
  const [proposeCuratorStr, setProposeCuratorStr] = useState('');
  const [rebalanceModalOpen, setRebalanceModalOpen] = useState(false);

  const hookCurator =
    hook.curator && hook.curator !== ZERO_ADDRESS ? hook.curator : vault.curator;

  const isVaultCurator =
    Boolean(wallet.address) &&
    vault.curator !== ZERO_ADDRESS &&
    wallet.address?.toLowerCase() === vault.curator.toLowerCase();

  const isHookCurator =
    Boolean(wallet.address) &&
    hookCurator !== ZERO_ADDRESS &&
    wallet.address?.toLowerCase() === hookCurator.toLowerCase();

  const isPendingCurator =
    Boolean(wallet.address) &&
    vault.pendingCurator !== ZERO_ADDRESS &&
    wallet.address?.toLowerCase() === vault.pendingCurator.toLowerCase();

  const hasCuratorDesync =
    loaded &&
    hook.curator !== undefined &&
    hook.curator !== ZERO_ADDRESS &&
    vault.curator !== ZERO_ADDRESS &&
    hook.curator.toLowerCase() !== vault.curator.toLowerCase();

  const isSepoliaReady =
    wallet.isConnected &&
    !wallet.isWrongNetwork &&
    wallet.chainId === SEPOLIA_CHAIN_ID &&
    !txFlow.isBusy;

  const tickValidation = validateTickRange(tickLowerStr, tickUpperStr);

  const trimmedRecipient = claimRecipientStr.trim();
  const recipientCheck =
    trimmedRecipient === ''
      ? wallet.address
        ? { valid: true, address: getAddress(wallet.address) }
        : { valid: false, error: undefined }
      : validateNonZeroAddress(trimmedRecipient, 'Claim recipient');

  const proposeCheck = validateNonZeroAddress(proposeCuratorStr, 'Proposed curator');

  const hasClaimableCuratorFees =
    hook.claimableCuratorFees0 > 0n || hook.claimableCuratorFees1 > 0n;

  const canInitialize =
    isSepoliaReady &&
    loaded &&
    isVaultCurator &&
    vault.activeLiquidity === 0n &&
    tickValidation.valid;

  const canRebalance =
    isSepoliaReady &&
    loaded &&
    isVaultCurator &&
    vault.activeLiquidity > 0n &&
    tickValidation.valid;

  const canCompound =
    isSepoliaReady && loaded && isVaultCurator && vault.activeLiquidity > 0n;

  const canClaimFees =
    isSepoliaReady &&
    loaded &&
    isHookCurator &&
    hasClaimableCuratorFees &&
    recipientCheck.valid &&
    recipientCheck.address !== undefined;

  const canPropose =
    isSepoliaReady &&
    loaded &&
    isVaultCurator &&
    proposeCheck.valid &&
    proposeCheck.address !== undefined;

  const canAccept = isSepoliaReady && loaded && isPendingCurator;

  const applyRangePreset = (halfWidth: number | 'full') => {
    if (halfWidth === 'full') {
      setTickLowerStr(String(MIN_TICK));
      setTickUpperStr(String(MAX_TICK));
      return;
    }
    const center = snapTickToSpacing(pool.tick, TICK_SPACING);
    const lower = Math.max(MIN_TICK, center - halfWidth);
    const upper = Math.min(MAX_TICK, center + halfWidth);
    setTickLowerStr(String(lower));
    setTickUpperStr(String(upper));
  };

  const handleInitializePosition = async () => {
    if (!canInitialize || tickValidation.tickLower === undefined || tickValidation.tickUpper === undefined) {
      return;
    }
    const tl = tickValidation.tickLower;
    const tu = tickValidation.tickUpper;

    await txFlow.executeTx({
      label: 'Initialize Position',
      run: async ({ publicClient, walletClient, account }) => {
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'initializePosition',
          args: [tl, tu],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  const handleConfirmRebalance = async () => {
    if (!canRebalance || tickValidation.tickLower === undefined || tickValidation.tickUpper === undefined) {
      setRebalanceModalOpen(false);
      return;
    }
    const tl = tickValidation.tickLower;
    const tu = tickValidation.tickUpper;
    setRebalanceModalOpen(false);

    await txFlow.executeTx({
      label: 'Rebalance Position',
      run: async ({ publicClient, walletClient, account }) => {
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'rebalance',
          args: [tl, tu],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  const handleCompound = async () => {
    if (!canCompound) return;

    await txFlow.executeTx({
      label: 'Compound Fees',
      run: async ({ publicClient, walletClient, account }) => {
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'compound',
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  const handleClaimCuratorFees = async () => {
    if (!canClaimFees || !recipientCheck.address) return;
    const recipient = recipientCheck.address;
    const claim0 = hook.claimableCuratorFees0 > 0n;
    const claim1 = hook.claimableCuratorFees1 > 0n;

    const steps: TxStepDefinition[] = [];
    if (claim0) {
      steps.push({ id: 'claim0', label: `Claim ${vault.symbol0} Curator Fees` });
    }
    if (claim1) {
      steps.push({ id: 'claim1', label: `Claim ${vault.symbol1} Curator Fees` });
    }

    await txFlow.executeTx({
      label: 'Claim Curator Fees',
      steps,
      run: async ({ publicClient, walletClient, account, setStep }) => {
        let lastHash: `0x${string}` | undefined;
        let lastBlock: bigint | undefined;

        if (claim0) {
          setStep('claim0', 'active');
          const { request: req0 } = await publicClient.simulateContract({
            address: CONTRACTS.curatorHook,
            abi: CURATOR_HOOK_ABI,
            functionName: 'claimCuratorFees',
            args: [POOL_ID, CONTRACTS.token0, recipient],
            account,
          });
          const hash0 = await walletClient.writeContract(req0);
          if (claim1) {
            const receipt0 = await publicClient.waitForTransactionReceipt({ hash: hash0 });
            if (receipt0.status === 'reverted') {
              throw new Error(`Claim ${vault.symbol0} reverted (${hash0}).`);
            }
            setStep('claim0', 'completed', hash0);
            lastBlock = receipt0.blockNumber;
          } else {
            return hash0;
          }
          lastHash = hash0;
        }

        if (claim1) {
          setStep('claim1', 'active');
          const { request: req1 } = await publicClient.simulateContract({
            address: CONTRACTS.curatorHook,
            abi: CURATOR_HOOK_ABI,
            functionName: 'claimCuratorFees',
            args: [POOL_ID, CONTRACTS.token1, recipient],
            account,
          });
          const hash1 = await walletClient.writeContract(req1);
          return hash1;
        }

        if (!lastHash) {
          throw new Error('No claimable curator fees available.');
        }
        return { hash: lastHash, blockNumber: lastBlock };
      },
    });
  };

  const handleProposeCurator = async () => {
    if (!canPropose || !proposeCheck.address) return;
    const target = proposeCheck.address;

    const ok = await txFlow.executeTx({
      label: 'Propose Curator',
      run: async ({ publicClient, walletClient, account }) => {
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'proposeCurator',
          args: [target],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
    if (ok) {
      setProposeCuratorStr('');
    }
  };

  const handleAcceptCurator = async () => {
    if (!canAccept) return;

    await txFlow.executeTx({
      label: 'Accept Curator Role',
      run: async ({ publicClient, walletClient, account }) => {
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'acceptCurator',
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  return (
    <div className="card feature-stack" data-testid="feature-curator">
      <div>
        <div className="feature-header">
          <h2 style={{ fontSize: '1.15rem' }}>Curator Console</h2>
          <span
            className={`pill ${isVaultCurator ? 'success' : isPendingCurator ? 'warning' : ''}`}
          >
            {txFlow.isBusy
              ? 'Transaction Active'
              : isVaultCurator
                ? 'Active Curator Connected'
                : isPendingCurator
                  ? 'Pending Curator Connected'
                  : 'Read-Only Inspection'}
          </span>
        </div>

        <p className="feature-description" style={{ marginBottom: 0 }}>
          Inspect or manage vault liquidity deployment, range rebalancing, fee compounding, curator
          fee claims, and two-step curator handover.
        </p>
      </div>

      {hasCuratorDesync && (
        <div role="alert" className="banner warning" data-testid="curator-desync-banner">
          <div className="banner-copy">
            <AlertTriangle
              size={18}
              aria-hidden="true"
              style={{ flexShrink: 0, marginTop: '2px' }}
            />
            <div>
              <strong>Curator Desync / Mismatch Detected:</strong>{' '}
              <span className="mono" translate="no">
                CuratorVault.curator
              </span>{' '}
              ({shortenAddress(vault.curator, 6)}) does not match{' '}
              <span className="mono" translate="no">
                CuratorHook
              </span>{' '}
              curator ({shortenAddress(hookCurator, 6)}). Vault actions follow{' '}
              <span className="mono" translate="no">
                CuratorVault
              </span>
              , while fee claims check{' '}
              <span className="mono" translate="no">
                CuratorHook
              </span>
              .
            </div>
          </div>
        </div>
      )}

      {!isVaultCurator && (
        <div className="banner" data-testid="curator-viewer-banner">
          <div className="banner-copy">
            <Lock size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              {isPendingCurator ? (
                <>
                  <strong>Pending Curator Connected:</strong> Accept the curator handover below to
                  activate position management controls.
                </>
              ) : (
                <>
                  <strong>Read-Only Viewer Mode:</strong> Connect the active curator wallet (
                  <span className="mono" translate="no">
                    {loaded ? shortenAddress(vault.curator, 6) : '—'}
                  </span>
                  ) on Ethereum Sepolia to execute curator write operations.
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="summary-box">
        <div className="kv-list">
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Active Curator</span>
            <span className="mono" translate="no">
              {loaded ? shortenAddress(vault.curator, 6) : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Pending Curator</span>
            <span className="mono" translate="no">
              {loaded
                ? vault.pendingCurator === ZERO_ADDRESS
                  ? 'None'
                  : shortenAddress(vault.pendingCurator, 6)
                : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Active Vault Position</span>
            <span className="num" translate="no">
              {!loaded
                ? '—'
                : vault.activeLiquidity > 0n
                  ? `[${vault.tickLower}, ${vault.tickUpper}) · Pool Tick ${pool.tick}`
                  : `Uninitialized (0 active liquidity) · Pool Tick ${pool.tick}`}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Idle Vault Reserves</span>
            <span className="num" translate="no">
              {loaded
                ? `${formatTokenAmount(vault.idle0, 18, 4)} ${vault.symbol0} / ${formatTokenAmount(vault.idle1, 18, 4)} ${vault.symbol1}`
                : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Claimable Curator Fees</span>
            <span className="num" translate="no">
              {loaded
                ? `${formatTokenAmount(hook.claimableCuratorFees0, 18, 4)} ${vault.symbol0} / ${formatTokenAmount(hook.claimableCuratorFees1, 18, 4)} ${vault.symbol1}`
                : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Claimable Vault Yield Fees</span>
            <span className="num" translate="no">
              {loaded
                ? `${formatTokenAmount(hook.claimableVaultFees0, 18, 4)} ${vault.symbol0} / ${formatTokenAmount(hook.claimableVaultFees1, 18, 4)} ${vault.symbol1}`
                : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* 1. Position Deployment & Rebalancing */}
      <div className="subcard">
        <div className="input-well-header">
          <h3 style={{ fontSize: '1rem' }}>Range Deployment &amp; Rebalancing</h3>
          <span className="balance-meta">
            Spacing: <span className="num">{TICK_SPACING}</span> ticks
          </span>
        </div>

        <div className="chip-row" role="group" aria-label="Tick range presets">
          {RANGE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="chip-btn"
              onClick={() => applyRangePreset(preset.halfWidth)}
              disabled={txFlow.isBusy}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            className="chip-btn"
            onClick={() => applyRangePreset('full')}
            disabled={txFlow.isBusy}
          >
            Full Range
          </button>
        </div>

        <div className="row-2">
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={lowerTickId} className="form-label-row">
              <span>Lower Tick</span>
              {tickValidation.valid && tickValidation.tickLower !== undefined && (
                <span className="num">
                  ~{tickToPrice(tickValidation.tickLower).toPrecision(4)}
                </span>
              )}
            </label>
            <input
              id={lowerTickId}
              type="text"
              inputMode="numeric"
              className="input mono"
              value={tickLowerStr}
              onChange={(e) => setTickLowerStr(e.target.value)}
              disabled={txFlow.isBusy}
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={upperTickId} className="form-label-row">
              <span>Upper Tick</span>
              {tickValidation.valid && tickValidation.tickUpper !== undefined && (
                <span className="num">
                  ~{tickToPrice(tickValidation.tickUpper).toPrecision(4)}
                </span>
              )}
            </label>
            <input
              id={upperTickId}
              type="text"
              inputMode="numeric"
              className="input mono"
              value={tickUpperStr}
              onChange={(e) => setTickUpperStr(e.target.value)}
              disabled={txFlow.isBusy}
            />
          </div>
        </div>

        {!tickValidation.valid && tickValidation.error && (
          <p role="alert" className="field-error">
            {tickValidation.error}
          </p>
        )}

        {loaded && vault.activeLiquidity > 0n && (
          <p className="field-hint">
            Vault position is already initialized in{' '}
            <span className="mono">
              [{vault.tickLower}, {vault.tickUpper})
            </span>
            . Use <strong>Rebalance</strong> to move liquidity into a new tick range.
          </p>
        )}

        <div className="actions-row" style={{ marginTop: '4px' }}>
          <button
            type="button"
            className="btn primary"
            onClick={() => void handleInitializePosition()}
            disabled={!canInitialize}
          >
            Initialize Position
          </button>
          <button
            type="button"
            className="btn warning"
            onClick={() => setRebalanceModalOpen(true)}
            disabled={!canRebalance}
          >
            Rebalance
          </button>
        </div>
      </div>

      {/* 2. Compounding & Fee Claiming */}
      <div className="row-2">
        <div className="subcard">
          <h3 style={{ fontSize: '1rem' }}>Yield Compounding</h3>
          <p className="field-hint">
            Sweeps accrued Uniswap v4 LP fees plus{' '}
            <span className="mono" translate="no">
              CuratorHook
            </span>{' '}
            vault fees back into the active range.
          </p>
          <div className="actions-row" style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="btn primary cta-full"
              onClick={() => void handleCompound()}
              disabled={!canCompound}
            >
              Compound
            </button>
          </div>
        </div>

        <div className="subcard">
          <h3 style={{ fontSize: '1rem' }}>Curator Performance Fees</h3>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={recipientId} className="form-label-row">
              <span>Claim Recipient</span>
              <span className="balance-meta">Defaults to connected wallet</span>
            </label>
            <input
              id={recipientId}
              type="text"
              className="input mono"
              value={claimRecipientStr}
              onChange={(e) => setClaimRecipientStr(e.target.value)}
              placeholder={wallet.address ?? '0x…'}
              disabled={txFlow.isBusy}
              spellCheck={false}
            />
            {recipientCheck.error && (
              <p role="alert" className="field-error">
                {recipientCheck.error}
              </p>
            )}
          </div>
          <div className="actions-row" style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="btn success cta-full"
              onClick={() => void handleClaimCuratorFees()}
              disabled={!canClaimFees}
            >
              Claim Curator Fees
            </button>
          </div>
        </div>
      </div>

      {/* 3. Two-Step Curator Handover (Collapsed) */}
      <details className="disclosure-details">
        <summary className="disclosure-summary">
          <span>Curator Role Transfer (Optional)</span>
        </summary>
        <div className="disclosure-body">
          <div className="row-2">
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={newCuratorId} className="form-label-row">
              <span>Propose New Curator</span>
            </label>
            <input
              id={newCuratorId}
              type="text"
              className="input mono"
              value={proposeCuratorStr}
              onChange={(e) => setProposeCuratorStr(e.target.value)}
              placeholder="0x… new curator address"
              disabled={txFlow.isBusy}
              spellCheck={false}
            />
            {proposeCheck.error && (
              <p role="alert" className="field-error">
                {proposeCheck.error}
              </p>
            )}
            <div className="actions-row">
              <button
                type="button"
                className="btn"
                onClick={() => void handleProposeCurator()}
                disabled={!canPropose}
              >
                Propose Curator
              </button>
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <div className="form-label-row">
              <span>Accept Pending Handover</span>
            </div>
            <div className="disclosure-box">
              {vault.pendingCurator === ZERO_ADDRESS ? (
                'No pending curator proposal is currently active.'
              ) : (
                <>
                  Awaiting acceptance from{' '}
                  <span className="mono" translate="no">
                    {shortenAddress(vault.pendingCurator, 6)}
                  </span>
                  . Accepting atomically updates both{' '}
                  <span className="mono" translate="no">
                    CuratorVault
                  </span>{' '}
                  and{' '}
                  <span className="mono" translate="no">
                    CuratorHook
                  </span>
                  .
                </>
              )}
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn warning"
                onClick={() => void handleAcceptCurator()}
                disabled={!canAccept}
              >
                Accept Curator
              </button>
            </div>
          </div>
          </div>
        </div>
      </details>

      <ConfirmModal
        open={rebalanceModalOpen}
        title="Confirm Position Rebalance"
        description="Rebalancing exits the active Uniswap v4 liquidity position, collects accrued LP and hook vault fees, and redeploys liquidity into the new tick bounds."
        details={[
          {
            label: 'Current Range',
            value: `[${vault.tickLower}, ${vault.tickUpper})`,
          },
          {
            label: 'Target Range',
            value:
              tickValidation.tickLower !== undefined && tickValidation.tickUpper !== undefined
                ? `[${tickValidation.tickLower}, ${tickValidation.tickUpper})`
                : '—',
          },
          {
            label: 'Current Pool Tick',
            value: String(pool.tick),
          },
        ]}
        confirmLabel="Confirm Rebalance"
        tone="warning"
        loading={txFlow.isBusy}
        onConfirm={() => void handleConfirmRebalance()}
        onCancel={() => setRebalanceModalOpen(false)}
      />
    </div>
  );
}
