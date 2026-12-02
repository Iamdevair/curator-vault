import { useState } from 'react';
import { AlertTriangle, Coins, ExternalLink, Flame, Fuel } from 'lucide-react';
import { getAddress, isAddress } from 'viem';
import { CONTRACTS, ERC20_MINTABLE_ABI, SEPOLIA_CHAIN_ID } from '../../contracts';
import { formatTokenAmount, getAddressUrl, parseTokenInput, shortenAddress } from '../../lib/format';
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

export function FaucetFeature({ state, wallet, txFlow }: FeatureWorkspaceProps) {
  const { vault, user } = state;
  const [amountInput, setAmountInput] = useState('1000');
  const [useCustomRecipient, setUseCustomRecipient] = useState(false);
  const [customRecipient, setCustomRecipient] = useState('');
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

  let recipientAddress: `0x${string}` | undefined = wallet.address;
  let recipientError: string | undefined;
  if (useCustomRecipient) {
    const trimmed = customRecipient.trim();
    if (!trimmed) {
      recipientError = 'Enter a recipient 0x… address or uncheck custom recipient.';
    } else if (!isAddress(trimmed)) {
      recipientError = 'Enter a valid Ethereum address (0x followed by 40 hex characters).';
    } else {
      recipientAddress = getAddress(trimmed);
    }
  }

  const canMint =
    isSepolia &&
    amountError === undefined &&
    amountValue !== undefined &&
    amountValue > 0n &&
    recipientError === undefined &&
    recipientAddress !== undefined;

  const burnError0 =
    amountError ??
    (isSepolia && amountValue !== undefined && amountValue > user.bal0
      ? `Cannot burn more than your ${vault.symbol0} balance (${formatTokenAmount(user.bal0, 18, 4)}).`
      : undefined);

  const burnError1 =
    amountError ??
    (isSepolia && amountValue !== undefined && amountValue > user.bal1
      ? `Cannot burn more than your ${vault.symbol1} balance (${formatTokenAmount(user.bal1, 18, 4)}).`
      : undefined);

  const canBurn0 =
    isSepolia &&
    burnError0 === undefined &&
    amountValue !== undefined &&
    amountValue > 0n &&
    amountValue <= user.bal0;

  const canBurn1 =
    isSepolia &&
    burnError1 === undefined &&
    amountValue !== undefined &&
    amountValue > 0n &&
    amountValue <= user.bal1;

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
    if (!canMint || !amountValue || !recipientAddress) return;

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
            args: [recipientAddress, amountValue],
            account,
          });
          return walletClient.writeContract(request);
        },
      });
    } finally {
      setActiveAction(null);
    }
  };

  const handleBurn = async (
    tokenAddress: `0x${string}`,
    symbol: string,
    userBalance: bigint,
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
    if (!amountValue || amountValue <= 0n || amountValue > userBalance) return;

    setActiveAction(actionKey);
    try {
      await txFlow.executeTx({
        label: `Burn ${amountInput.trim()} ${symbol}`,
        steps: [{ id: 'burn', label: `Burn ${symbol}` }],
        run: async ({ publicClient, walletClient, account, setStep }) => {
          setStep('burn', 'active');
          const { request } = await publicClient.simulateContract({
            address: tokenAddress,
            abi: ERC20_MINTABLE_ABI,
            functionName: 'burn',
            args: [account, amountValue],
            account,
          });
          return walletClient.writeContract(request);
        },
      });
    } finally {
      setActiveAction(null);
    }
  };

  const formatPresetLabel = (raw: string) =>
    new Intl.NumberFormat('en-US').format(Number(raw));

  return (
    <div className="card feature-stack" data-testid="feature-faucet">
      <div className="feature-header" style={{ marginBottom: 0 }}>
        <h2 style={{ fontSize: '1.15rem' }}>Sepolia Token Faucet</h2>
        <span className="pill accent">
          {txFlow.isBusy ? 'Transaction Active' : 'MockERC20 Utility'}
        </span>
      </div>

      <p className="feature-description" style={{ marginBottom: 0 }}>
        Mint or burn testnet <span translate="no">{vault.symbol0}</span> and{' '}
        <span translate="no">{vault.symbol1}</span> tokens on Ethereum Sepolia, and verify your
        Sepolia <span translate="no">ETH</span> gas balance before transacting.
      </p>

      <div className="kv-list">
        <div className="kv-item">
          <span style={{ color: 'var(--text-muted)' }}>Sepolia ETH Balance</span>
          <span className="num" translate="no" data-testid="faucet-eth-balance">
            {wallet.isConnected
              ? `${formatTokenAmount(user.ethBalance, 18, 4)} ETH`
              : 'Connect wallet to view'}
          </span>
        </div>
        <div className="kv-item">
          <span style={{ color: 'var(--text-muted)' }}>
            <span translate="no">{vault.symbol0}</span> Balance
          </span>
          <span className="num" translate="no" data-testid="faucet-bal0">
            {wallet.isConnected
              ? `${formatTokenAmount(user.bal0, 18, 4)} ${vault.symbol0}`
              : 'Connect wallet to view'}
          </span>
        </div>
        <div className="kv-item">
          <span style={{ color: 'var(--text-muted)' }}>
            <span translate="no">{vault.symbol1}</span> Balance
          </span>
          <span className="num" translate="no" data-testid="faucet-bal1">
            {wallet.isConnected
              ? `${formatTokenAmount(user.bal1, 18, 4)} ${vault.symbol1}`
              : 'Connect wallet to view'}
          </span>
        </div>
      </div>

      {isSepolia && user.ethBalance === 0n && (
        <div role="alert" className="banner warning" data-testid="faucet-zero-eth-warning">
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>0 Sepolia ETH for gas:</strong> Claim testnet ETH from one of the external
              faucets below before calling <span className="mono">mint()</span> or{' '}
              <span className="mono">burn()</span>.
            </div>
          </div>
        </div>
      )}

      <div className="input-well">
        <div className="input-well-header">
          <label htmlFor="faucet-amount-input" className="input-label">
            Token Amount ({vault.symbol0} / {vault.symbol1})
          </label>
          <div className="chip-row" role="group" aria-label="Preset token amounts">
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
          placeholder="1000…"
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

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={useCustomRecipient}
            onChange={(e) => setUseCustomRecipient(e.target.checked)}
            data-testid="faucet-custom-recipient-toggle"
          />
          <span>Mint to a custom recipient address (defaults to your connected wallet)</span>
        </label>

        {useCustomRecipient && (
          <div className="form-group" style={{ marginBottom: 0 }}>
            <div className="form-label-row">
              <label htmlFor="faucet-recipient-input">Mint Recipient Address</label>
              {wallet.address && (
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => setCustomRecipient(wallet.address ?? '')}
                >
                  Use Connected
                </button>
              )}
            </div>
            <input
              id="faucet-recipient-input"
              name="faucetRecipient"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="0x…"
              className="input mono"
              data-testid="faucet-recipient-input"
              value={customRecipient}
              onChange={(e) => setCustomRecipient(e.target.value)}
              aria-invalid={Boolean(recipientError)}
              aria-describedby={recipientError ? 'faucet-recipient-error' : undefined}
            />
            {recipientError && (
              <p id="faucet-recipient-error" className="field-error" role="alert">
                {recipientError}
              </p>
            )}
          </div>
        )}
      </div>

      {!wallet.isConnected ? (
        <button
          type="button"
          className="btn primary cta-full"
          data-testid="faucet-connect-btn"
          onClick={() => void wallet.connect()}
        >
          Connect Wallet to Mint or Burn
        </button>
      ) : !isSepolia ? (
        <button
          type="button"
          className="btn warning cta-full"
          data-testid="faucet-switch-network-btn"
          disabled={wallet.isSwitching}
          onClick={() => void wallet.switchToSepolia()}
        >
          {wallet.isSwitching ? 'Switching to Sepolia…' : 'Switch to Ethereum Sepolia'}
        </button>
      ) : (
        <div className="row-2">
          <div className="subcard">
            <div className="input-well-header">
              <strong translate="no">{vault.symbol0} (Curator USD)</strong>
              <a
                href={getAddressUrl(CONTRACTS.token0)}
                target="_blank"
                rel="noopener noreferrer"
                className="mono"
                style={{ fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                <span translate="no">{shortenAddress(CONTRACTS.token0)}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>
            <div className="field-hint num">
              Available to burn: <span translate="no">{formatTokenAmount(user.bal0, 18, 4)} {vault.symbol0}</span>
            </div>
            <div className="actions-row" style={{ marginTop: 0 }}>
              <button
                type="button"
                className="btn primary"
                style={{ flex: 1 }}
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
                className="btn danger"
                style={{ flex: 1 }}
                data-testid="faucet-burn-token0"
                disabled={!canBurn0 || txFlow.isBusy}
                onClick={() => void handleBurn(CONTRACTS.token0, vault.symbol0, user.bal0, 'burn0')}
              >
                <Flame size={16} aria-hidden="true" />
                <span>
                  {activeAction === 'burn0' ? `Burning ${vault.symbol0}…` : `Burn ${vault.symbol0}`}
                </span>
              </button>
            </div>
            {burnError0 && amountError === undefined && (
              <p className="field-error" role="alert" data-testid="faucet-burn0-error">
                {burnError0}
              </p>
            )}
          </div>

          <div className="subcard">
            <div className="input-well-header">
              <strong translate="no">{vault.symbol1} (Curator ETH)</strong>
              <a
                href={getAddressUrl(CONTRACTS.token1)}
                target="_blank"
                rel="noopener noreferrer"
                className="mono"
                style={{ fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                <span translate="no">{shortenAddress(CONTRACTS.token1)}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>
            <div className="field-hint num">
              Available to burn: <span translate="no">{formatTokenAmount(user.bal1, 18, 4)} {vault.symbol1}</span>
            </div>
            <div className="actions-row" style={{ marginTop: 0 }}>
              <button
                type="button"
                className="btn primary"
                style={{ flex: 1 }}
                data-testid="faucet-mint-token1"
                disabled={!canMint || txFlow.isBusy}
                onClick={() => void handleMint(CONTRACTS.token1, vault.symbol1, 'mint1')}
              >
                <Coins size={16} aria-hidden="true" />
                <span>
                  {activeAction === 'mint1' ? `Minting ${vault.symbol1}…` : `Mint ${vault.symbol1}`}
                </span>
              </button>
              <button
                type="button"
                className="btn danger"
                style={{ flex: 1 }}
                data-testid="faucet-burn-token1"
                disabled={!canBurn1 || txFlow.isBusy}
                onClick={() => void handleBurn(CONTRACTS.token1, vault.symbol1, user.bal1, 'burn1')}
              >
                <Flame size={16} aria-hidden="true" />
                <span>
                  {activeAction === 'burn1' ? `Burning ${vault.symbol1}…` : `Burn ${vault.symbol1}`}
                </span>
              </button>
            </div>
            {burnError1 && amountError === undefined && (
              <p className="field-error" role="alert" data-testid="faucet-burn1-error">
                {burnError1}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="disclosure-box" data-testid="sepolia-gas-guidance">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', color: 'var(--text-primary)' }}>
          <Fuel size={16} aria-hidden="true" />
          <strong>Need Sepolia ETH for transaction gas?</strong>
        </div>
        <p style={{ marginBottom: '10px' }}>
          <span translate="no">{vault.symbol0}</span> and <span translate="no">{vault.symbol1}</span>{' '}
          are minted directly onchain via <span className="mono">MockERC20.mint(to, amount)</span>{' '}
          and require a small amount of Sepolia ETH for gas. Burn calls always redeem from your
          connected wallet balance (<span className="mono">burn(from, amount)</span>).
        </p>
        <div className="actions-row" style={{ marginTop: 0 }}>
          {SEPOLIA_GAS_FAUCETS.map((faucet) => (
            <a
              key={faucet.url}
              href={faucet.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn sm"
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
