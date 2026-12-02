import { useState } from 'react';
import { AlertTriangle, Coins, ExternalLink, Fuel } from 'lucide-react';
import { CONTRACTS, ERC20_MINTABLE_ABI, SEPOLIA_CHAIN_ID } from '../../contracts';
import { formatTokenAmount, parseTokenInput } from '../../lib/format';
import type { FeatureWorkspaceProps } from '../../types';

const PRESET_AMOUNTS = ['100', '1000', '10000'] as const;

const SEPOLIA_GAS_FAUCETS = [
  {
    name: 'Google Cloud Web3 Sepolia Faucet',
    url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
  },
  {
    name: 'Alchemy Sepolia Faucet',
    url: 'https://www.alchemy.com/faucets/ethereum-sepolia',
  },
  {
    name: 'Sepolia PoW Faucet',
    url: 'https://sepolia-faucet.pk910.de/',
  },
] as const;

function formatPresetLabel(preset: string): string {
  return Number(preset).toLocaleString('en-US');
}

export function FaucetFeature({ state, wallet, txFlow }: FeatureWorkspaceProps) {
  const { vault, user } = state;
  const [amountInput, setAmountInput] = useState('1000');
  const [activeAction, setActiveAction] = useState<string | null>(null);

  const isSepolia =
    wallet.isConnected && !wallet.isWrongNetwork && wallet.chainId === SEPOLIA_CHAIN_ID;

  const parsed = parseTokenInput(amountInput, 18);
  const amountValue = parsed.value;
  const amountError =
    parsed.error ??
    (amountValue !== undefined && amountValue <= 0n
      ? 'Enter an amount greater than 0.'
      : undefined);

  const canMint =
    isSepolia &&
    amountError === undefined &&
    amountValue !== undefined &&
    amountValue > 0n &&
    wallet.address !== undefined;

  const handleMint = async (
    tokenAddress: `0x${string}`,
    symbol: string,
    actionKey: string,
  ) => {
    if (!wallet.isConnected) {
      await wallet.connect();
      return;
    }
    if (!isSepolia) {
      await wallet.switchToSepolia();
      return;
    }
    if (!canMint || !amountValue || !wallet.address) return;

    const recipient = wallet.address;
    setActiveAction(actionKey);
    try {
      await txFlow.executeTx({
        label: `Mint ${amountInput.trim()} ${symbol}`,
        steps: [{ id: 'mint', label: `Mint ${symbol}` }],
        run: async ({ publicClient, walletClient, account, setStep }) => {
          setStep('mint', 'active');
          const { request } = await publicClient.simulateContract({
            address: tokenAddress,
            abi: ERC20_MINTABLE_ABI,
            functionName: 'mint',
            args: [recipient, amountValue],
            account,
          });
          return walletClient.writeContract(request);
        },
      });
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <div className="card feature-stack" data-testid="feature-faucet">
      <div className="feature-header" style={{ marginBottom: 0 }}>
        <h2 style={{ fontSize: '1.15rem' }}>Demo Token Faucet</h2>
        <span className="pill accent">Sepolia</span>
      </div>

      <p className="feature-description" style={{ marginBottom: 0 }}>
        Mint free testnet <span translate="no">{vault.symbol0}</span> and{' '}
        <span translate="no">{vault.symbol1}</span> to deposit into the vault or test swaps.
      </p>

      {/* Current Wallet Balances */}
      <div className="kpi-grid kpi-grid-3">
        <div className="kpi-card">
          <div className="kpi-label">Sepolia ETH (Gas)</div>
          <div className="kpi-value num" translate="no" data-testid="faucet-eth-balance">
            {wallet.isConnected ? `${formatTokenAmount(user.ethBalance, 18, 4)} ETH` : '—'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">
            <span translate="no">{vault.symbol0}</span> Balance
          </div>
          <div className="kpi-value num" translate="no" data-testid="faucet-bal0">
            {wallet.isConnected ? `${formatTokenAmount(user.bal0, 18, 2)} ${vault.symbol0}` : '—'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">
            <span translate="no">{vault.symbol1}</span> Balance
          </div>
          <div className="kpi-value num" translate="no" data-testid="faucet-bal1">
            {wallet.isConnected ? `${formatTokenAmount(user.bal1, 18, 4)} ${vault.symbol1}` : '—'}
          </div>
        </div>
      </div>

      {isSepolia && state.lastUpdatedBlock !== null && user.ethBalance === 0n && (
        <div role="alert" className="banner danger" data-testid="faucet-zero-eth-warning">
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>0 Sepolia ETH for gas:</strong> Claim free testnet ETH from one of the faucets
              below before minting tokens.
            </div>
          </div>
        </div>
      )}

      {/* Mint Amount Input */}
      <div className="input-well">
        <div className="input-well-header">
          <label htmlFor="faucet-amount-input" className="input-label">
            Amount to Mint
          </label>
          <div className="chip-row" role="group" aria-label="Preset mint amounts">
            {PRESET_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`chip-btn num${amountInput.trim() === preset ? ' active' : ''}`}
                data-testid={`faucet-preset-${preset}`}
                onClick={() => setAmountInput(preset)}
              >
                {formatPresetLabel(preset)}
              </button>
            ))}
          </div>
        </div>

        <input
          id="faucet-amount-input"
          name="faucetAmount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="1000"
          className="input"
          data-testid="faucet-amount-input"
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          aria-invalid={Boolean(amountError)}
          aria-describedby={amountError ? 'faucet-amount-error' : undefined}
        />

        {amountError && (
          <p id="faucet-amount-error" className="field-error" role="alert">
            {amountError}
          </p>
        )}
      </div>

      {/* Primary Mint Actions */}
      {!wallet.isConnected ? (
        <button
          type="button"
          className="btn primary cta-full"
          data-testid="faucet-connect-btn"
          onClick={() => void wallet.connect()}
        >
          Connect Wallet to Mint
        </button>
      ) : !isSepolia ? (
        <button
          type="button"
          className="btn warning cta-full"
          data-testid="faucet-switch-network-btn"
          disabled={wallet.isSwitching}
          onClick={() => void wallet.switchToSepolia()}
        >
          {wallet.isSwitching ? 'Switching to Sepolia…' : 'Switch to Sepolia'}
        </button>
      ) : (
        <div className="row-2">
          <button
            type="button"
            className="btn primary cta-full"
            data-testid="faucet-mint-token0"
            disabled={!canMint || txFlow.isBusy}
            onClick={() => void handleMint(CONTRACTS.token0, vault.symbol0, 'mint0')}
          >
            <Coins size={16} aria-hidden="true" />
            <span>
              {activeAction === 'mint0' ? `Minting ${vault.symbol0}…` : `Mint ${vault.symbol0}`}
            </span>
          </button>

          <button
            type="button"
            className="btn primary cta-full"
            data-testid="faucet-mint-token1"
            disabled={!canMint || txFlow.isBusy}
            onClick={() => void handleMint(CONTRACTS.token1, vault.symbol1, 'mint1')}
          >
            <Coins size={16} aria-hidden="true" />
            <span>
              {activeAction === 'mint1' ? `Minting ${vault.symbol1}…` : `Mint ${vault.symbol1}`}
            </span>
          </button>
        </div>
      )}

      {/* Sepolia Gas Faucets */}
      <div className="disclosure-box" data-testid="sepolia-gas-guidance">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '10px',
            color: 'var(--text-primary)',
          }}
        >
          <Fuel size={16} aria-hidden="true" />
          <strong>Need Sepolia ETH for gas?</strong>
        </div>
        <div className="actions-row" style={{ marginTop: 0 }}>
          {SEPOLIA_GAS_FAUCETS.map((faucet, idx) => (
            <a
              key={faucet.url}
              href={faucet.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`btn sm${idx === 0 ? ' primary' : ''}`}
              style={{ textDecoration: 'none' }}
            >
              <span>{faucet.name}</span>
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
