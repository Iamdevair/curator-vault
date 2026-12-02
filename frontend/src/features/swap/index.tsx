import { useRef, useState } from 'react';
import { AlertTriangle, ArrowUpDown, Settings2 } from 'lucide-react';
import { formatUnits, getAddress, isAddress } from 'viem';
import {
  CONTRACTS,
  ERC20_MINTABLE_ABI,
  POOL_KEY,
  SEPOLIA_CHAIN_ID,
  V4_SWAP_ROUTER_ABI,
} from '../../contracts';
import { formatNumber, formatTokenAmount, parseTokenInput } from '../../lib/format';
import { MAX_UINT256, applySlippageMax, applySlippageMin } from '../../lib/v4Math';
import type { FeatureWorkspaceProps } from '../../types';
import { computeSwapQuote } from './quote';

const SLIPPAGE_PRESETS_BPS = [
  { label: '0.1%', bps: 10 },
  { label: '0.5%', bps: 50 },
  { label: '1.0%', bps: 100 },
] as const;

const FILL_CHIPS = [
  { label: '25%', pct: 25n },
  { label: '50%', pct: 50n },
  { label: '75%', pct: 75n },
  { label: 'Max', pct: 100n },
] as const;

export function SwapFeature({
  state,
  wallet,
  txFlow,
  refetch,
  onNavigateTab,
}: FeatureWorkspaceProps) {
  const { pool, hook, vault, user, lastUpdatedBlock } = state;
  const loaded = lastUpdatedBlock !== null;

  const [exactIn, setExactIn] = useState(true);
  const [zeroForOne, setZeroForOne] = useState(true);
  const [amountInputStr, setAmountInputStr] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [slippageBpsStr, setSlippageBpsStr] = useState('50');
  const [deadlineMinsStr, setDeadlineMinsStr] = useState('20');
  const [approvalMode, setApprovalMode] = useState<'exact' | 'unlimited'>('exact');
  const [useCustomReceiver, setUseCustomReceiver] = useState(false);
  const [customReceiver, setCustomReceiver] = useState('');
  const modeTabRefs = useRef<Partial<Record<'exactIn' | 'exactOut', HTMLButtonElement | null>>>({});

  const handleModeTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentMode: 'exactIn' | 'exactOut',
  ) => {
    const order: readonly ('exactIn' | 'exactOut')[] = ['exactIn', 'exactOut'];
    const idx = order.indexOf(currentMode);
    let nextIdx: number | null = null;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (idx + 1) % order.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (idx - 1 + order.length) % order.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = order.length - 1;
    }

    if (nextIdx !== null) {
      event.preventDefault();
      const target = order[nextIdx];
      handleModeSwitch(target === 'exactIn');
      modeTabRefs.current[target]?.focus();
    }
  };

  const isSepolia =
    wallet.isConnected && !wallet.isWrongNetwork && wallet.chainId === SEPOLIA_CHAIN_ID;

  const inSymbol = zeroForOne ? vault.symbol0 : vault.symbol1;
  const outSymbol = zeroForOne ? vault.symbol1 : vault.symbol0;
  const inTokenAddress = zeroForOne ? CONTRACTS.token0 : CONTRACTS.token1;
  const inBalance = zeroForOne ? user.bal0 : user.bal1;
  const outBalance = zeroForOne ? user.bal1 : user.bal0;
  const inAllowance = zeroForOne ? user.allowanceRouter0 : user.allowanceRouter1;

  // Slippage validation (disallow 0% on swaps)
  const trimmedSlippage = slippageBpsStr.trim();
  const slippageValidInt = /^\d+$/.test(trimmedSlippage);
  const slippageBps = slippageValidInt ? Number(trimmedSlippage) : -1;
  let slippageError: string | undefined;
  if (!slippageValidInt || slippageBps < 1 || slippageBps > 5000) {
    slippageError =
      'Swaps require 1 to 5,000 bps (0.01% to 50.00%) slippage protection so minimum output / maximum input bounds hold.';
  }
  const slippageLowWarning =
    slippageError === undefined && slippageBps < 5
      ? 'Very low slippage (< 0.05%) may revert if pool price moves.'
      : undefined;
  const slippageHighWarning =
    slippageError === undefined && slippageBps > 500
      ? 'High slippage (> 5.00%) exposes this swap to unfavorable execution.'
      : undefined;

  // Deadline validation
  const trimmedDeadline = deadlineMinsStr.trim();
  const deadlineValidInt = /^\d+$/.test(trimmedDeadline);
  const deadlineMins = deadlineValidInt ? Number(trimmedDeadline) : 0;
  const deadlineError =
    !deadlineValidInt || deadlineMins < 1 || deadlineMins > 180
      ? 'Deadline must be a whole number between 1 and 180 minutes.'
      : undefined;

  // Custom receiver validation
  let receiverAddress: `0x${string}` | undefined = wallet.address;
  let receiverError: string | undefined;
  if (useCustomReceiver) {
    const trimmed = customReceiver.trim();
    if (!trimmed) {
      receiverError = 'Enter a receiver 0x… address or uncheck custom receiver.';
    } else if (!isAddress(trimmed)) {
      receiverError = 'Enter a valid Ethereum address (0x followed by 40 hex characters).';
    } else {
      receiverAddress = getAddress(trimmed);
    }
  }

  // Amount parsing
  const hasTypedAmount = amountInputStr.trim().length > 0;
  const parsedAmount = hasTypedAmount ? parseTokenInput(amountInputStr, 18) : { value: 0n };
  const specifiedAmount = parsedAmount.value ?? 0n;
  const amountSyntaxError =
    hasTypedAmount && parsedAmount.error
      ? parsedAmount.error
      : hasTypedAmount && specifiedAmount <= 0n
        ? 'Enter an amount greater than 0.'
        : undefined;

  const activeHookFeeBps = hook.isVaultInRange ? hook.hookFeeBps : 0;

  const quote = computeSwapQuote({
    amountSpecified: amountSyntaxError === undefined && specifiedAmount > 0n ? specifiedAmount : 0n,
    exactIn,
    zeroForOne,
    sqrtPriceX96: pool.sqrtPriceX96,
    poolLiquidity: pool.poolLiquidity,
    lpFee: pool.lpFee,
    hookFeeBps: activeHookFeeBps,
  });

  const amountOutMin =
    quote.valid && slippageError === undefined
      ? applySlippageMin(quote.amountOut, slippageBps)
      : 0n;
  const amountInMax =
    quote.valid && slippageError === undefined
      ? applySlippageMax(quote.amountIn, slippageBps)
      : 0n;

  const requiredInputForBalance = exactIn ? specifiedAmount : amountInMax;
  const zeroMinOutGuardError =
    exactIn && quote.valid && slippageError === undefined && amountOutMin === 0n
      ? 'Calculated minimum output rounds to 0; increase input size before swapping.'
      : undefined;

  const insufficientBalance =
    isSepolia &&
    quote.valid &&
    requiredInputForBalance > 0n &&
    requiredInputForBalance > inBalance;

  const quoteDepthError =
    hasTypedAmount && amountSyntaxError === undefined && specifiedAmount > 0n && !quote.valid
      ? quote.reason
      : undefined;

  const needsApproval =
    isSepolia &&
    quote.valid &&
    requiredInputForBalance > 0n &&
    inAllowance < requiredInputForBalance;

  const canExecuteSwap =
    isSepolia &&
    loaded &&
    amountSyntaxError === undefined &&
    slippageError === undefined &&
    deadlineError === undefined &&
    receiverError === undefined &&
    zeroMinOutGuardError === undefined &&
    quote.valid &&
    !insufficientBalance &&
    receiverAddress !== undefined &&
    (exactIn ? amountOutMin > 0n : amountInMax > 0n);

  const handleFlipDirection = () => {
    setZeroForOne((prev) => !prev);
  };

  const handleModeSwitch = (nextExactIn: boolean) => {
    if (nextExactIn === exactIn) return;
    setExactIn(nextExactIn);
  };

  const handleFillChip = (pct: bigint) => {
    if (inBalance <= 0n) return;
    const target = pct === 100n ? inBalance : (inBalance * pct) / 100n;
    setExactIn(true);
    setAmountInputStr(formatUnits(target, 18));
  };

  const handleSwapSubmit = async () => {
    if (!wallet.isConnected) {
      await wallet.connect();
      return;
    }
    if (!isSepolia) {
      await wallet.switchToSepolia();
      return;
    }
    if (!canExecuteSwap || !receiverAddress) return;

    const approvalAmount =
      approvalMode === 'unlimited' ? MAX_UINT256 : requiredInputForBalance;

    const steps = needsApproval
      ? [
          { id: 'approve', label: `Approve ${inSymbol} for V4SwapRouter` },
          { id: 'swap', label: `Swap ${inSymbol} for ${outSymbol}` },
        ]
      : [{ id: 'swap', label: `Swap ${inSymbol} for ${outSymbol}` }];

    await txFlow.executeTx({
      label: `Swap ${inSymbol} for ${outSymbol}`,
      steps,
      run: async ({ publicClient, walletClient, account, setStep }) => {
        let anyApprovalConfirmed = false;
        try {
          if (needsApproval) {
            setStep('approve', 'active');
            const { request: approveReq } = await publicClient.simulateContract({
              address: inTokenAddress,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'approve',
              args: [CONTRACTS.swapRouter, approvalAmount],
              account,
            });
            const approveHash = await walletClient.writeContract(approveReq);
            const approveReceipt = await publicClient.waitForTransactionReceipt({
              hash: approveHash,
            });
            if (approveReceipt.status === 'reverted') {
              throw new Error(`Approval transaction reverted (${approveHash}).`);
            }
            anyApprovalConfirmed = true;
            setStep('approve', 'completed', approveHash);
          }

          setStep('swap', 'active');
          const deadline = BigInt(Math.floor(Date.now() / 1000) + deadlineMins * 60);

          if (exactIn) {
            const { request: swapReq } = await publicClient.simulateContract({
              address: CONTRACTS.swapRouter,
              abi: V4_SWAP_ROUTER_ABI,
              functionName: 'swapExactTokensForTokens',
              args: [
                specifiedAmount,
                amountOutMin,
                zeroForOne,
                POOL_KEY,
                '0x',
                receiverAddress,
                deadline,
              ],
              account,
            });
            return await walletClient.writeContract(swapReq);
          }

          const { request: swapReq } = await publicClient.simulateContract({
            address: CONTRACTS.swapRouter,
            abi: V4_SWAP_ROUTER_ABI,
            functionName: 'swapTokensForExactTokens',
            args: [
              specifiedAmount,
              amountInMax,
              zeroForOne,
              POOL_KEY,
              '0x',
              receiverAddress,
              deadline,
            ],
            account,
          });
          return await walletClient.writeContract(swapReq);
        } catch (err) {
          if (anyApprovalConfirmed) {
            void refetch();
          }
          throw err;
        }
      },
    });
  };

  let ctaLabel = `Swap ${inSymbol} for ${outSymbol}`;
  if (!wallet.isConnected) {
    ctaLabel = 'Connect Wallet';
  } else if (!isSepolia) {
    ctaLabel = wallet.isSwitching ? 'Switching to Sepolia…' : 'Switch to Ethereum Sepolia';
  } else if (txFlow.isBusy) {
    ctaLabel = needsApproval ? `Approving & Swapping ${inSymbol}…` : `Swapping ${inSymbol}…`;
  } else if (needsApproval) {
    ctaLabel = `Approve ${inSymbol} & Swap`;
  }

  return (
    <div className="card feature-stack" data-testid="feature-swap">
      <div className="feature-header" style={{ marginBottom: 0 }}>
        <h2 style={{ fontSize: '1.15rem' }}>Swap Tokens</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            className="btn sm"
            data-testid="swap-settings-btn"
            aria-expanded={settingsOpen}
            aria-controls="swap-settings-panel"
            aria-label="Swap slippage and deadline settings"
            onClick={() => setSettingsOpen((prev) => !prev)}
          >
            <Settings2 size={15} aria-hidden="true" />
            <span className="num">
              {slippageError === undefined ? `${(slippageBps / 100).toFixed(2)}%` : 'Settings'}
            </span>
          </button>
          <span className="pill accent" translate="no">
            {txFlow.isBusy ? 'Transaction Active' : 'V4SwapRouter'}
          </span>
        </div>
      </div>

      <p className="feature-description" style={{ marginBottom: 0 }}>
        Trade <span translate="no">{vault.symbol0}</span> and{' '}
        <span translate="no">{vault.symbol1}</span> via{' '}
        <span translate="no">V4SwapRouter</span> using direct ERC-20 approval (no{' '}
        <span translate="no">Permit2</span> required).
      </p>

      <div
        className="tabs"
        role="tablist"
        aria-label="Swap execution mode"
        style={{ marginBottom: 0 }}
      >
        <button
          ref={(el) => {
            modeTabRefs.current.exactIn = el;
          }}
          id="swap-tab-exact-in"
          type="button"
          role="tab"
          aria-selected={exactIn}
          aria-controls="swap-tabpanel-exact-in"
          tabIndex={exactIn ? 0 : -1}
          className={`tab-btn${exactIn ? ' active' : ''}`}
          data-testid="swap-mode-exact-in"
          onClick={() => handleModeSwitch(true)}
          onKeyDown={(e) => handleModeTabKeyDown(e, 'exactIn')}
        >
          Exact In
        </button>
        <button
          ref={(el) => {
            modeTabRefs.current.exactOut = el;
          }}
          id="swap-tab-exact-out"
          type="button"
          role="tab"
          aria-selected={!exactIn}
          aria-controls="swap-tabpanel-exact-out"
          tabIndex={!exactIn ? 0 : -1}
          className={`tab-btn${!exactIn ? ' active' : ''}`}
          data-testid="swap-mode-exact-out"
          onClick={() => handleModeSwitch(false)}
          onKeyDown={(e) => handleModeTabKeyDown(e, 'exactOut')}
        >
          Exact Out
        </button>
      </div>

      <div
        id={exactIn ? 'swap-tabpanel-exact-in' : 'swap-tabpanel-exact-out'}
        role="tabpanel"
        aria-labelledby={exactIn ? 'swap-tab-exact-in' : 'swap-tab-exact-out'}
        className="feature-stack"
      >

      {settingsOpen && (
        <div
          id="swap-settings-panel"
          className="popover-panel"
          data-testid="swap-settings-panel"
        >
          <div className="input-well-header">
            <strong style={{ fontSize: '0.9rem' }}>Slippage &amp; Deadline Settings</strong>
            <button
              type="button"
              className="chip-btn"
              onClick={() => setSettingsOpen(false)}
            >
              Done
            </button>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <div className="form-label-row">
              <label htmlFor="swap-slippage-bps">Slippage Tolerance (bps, 100 bps = 1%)</label>
              <span className="num">
                {slippageError === undefined ? `${(slippageBps / 100).toFixed(2)}%` : 'Invalid'}
              </span>
            </div>
            <div className="chip-row" style={{ marginBottom: '8px' }}>
              {SLIPPAGE_PRESETS_BPS.map((preset) => (
                <button
                  key={preset.bps}
                  type="button"
                  className={`chip-btn num${slippageBps === preset.bps ? ' active' : ''}`}
                  data-testid={`swap-slippage-preset-${preset.bps}`}
                  onClick={() => setSlippageBpsStr(String(preset.bps))}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <input
              id="swap-slippage-bps"
              name="swapSlippageBps"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="50…"
              className="input"
              data-testid="swap-slippage-input"
              value={slippageBpsStr}
              onChange={(e) => setSlippageBpsStr(e.target.value)}
              aria-invalid={Boolean(slippageError)}
            />
            {slippageError && (
              <p className="field-error" role="alert" data-testid="swap-slippage-error">
                {slippageError}
              </p>
            )}
            {slippageLowWarning && <p className="field-warning">{slippageLowWarning}</p>}
            {slippageHighWarning && <p className="field-warning">{slippageHighWarning}</p>}
          </div>

          <div className="row-2">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="swap-deadline-mins" className="form-label-row">
                Transaction Deadline (minutes)
              </label>
              <input
                id="swap-deadline-mins"
                name="swapDeadlineMins"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="20…"
                className="input"
                data-testid="swap-deadline-input"
                value={deadlineMinsStr}
                onChange={(e) => setDeadlineMinsStr(e.target.value)}
                aria-invalid={Boolean(deadlineError)}
              />
              {deadlineError && (
                <p className="field-error" role="alert">
                  {deadlineError}
                </p>
              )}
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <span className="form-label-row">Router ERC-20 Approval Mode</span>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip-btn${approvalMode === 'exact' ? ' active' : ''}`}
                  data-testid="swap-approval-exact"
                  onClick={() => setApprovalMode('exact')}
                >
                  Exact Amount
                </button>
                <button
                  type="button"
                  className={`chip-btn${approvalMode === 'unlimited' ? ' active' : ''}`}
                  data-testid="swap-approval-unlimited"
                  onClick={() => setApprovalMode('unlimited')}
                >
                  Unlimited
                </button>
              </div>
            </div>
          </div>

          <label className="toggle-row">
            <input
              type="checkbox"
              checked={useCustomReceiver}
              onChange={(e) => setUseCustomReceiver(e.target.checked)}
              data-testid="swap-custom-receiver-toggle"
            />
            <span>Send swapped output to a custom receiver address</span>
          </label>

          {useCustomReceiver && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="swap-receiver-input" className="form-label-row">
                Custom Receiver Address
              </label>
              <input
                id="swap-receiver-input"
                name="swapReceiver"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="0x…"
                className="input mono"
                data-testid="swap-receiver-input"
                value={customReceiver}
                onChange={(e) => setCustomReceiver(e.target.value)}
                aria-invalid={Boolean(receiverError)}
              />
              {receiverError && (
                <p className="field-error" role="alert" data-testid="swap-receiver-error">
                  {receiverError}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Input Token Well */}
      <div className="input-well">
        <div className="input-well-header">
          <label htmlFor="swap-input-amount" className="input-label">
            {exactIn ? 'Sell (Exact Input)' : 'Sell (Estimated Input)'}
          </label>
          <span className="balance-meta num" translate="no">
            Balance: {wallet.isConnected ? `${formatTokenAmount(inBalance, 18, 4)} ${inSymbol}` : '—'}
          </span>
        </div>

        <div className="input-with-unit">
          <input
            id="swap-input-amount"
            name="swapInputAmount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.0…"
            className="input"
            data-testid="swap-input-amount"
            readOnly={!exactIn}
            value={
              exactIn
                ? amountInputStr
                : quote.valid
                  ? formatUnits(quote.amountIn, 18)
                  : ''
            }
            onChange={(e) => {
              if (exactIn) {
                setAmountInputStr(e.target.value);
              }
            }}
            aria-invalid={exactIn && Boolean(amountSyntaxError)}
          />
          <span className="token-badge" translate="no">
            {inSymbol}
          </span>
        </div>

        {isSepolia && (
          <div className="chip-row" role="group" aria-label={`Quick fill ${inSymbol} percentage`}>
            {FILL_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className="chip-btn"
                data-testid={`swap-fill-${chip.label.toLowerCase()}`}
                disabled={inBalance <= 0n}
                onClick={() => handleFillChip(chip.pct)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {exactIn && amountSyntaxError && (
          <p className="field-error" role="alert" data-testid="swap-amount-error">
            {amountSyntaxError}
          </p>
        )}
      </div>

      {/* Flip Row */}
      <div className="flip-row">
        <span className="flip-divider" aria-hidden="true" />
        <button
          type="button"
          className="btn btn-icon"
          aria-label="Flip swap direction"
          data-testid="swap-flip-btn"
          onClick={handleFlipDirection}
        >
          <ArrowUpDown size={16} aria-hidden="true" />
        </button>
        <span className="flip-divider" aria-hidden="true" />
      </div>

      {/* Output Token Well */}
      <div className="input-well">
        <div className="input-well-header">
          <label htmlFor="swap-output-amount" className="input-label">
            {exactIn ? 'Receive (Estimated Output)' : 'Receive (Exact Output)'}
          </label>
          <span className="balance-meta num" translate="no">
            Balance: {wallet.isConnected ? `${formatTokenAmount(outBalance, 18, 4)} ${outSymbol}` : '—'}
          </span>
        </div>

        <div className="input-with-unit">
          <input
            id="swap-output-amount"
            name="swapOutputAmount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.0…"
            className="input"
            data-testid="swap-output-amount"
            readOnly={exactIn}
            value={
              !exactIn
                ? amountInputStr
                : quote.valid
                  ? formatUnits(quote.amountOut, 18)
                  : ''
            }
            onChange={(e) => {
              if (!exactIn) {
                setAmountInputStr(e.target.value);
              }
            }}
            aria-invalid={!exactIn && Boolean(amountSyntaxError)}
          />
          <span className="token-badge" translate="no">
            {outSymbol}
          </span>
        </div>

        {!exactIn && amountSyntaxError && (
          <p className="field-error" role="alert" data-testid="swap-amount-error">
            {amountSyntaxError}
          </p>
        )}
      </div>

      {/* Inline zero / insufficient balance Faucet CTA */}
      {isSepolia && (inBalance === 0n || insufficientBalance) && (
        <div className="banner warning" data-testid="swap-zero-balance-banner">
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              {inBalance === 0n ? (
                <>
                  Your wallet holds <span className="num">0</span>{' '}
                  <span translate="no">{inSymbol}</span>. Mint testnet tokens in the Faucet to
                  swap.
                </>
              ) : (
                <>
                  Required <span translate="no">{inSymbol}</span> exceeds your balance (
                  <span className="num" translate="no">
                    {formatTokenAmount(inBalance, 18, 4)} {inSymbol}
                  </span>
                  ). Reduce the swap amount or mint more in Faucet.
                </>
              )}
            </div>
          </div>
          {onNavigateTab && (
            <div className="banner-actions">
              <button
                type="button"
                className="btn sm"
                data-testid="swap-goto-faucet-btn"
                onClick={() => onNavigateTab('faucet')}
              >
                Get {inSymbol} in Faucet
              </button>
            </div>
          )}
        </div>
      )}

      {quoteDepthError && (
        <div role="alert" className="banner danger" data-testid="swap-quote-error">
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>{quoteDepthError}</div>
          </div>
        </div>
      )}

      {zeroMinOutGuardError && (
        <div role="alert" className="banner danger">
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>{zeroMinOutGuardError}</div>
          </div>
        </div>
      )}

      {/* Quote & Fee Summary */}
      <div className="summary-box" data-testid="swap-quote-summary">
        <div className="summary-row">
          <span className="summary-key">Quote Basis</span>
          <span className="summary-val">Single-range spot estimate</span>
        </div>

        <div className="summary-row">
          <span className="summary-key">Pool Spot Price</span>
          <span className="summary-val num" translate="no">
            {loaded
              ? `1 ${inSymbol} = ${formatNumber(quote.spotPrice, 6)} ${outSymbol}`
              : '—'}
          </span>
        </div>

        <div className="summary-row">
          <span className="summary-key">Pool LP Fee</span>
          <span className="summary-val num" translate="no">
            {loaded
              ? `${formatNumber(pool.lpFee / 10_000, 2)}%${
                  quote.valid ? ` (${formatTokenAmount(quote.lpFeeAmount, 18, 6)} ${inSymbol})` : ''
                }`
              : '—'}
          </span>
        </div>

        <div className="summary-row">
          <span className="summary-key">
            <span translate="no">CuratorHook</span> Fee
          </span>
          <span className="summary-val num" translate="no" data-testid="swap-hook-fee-row">
            {!loaded ? (
              '—'
            ) : hook.isVaultInRange ? (
              `${(hook.hookFeeBps / 100).toFixed(2)}% on ${exactIn ? outSymbol : inSymbol}${
                quote.valid
                  ? ` (${formatTokenAmount(quote.hookFeeAmount, 18, 6)} ${exactIn ? outSymbol : inSymbol})`
                  : ''
              }`
            ) : (
              '0% hook fee (vault out of range)'
            )}
          </span>
        </div>

        {quote.valid && (
          <>
            <div className="summary-row">
              <span className="summary-key">Price Impact</span>
              <span
                className="summary-val num"
                style={{
                  color: quote.highPriceImpact ? 'var(--status-warning)' : 'var(--text-primary)',
                }}
              >
                {(quote.priceImpactBps / 100).toFixed(2)}%
                {quote.highPriceImpact ? ' (High impact)' : ''}
              </span>
            </div>

            <div className="summary-row">
              <span className="summary-key">
                {exactIn ? 'Minimum Received' : 'Maximum Input'}
              </span>
              <span className="summary-val num" translate="no" data-testid="swap-slippage-bound">
                {exactIn
                  ? `${formatTokenAmount(amountOutMin, 18, 6)} ${outSymbol}`
                  : `${formatTokenAmount(amountInMax, 18, 6)} ${inSymbol}`}
              </span>
            </div>
          </>
        )}

        <div className="summary-row">
          <span className="summary-key">
            <span translate="no">V4SwapRouter</span> Allowance
          </span>
          <span className="summary-val num" translate="no">
            {wallet.isConnected
              ? `${formatTokenAmount(inAllowance, 18, 4)} ${inSymbol}`
              : 'Connect wallet'}
          </span>
        </div>
      </div>

      {needsApproval && (
        <ol className="step-list" aria-label="Swap transaction steps" data-testid="swap-step-list">
          <li className="step-item active">
            <span className="step-badge num">1</span>
            <span>
              Approve <span translate="no">{inSymbol}</span> directly to{' '}
              <span translate="no">V4SwapRouter</span> (not <span translate="no">Permit2</span>)
            </span>
          </li>
          <li className="step-item">
            <span className="step-badge num">2</span>
            <span>
              Execute {exactIn ? 'Exact-In' : 'Exact-Out'} swap on pool
            </span>
          </li>
        </ol>
      )}

      {!settingsOpen && (slippageError || deadlineError || receiverError) && (
        <div
          role="alert"
          className="banner danger"
          data-testid="swap-collapsed-settings-error"
        >
          <div className="banner-copy">
            <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Invalid swap settings:</strong>{' '}
              {[slippageError, deadlineError, receiverError].filter(Boolean).join(' ')}
            </div>
          </div>
          <div className="banner-actions">
            <button
              type="button"
              className="btn sm"
              data-testid="swap-reopen-settings-btn"
              onClick={() => setSettingsOpen(true)}
            >
              Open Settings
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        className="btn primary cta-full"
        data-testid="swap-submit-btn"
        disabled={
          wallet.isConnected && isSepolia ? !canExecuteSwap || txFlow.isBusy : wallet.isSwitching
        }
        onClick={() => void handleSwapSubmit()}
      >
        {ctaLabel}
      </button>
      </div>
    </div>
  );
}
