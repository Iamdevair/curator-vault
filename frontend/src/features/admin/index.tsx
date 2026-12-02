import { useEffect, useId, useState } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { getAddress, isAddress } from 'viem';
import { ConfirmModal, type ConfirmModalDetail } from '../../components/ConfirmModal';
import {
  CONTRACTS,
  CURATOR_HOOK_ABI,
  CURATOR_VAULT_ABI,
  FEE_BPS_MAX,
  POOL_ID,
  POOL_KEY,
  SEPOLIA_CHAIN_ID,
  SHARE_BPS_MAX,
  ZERO_ADDRESS,
} from '../../contracts';
import { shortenAddress } from '../../lib/format';
import type { FeatureWorkspaceProps } from '../../types';

type OwnershipTarget = 'vault' | 'hook';

type PendingAdminModal =
  | { kind: 'setFeeConfig'; hookFeeBps: number; curatorShareBps: number }
  | { kind: 'overrideCurator'; newCurator: `0x${string}` }
  | { kind: 'setHookCurator'; newCurator: `0x${string}` }
  | {
      kind: 'registerVault';
      vaultAddress: `0x${string}`;
      curatorAddress: `0x${string}`;
      hookFeeBps: number;
      curatorShareBps: number;
    }
  | { kind: 'transferOwnership'; target: OwnershipTarget; newOwner: `0x${string}` }
  | { kind: 'renounceOwnership'; target: OwnershipTarget };

function validateNonZeroAddress(raw: string, fieldLabel: string): {
  valid: boolean;
  address?: `0x${string}`;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false };
  }
  if (!isAddress(trimmed)) {
    return { valid: false, error: `${fieldLabel} must be a valid 20-byte EVM address.` };
  }
  if (trimmed.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    return { valid: false, error: `ZeroAddress: ${fieldLabel} cannot be ${ZERO_ADDRESS}.` };
  }
  return { valid: true, address: getAddress(trimmed) };
}

function validateBpsField(
  raw: string,
  max: number,
  errorWhenExceeds: string,
): { valid: boolean; value?: number; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { valid: false, error: 'Enter a non-negative whole integer in basis points.' };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) {
    return { valid: false, error: 'Basis points value is out of range.' };
  }
  if (num > max) {
    return { valid: false, error: errorWhenExceeds };
  }
  return { valid: true, value: num };
}

export function AdminFeature({ state, wallet, txFlow }: FeatureWorkspaceProps) {
  const { vault, hook, lastUpdatedBlock } = state;
  const loaded = lastUpdatedBlock !== null;

  const hookFeeId = useId();
  const curatorShareId = useId();
  const overrideCuratorId = useId();
  const hookCuratorId = useId();
  const registerVaultAddrId = useId();
  const registerCuratorAddrId = useId();
  const ownershipTargetId = useId();
  const newOwnerId = useId();

  const [feeTouched, setFeeTouched] = useState(false);
  const [hookFeeStr, setHookFeeStr] = useState('20');
  const [curatorShareStr, setCuratorShareStr] = useState('5000');

  const [overrideCuratorStr, setOverrideCuratorStr] = useState('');
  const [hookCuratorStr, setHookCuratorStr] = useState('');

  const [registerVaultAddrStr, setRegisterVaultAddrStr] = useState<string>(CONTRACTS.curatorVault);
  const [registerCuratorAddrStr, setRegisterCuratorAddrStr] = useState('');

  const [ownershipTarget, setOwnershipTarget] = useState<OwnershipTarget>('vault');
  const [newOwnerStr, setNewOwnerStr] = useState('');

  const [modalAction, setModalAction] = useState<PendingAdminModal | null>(null);

  useEffect(() => {
    if (loaded && !feeTouched) {
      setHookFeeStr(String(hook.hookFeeBps));
      setCuratorShareStr(String(hook.curatorShareBps));
    }
  }, [loaded, feeTouched, hook.hookFeeBps, hook.curatorShareBps]);

  useEffect(() => {
    if (loaded && !registerCuratorAddrStr && vault.curator !== ZERO_ADDRESS) {
      setRegisterCuratorAddrStr(vault.curator);
    }
  }, [loaded, registerCuratorAddrStr, vault.curator]);

  const isVaultOwner =
    Boolean(wallet.address) &&
    vault.owner !== ZERO_ADDRESS &&
    wallet.address?.toLowerCase() === vault.owner.toLowerCase();

  const isHookOwner =
    Boolean(wallet.address) &&
    hook.owner !== ZERO_ADDRESS &&
    wallet.address?.toLowerCase() === hook.owner.toLowerCase();

  useEffect(() => {
    if (!isVaultOwner && isHookOwner) {
      setOwnershipTarget('hook');
    } else if (isVaultOwner && !isHookOwner) {
      setOwnershipTarget('vault');
    }
  }, [isVaultOwner, isHookOwner]);

  const hookCurator =
    hook.curator && hook.curator !== ZERO_ADDRESS ? hook.curator : vault.curator;

  const hasCuratorDesync =
    loaded &&
    hook.curator !== undefined &&
    hook.curator !== ZERO_ADDRESS &&
    vault.curator !== ZERO_ADDRESS &&
    hook.curator.toLowerCase() !== vault.curator.toLowerCase();

  const isVaultRegistered = loaded && hook.registeredVault !== ZERO_ADDRESS;

  const isSepoliaReady =
    wallet.isConnected &&
    !wallet.isWrongNetwork &&
    wallet.chainId === SEPOLIA_CHAIN_ID &&
    !txFlow.isBusy;

  const hookFeeCheck = validateBpsField(
    hookFeeStr,
    FEE_BPS_MAX,
    `FeeTooHigh: Hook fee cannot exceed ${FEE_BPS_MAX} bps (1.00%).`,
  );
  const curatorShareCheck = validateBpsField(
    curatorShareStr,
    SHARE_BPS_MAX,
    `InvalidShareBps: Curator share cannot exceed ${SHARE_BPS_MAX} bps (100%).`,
  );

  const overrideCuratorCheck = validateNonZeroAddress(overrideCuratorStr, 'Override curator');
  const hookCuratorCheck = validateNonZeroAddress(hookCuratorStr, 'Hook curator');
  const regVaultCheck = validateNonZeroAddress(registerVaultAddrStr, 'Vault address');
  const regCuratorCheck = validateNonZeroAddress(registerCuratorAddrStr, 'Curator address');
  const newOwnerCheck = validateNonZeroAddress(newOwnerStr, 'New owner');

  const canUpdateFeeConfig =
    isSepoliaReady &&
    loaded &&
    isHookOwner &&
    isVaultRegistered &&
    hookFeeCheck.valid &&
    curatorShareCheck.valid;

  const canOverrideCurator =
    isSepoliaReady &&
    loaded &&
    isVaultOwner &&
    overrideCuratorCheck.valid &&
    overrideCuratorCheck.address !== undefined;

  const canSyncHookCurator =
    isSepoliaReady &&
    loaded &&
    isHookOwner &&
    isVaultRegistered &&
    hookCuratorCheck.valid &&
    hookCuratorCheck.address !== undefined;

  const canRegisterVault =
    isSepoliaReady &&
    loaded &&
    isHookOwner &&
    !isVaultRegistered &&
    regVaultCheck.valid &&
    regCuratorCheck.valid &&
    hookFeeCheck.valid &&
    curatorShareCheck.valid;

  const ownsSelectedTarget = ownershipTarget === 'vault' ? isVaultOwner : isHookOwner;

  const canTransferOwnership =
    isSepoliaReady &&
    loaded &&
    ownsSelectedTarget &&
    newOwnerCheck.valid &&
    newOwnerCheck.address !== undefined;

  const canRenounceOwnership = isSepoliaReady && loaded && ownsSelectedTarget;

  const buildModalConfig = (
    action: PendingAdminModal | null,
  ): {
    title: string;
    description: string;
    details: ConfirmModalDetail[];
    confirmLabel: string;
    tone: 'primary' | 'warning' | 'danger';
    requirePhrase?: string;
    phraseLabel?: string;
  } | null => {
    if (!action) return null;

    switch (action.kind) {
      case 'setFeeConfig':
        return {
          title: 'Confirm Hook Fee Update',
          description:
            'Updates in-range swap performance fee parameters on CuratorHook for this pool.',
          details: [
            {
              label: 'Current Config',
              value: `${(hook.hookFeeBps / 100).toFixed(2)}% (${hook.hookFeeBps} bps) · ${(hook.curatorShareBps / 100).toFixed(0)}% curator`,
            },
            {
              label: 'New Hook Fee',
              value: `${(action.hookFeeBps / 100).toFixed(2)}% (${action.hookFeeBps} bps)`,
            },
            {
              label: 'New Curator Share',
              value: `${(action.curatorShareBps / 100).toFixed(2)}% (${action.curatorShareBps} bps)`,
            },
          ],
          confirmLabel: 'Confirm Fee Update',
          tone: 'warning',
        };
      case 'overrideCurator':
        return {
          title: 'Confirm Emergency Curator Override',
          description:
            'Immediately replaces CuratorVault.curator, clears any pending handover, and syncs CuratorHook.',
          details: [
            { label: 'Current Curator', value: shortenAddress(vault.curator, 6) },
            { label: 'New Curator', value: shortenAddress(action.newCurator, 6) },
          ],
          confirmLabel: 'Confirm Override',
          tone: 'warning',
        };
      case 'setHookCurator':
        return {
          title: 'Confirm Direct Hook Curator Update',
          description:
            'Updates CuratorHook poolConfigs.curator directly without modifying CuratorVault.curator.',
          details: [
            { label: 'Vault Curator', value: shortenAddress(vault.curator, 6) },
            { label: 'New Hook Curator', value: shortenAddress(action.newCurator, 6) },
          ],
          confirmLabel: 'Confirm Hook Curator',
          tone: 'warning',
        };
      case 'registerVault':
        return {
          title: 'Confirm Immutable Vault Registration',
          description:
            'Registers the CuratorVault address for this PoolId on CuratorHook. Vault binding is permanent once set.',
          details: [
            { label: 'Vault Address', value: shortenAddress(action.vaultAddress, 6) },
            { label: 'Initial Curator', value: shortenAddress(action.curatorAddress, 6) },
            {
              label: 'Fee / Curator Share',
              value: `${action.hookFeeBps} bps / ${action.curatorShareBps} bps`,
            },
          ],
          confirmLabel: 'Register Vault',
          tone: 'warning',
        };
      case 'transferOwnership':
        return {
          title: 'Confirm Ownership Transfer',
          description: `Transfers Ownable administrative authority on ${action.target === 'vault' ? 'CuratorVault' : 'CuratorHook'} in a single step.`,
          details: [
            {
              label: 'Target Contract',
              value: action.target === 'vault' ? 'CuratorVault' : 'CuratorHook',
            },
            { label: 'New Owner', value: shortenAddress(action.newOwner, 6) },
          ],
          confirmLabel: 'Confirm Ownership Transfer',
          tone: 'danger',
        };
      case 'renounceOwnership':
        return {
          title: 'Renounce Contract Ownership',
          description: `Permanently sets the owner of ${action.target === 'vault' ? 'CuratorVault' : 'CuratorHook'} to 0x0. All owner-gated governance actions on this contract will be disabled forever.`,
          details: [
            {
              label: 'Target Contract',
              value: action.target === 'vault' ? 'CuratorVault' : 'CuratorHook',
            },
            {
              label: 'Current Owner',
              value: shortenAddress(action.target === 'vault' ? vault.owner : hook.owner, 6),
            },
          ],
          confirmLabel: 'Renounce Ownership',
          tone: 'danger',
          requirePhrase: 'RENOUNCE',
          phraseLabel: 'Type RENOUNCE to permanently renounce ownership',
        };
    }
  };

  const handleConfirmModal = async () => {
    const action = modalAction;
    if (!action) return;
    setModalAction(null);

    switch (action.kind) {
      case 'setFeeConfig': {
        await txFlow.executeTx({
          label: 'Update Fee Config',
          run: async ({ publicClient, walletClient, account }) => {
            const { request } = await publicClient.simulateContract({
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'setFeeConfig',
              args: [POOL_ID, action.hookFeeBps, action.curatorShareBps],
              account,
            });
            return walletClient.writeContract(request);
          },
        });
        setFeeTouched(false);
        return;
      }
      case 'overrideCurator': {
        const ok = await txFlow.executeTx({
          label: 'Override Curator',
          run: async ({ publicClient, walletClient, account }) => {
            const { request } = await publicClient.simulateContract({
              address: CONTRACTS.curatorVault,
              abi: CURATOR_VAULT_ABI,
              functionName: 'overrideCurator',
              args: [action.newCurator],
              account,
            });
            return walletClient.writeContract(request);
          },
        });
        if (ok) setOverrideCuratorStr('');
        return;
      }
      case 'setHookCurator': {
        const ok = await txFlow.executeTx({
          label: 'Sync Hook Curator',
          run: async ({ publicClient, walletClient, account }) => {
            const { request } = await publicClient.simulateContract({
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'setCurator',
              args: [POOL_ID, action.newCurator],
              account,
            });
            return walletClient.writeContract(request);
          },
        });
        if (ok) setHookCuratorStr('');
        return;
      }
      case 'registerVault': {
        await txFlow.executeTx({
          label: 'Register Vault',
          run: async ({ publicClient, walletClient, account }) => {
            const { request } = await publicClient.simulateContract({
              address: CONTRACTS.curatorHook,
              abi: CURATOR_HOOK_ABI,
              functionName: 'registerVault',
              args: [
                POOL_KEY,
                action.vaultAddress,
                action.curatorAddress,
                action.hookFeeBps,
                action.curatorShareBps,
              ],
              account,
            });
            return walletClient.writeContract(request);
          },
        });
        return;
      }
      case 'transferOwnership': {
        const targetAddr =
          action.target === 'vault' ? CONTRACTS.curatorVault : CONTRACTS.curatorHook;
        const targetAbi = action.target === 'vault' ? CURATOR_VAULT_ABI : CURATOR_HOOK_ABI;
        const ok = await txFlow.executeTx({
          label: 'Transfer Ownership',
          run: async ({ publicClient, walletClient, account }) => {
            const { request } = await publicClient.simulateContract({
              address: targetAddr,
              abi: targetAbi,
              functionName: 'transferOwnership',
              args: [action.newOwner],
              account,
            });
            return walletClient.writeContract(request);
          },
        });
        if (ok) setNewOwnerStr('');
        return;
      }
      case 'renounceOwnership': {
        const targetAddr =
          action.target === 'vault' ? CONTRACTS.curatorVault : CONTRACTS.curatorHook;
        const targetAbi = action.target === 'vault' ? CURATOR_VAULT_ABI : CURATOR_HOOK_ABI;
        await txFlow.executeTx({
          label: 'Renounce Ownership',
          run: async ({ publicClient, walletClient, account }) => {
            const { request } = await publicClient.simulateContract({
              address: targetAddr,
              abi: targetAbi,
              functionName: 'renounceOwnership',
              account,
            });
            return walletClient.writeContract(request);
          },
        });
        return;
      }
    }
  };

  const modalConfig = buildModalConfig(modalAction);

  return (
    <div className="card feature-stack" data-testid="feature-admin">
      <div>
        <div className="feature-header">
          <h2 style={{ fontSize: '1.15rem' }}>Owner &amp; Admin Governance</h2>
          <span className={`pill ${isVaultOwner || isHookOwner ? 'warning' : ''}`}>
            {txFlow.isBusy
              ? 'Transaction Active'
              : isVaultOwner || isHookOwner
                ? 'Owner Connected'
                : 'Read-Only Inspection'}
          </span>
        </div>

        <p className="feature-description" style={{ marginBottom: 0 }}>
          Inspect and administer <span translate="no">CuratorVault</span> and{' '}
          <span translate="no">CuratorHook</span> governance configuration, fee parameters, curator
          overrides, vault registration, and ownership controls.
        </p>
      </div>

      {hasCuratorDesync && (
        <div role="alert" className="banner danger" data-testid="admin-desync-banner">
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
              ({shortenAddress(vault.curator, 6)}) differs from{' '}
              <span className="mono" translate="no">
                CuratorHook
              </span>{' '}
              curator ({shortenAddress(hookCurator, 6)}). Use <strong>Override Curator</strong> or{' '}
              <strong>Sync Hook Curator</strong> below to restore alignment.
            </div>
          </div>
        </div>
      )}

      {!isVaultOwner && !isHookOwner && (
        <div className="banner" data-testid="admin-readonly-banner">
          <div className="banner-copy">
            <Lock size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Read-Only Governance View:</strong> Connect the{' '}
              <span translate="no">CuratorVault</span> owner (
              <span className="mono" translate="no">
                {loaded ? shortenAddress(vault.owner, 6) : '—'}
              </span>
              ) or <span translate="no">CuratorHook</span> owner (
              <span className="mono" translate="no">
                {loaded ? shortenAddress(hook.owner, 6) : '—'}
              </span>
              ) on Ethereum Sepolia to submit administrative updates.
            </div>
          </div>
        </div>
      )}

      <div className="summary-box">
        <div className="kv-list">
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Vault Owner</span>
            <span className="mono" translate="no">
              {loaded ? shortenAddress(vault.owner, 6) : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Hook Owner</span>
            <span className="mono" translate="no">
              {loaded ? shortenAddress(hook.owner, 6) : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Registered Hook Vault</span>
            <span className="mono" translate="no">
              {!loaded
                ? '—'
                : isVaultRegistered
                  ? `${shortenAddress(hook.registeredVault, 6)} (Registered · Immutable)`
                  : 'Unregistered'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Active Hook Fee &amp; Curator Split</span>
            <span className="num" translate="no">
              {loaded
                ? `${(hook.hookFeeBps / 100).toFixed(2)}% (${hook.hookFeeBps} bps) · ${(hook.curatorShareBps / 100).toFixed(0)}% Curator (${hook.curatorShareBps} bps)`
                : '—'}
            </span>
          </div>
          <div className="kv-item">
            <span style={{ color: 'var(--text-muted)' }}>Vault vs. Hook Curator</span>
            <span className="mono" translate="no">
              {loaded
                ? `${shortenAddress(vault.curator, 6)} / ${shortenAddress(hookCurator, 6)}`
                : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* 1. Hook Fee Config */}
      <div className="subcard">
        <div className="input-well-header">
          <h3 style={{ fontSize: '1rem' }}>Hook Performance Fee Configuration</h3>
          <span className="pill">Ceiling: {FEE_BPS_MAX} bps (1.00%)</span>
        </div>

        <div className="row-2">
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={hookFeeId} className="form-label-row">
              <span>Hook Fee (bps)</span>
              <span className="num">
                {hookFeeCheck.valid && hookFeeCheck.value !== undefined
                  ? `${(hookFeeCheck.value / 100).toFixed(2)}%`
                  : 'Max 100 bps'}
              </span>
            </label>
            <input
              id={hookFeeId}
              type="text"
              inputMode="numeric"
              className="input mono"
              value={hookFeeStr}
              onChange={(e) => {
                setFeeTouched(true);
                setHookFeeStr(e.target.value);
              }}
              disabled={txFlow.isBusy}
            />
            {hookFeeCheck.error && (
              <p role="alert" className="field-error">
                {hookFeeCheck.error}
              </p>
            )}
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={curatorShareId} className="form-label-row">
              <span>Curator Share (bps)</span>
              <span className="num">
                {curatorShareCheck.valid && curatorShareCheck.value !== undefined
                  ? `${(curatorShareCheck.value / 100).toFixed(2)}% curator / ${((SHARE_BPS_MAX - curatorShareCheck.value) / 100).toFixed(2)}% vault`
                  : 'Max 10000 bps'}
              </span>
            </label>
            <input
              id={curatorShareId}
              type="text"
              inputMode="numeric"
              className="input mono"
              value={curatorShareStr}
              onChange={(e) => {
                setFeeTouched(true);
                setCuratorShareStr(e.target.value);
              }}
              disabled={txFlow.isBusy}
            />
            {curatorShareCheck.error && (
              <p role="alert" className="field-error">
                {curatorShareCheck.error}
              </p>
            )}
          </div>
        </div>

        <div className="actions-row" style={{ marginTop: '4px' }}>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              if (
                canUpdateFeeConfig &&
                hookFeeCheck.value !== undefined &&
                curatorShareCheck.value !== undefined
              ) {
                setModalAction({
                  kind: 'setFeeConfig',
                  hookFeeBps: hookFeeCheck.value,
                  curatorShareBps: curatorShareCheck.value,
                });
              }
            }}
            disabled={!canUpdateFeeConfig}
          >
            Update Fee Config
          </button>
        </div>
      </div>

      {/* 2. Emergency Curator Override & Direct Hook Curator Sync */}
      <div className="row-2">
        <div className="subcard">
          <h3 style={{ fontSize: '1rem' }}>Emergency Curator Override</h3>
          <p className="field-hint">
            Vault owner emergency control: replaces{' '}
            <span className="mono" translate="no">
              CuratorVault.curator
            </span>{' '}
            and automatically syncs{' '}
            <span className="mono" translate="no">
              CuratorHook
            </span>
            .
          </p>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={overrideCuratorId} className="form-label-row">
              <span>Override Curator Address</span>
            </label>
            <input
              id={overrideCuratorId}
              type="text"
              className="input mono"
              value={overrideCuratorStr}
              onChange={(e) => setOverrideCuratorStr(e.target.value)}
              placeholder="0x… replacement curator"
              disabled={txFlow.isBusy}
              spellCheck={false}
            />
            {overrideCuratorCheck.error && (
              <p role="alert" className="field-error">
                {overrideCuratorCheck.error}
              </p>
            )}
          </div>
          <div className="actions-row" style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="btn warning"
              onClick={() => {
                if (canOverrideCurator && overrideCuratorCheck.address) {
                  setModalAction({
                    kind: 'overrideCurator',
                    newCurator: overrideCuratorCheck.address,
                  });
                }
              }}
              disabled={!canOverrideCurator}
            >
              Override Curator
            </button>
          </div>
        </div>

        <div className="subcard">
          <h3 style={{ fontSize: '1rem' }}>Direct Hook Curator Sync</h3>
          <div className="disclosure-box">
            <strong>Desync Warning:</strong> Calling{' '}
            <span className="mono" translate="no">
              CuratorHook.setCurator
            </span>{' '}
            alone without updating{' '}
            <span className="mono" translate="no">
              CuratorVault.curator
            </span>{' '}
            can desync fee-claim permissions from vault management. Prefer{' '}
            <strong>Override Curator</strong> unless repairing a hook mismatch.
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={hookCuratorId} className="form-label-row">
              <span>Hook Curator Address</span>
            </label>
            <input
              id={hookCuratorId}
              type="text"
              className="input mono"
              value={hookCuratorStr}
              onChange={(e) => setHookCuratorStr(e.target.value)}
              placeholder="0x… hook curator"
              disabled={txFlow.isBusy}
              spellCheck={false}
            />
            {hookCuratorCheck.error && (
              <p role="alert" className="field-error">
                {hookCuratorCheck.error}
              </p>
            )}
          </div>
          <div className="actions-row" style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (canSyncHookCurator && hookCuratorCheck.address) {
                  setModalAction({
                    kind: 'setHookCurator',
                    newCurator: hookCuratorCheck.address,
                  });
                }
              }}
              disabled={!canSyncHookCurator}
            >
              Sync Hook Curator
            </button>
          </div>
        </div>
      </div>

      {/* 3. Vault Registration */}
      <div className="subcard">
        <div className="input-well-header">
          <h3 style={{ fontSize: '1rem' }}>Hook Vault Registration</h3>
          <span className={`pill ${isVaultRegistered ? 'success' : 'warning'}`}>
            {isVaultRegistered ? 'Registered · Immutable' : 'Unregistered'}
          </span>
        </div>

        {isVaultRegistered ? (
          <div className="disclosure-box">
            Vault{' '}
            <span className="mono" translate="no">
              {shortenAddress(hook.registeredVault, 6)}
            </span>{' '}
            is already registered on <span translate="no">CuratorHook</span> for this pool. Vault
            registration is immutable per <span className="mono">PoolId</span>.
          </div>
        ) : (
          <div className="row-2">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor={registerVaultAddrId} className="form-label-row">
                <span>Vault Address</span>
              </label>
              <input
                id={registerVaultAddrId}
                type="text"
                className="input mono"
                value={registerVaultAddrStr}
                onChange={(e) => setRegisterVaultAddrStr(e.target.value)}
                disabled={txFlow.isBusy}
                spellCheck={false}
              />
              {regVaultCheck.error && (
                <p role="alert" className="field-error">
                  {regVaultCheck.error}
                </p>
              )}
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor={registerCuratorAddrId} className="form-label-row">
                <span>Initial Curator Address</span>
              </label>
              <input
                id={registerCuratorAddrId}
                type="text"
                className="input mono"
                value={registerCuratorAddrStr}
                onChange={(e) => setRegisterCuratorAddrStr(e.target.value)}
                disabled={txFlow.isBusy}
                spellCheck={false}
              />
              {regCuratorCheck.error && (
                <p role="alert" className="field-error">
                  {regCuratorCheck.error}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="actions-row" style={{ marginTop: '4px' }}>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (
                canRegisterVault &&
                regVaultCheck.address &&
                regCuratorCheck.address &&
                hookFeeCheck.value !== undefined &&
                curatorShareCheck.value !== undefined
              ) {
                setModalAction({
                  kind: 'registerVault',
                  vaultAddress: regVaultCheck.address,
                  curatorAddress: regCuratorCheck.address,
                  hookFeeBps: hookFeeCheck.value,
                  curatorShareBps: curatorShareCheck.value,
                });
              }
            }}
            disabled={!canRegisterVault}
          >
            Register Vault
          </button>
        </div>
      </div>

      {/* 4. Ownership Controls */}
      <div className="subcard">
        <h3 style={{ fontSize: '1rem' }}>Contract Ownership Controls</h3>
        <div className="row-2">
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={ownershipTargetId} className="form-label-row">
              <span>Target Contract</span>
            </label>
            <select
              id={ownershipTargetId}
              className="input"
              value={ownershipTarget}
              onChange={(e) => setOwnershipTarget(e.target.value as OwnershipTarget)}
              disabled={txFlow.isBusy}
            >
              <option value="vault">CuratorVault ({shortenAddress(vault.owner, 4)})</option>
              <option value="hook">CuratorHook ({shortenAddress(hook.owner, 4)})</option>
            </select>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={newOwnerId} className="form-label-row">
              <span>Transfer Ownership (New Owner)</span>
            </label>
            <input
              id={newOwnerId}
              type="text"
              className="input mono"
              value={newOwnerStr}
              onChange={(e) => setNewOwnerStr(e.target.value)}
              placeholder="0x… new contract owner"
              disabled={txFlow.isBusy}
              spellCheck={false}
            />
            {newOwnerCheck.error && (
              <p role="alert" className="field-error">
                {newOwnerCheck.error}
              </p>
            )}
          </div>
        </div>

        <div className="actions-row" style={{ marginTop: '4px' }}>
          <button
            type="button"
            className="btn warning"
            onClick={() => {
              if (canTransferOwnership && newOwnerCheck.address) {
                setModalAction({
                  kind: 'transferOwnership',
                  target: ownershipTarget,
                  newOwner: newOwnerCheck.address,
                });
              }
            }}
            disabled={!canTransferOwnership}
          >
            Transfer Ownership
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              if (canRenounceOwnership) {
                setModalAction({
                  kind: 'renounceOwnership',
                  target: ownershipTarget,
                });
              }
            }}
            disabled={!canRenounceOwnership}
          >
            Renounce Ownership
          </button>
        </div>
      </div>

      {modalConfig && (
        <ConfirmModal
          open={modalAction !== null}
          title={modalConfig.title}
          description={modalConfig.description}
          details={modalConfig.details}
          confirmLabel={modalConfig.confirmLabel}
          tone={modalConfig.tone}
          requirePhrase={modalConfig.requirePhrase}
          phraseLabel={modalConfig.phraseLabel}
          loading={txFlow.isBusy}
          onConfirm={() => void handleConfirmModal()}
          onCancel={() => setModalAction(null)}
        />
      )}
    </div>
  );
}
