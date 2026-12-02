import { useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, Info, Lock } from 'lucide-react';
import { formatUnits, getAddress, isAddress } from 'viem';
import {
  CONTRACTS,
  CURATOR_VAULT_ABI,
  DEAD_ADDRESS,
  ERC20_MINTABLE_ABI,
  MINIMUM_LIQUIDITY,
  SEPOLIA_CHAIN_ID,
} from '../../contracts';
import { formatTokenAmount, parseTokenInput, shortenAddress } from '../../lib/format';
import {
  MAX_UINT256,
  applySlippageMin,
  computeVaultDepositPreview,
  computeVaultWithdrawPreview,
  floorSqrt,
} from '../../lib/v4Math';
import type { FeatureWorkspaceProps } from '../../types';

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

function isValidDepositPair(
  amount0Desired: bigint,
  amount1Desired: bigint,
  state: FeatureWorkspaceProps['state'],
): boolean {
  const preview = computeVaultDepositPreview(amount0Desired, amount1Desired, state);
  return (
    preview.expectedShares > 0n &&
    preview.amount0Used <= amount0Desired &&
    preview.amount1Used <= amount1Desired
  );
}

function solveAutoSyncTarget(
  fixedDesired: bigint,
  state: FeatureWorkspaceProps['state'],
  solveFor: 0 | 1,
): bigint {
  if (fixedDesired <= 0n || state.vault.totalSupply === 0n) return 0n;

  const probe =
    solveFor === 1
      ? computeVaultDepositPreview(fixedDesired, MAX_UINT256, state)
      : computeVaultDepositPreview(MAX_UINT256, fixedDesired, state);
  const candidate = solveFor === 1 ? probe.amount1Used : probe.amount0Used;
  if (probe.expectedShares === 0n || probe.amount0Used === 0n || probe.amount1Used === 0n) {
    return 0n;
  }

  const isPairValid = (val: bigint): boolean =>
    solveFor === 1
      ? isValidDepositPair(fixedDesired, val, state)
      : isValidDepositPair(val, fixedDesired, state);

  if (isPairValid(candidate)) {
    return candidate;
  }

  const previewFor = (val: bigint) =>
    solveFor === 1
      ? computeVaultDepositPreview(fixedDesired, val, state)
      : computeVaultDepositPreview(val, fixedDesired, state);

  // Phase 1: Fixed-input cap (amount0Used <= amount0Desired, resp. amount1Used <= amount1Desired)
  // is strictly monotonic (downward-closed) in the counterpart amount.
  let lo = 1n;
  let hi = candidate;
  let cap = 0n;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1n;
    const p = previewFor(mid);
    const fixedUsed = solveFor === 1 ? p.amount0Used : p.amount1Used;
    if (fixedUsed <= fixedDesired) {
      cap = mid;
      lo = mid + 1n;
    } else {
      hi = mid - 1n;
    }
  }
  if (cap === 0n) return 0n;

  const capPreview = previewFor(cap);
  if (capPreview.expectedShares === 0n) return 0n;
  const capSelfUsed = solveFor === 1 ? capPreview.amount1Used : capPreview.amount0Used;
  if (capSelfUsed <= cap) return cap;

  // Phase 2a: Exact local downward scan from cap (resolves ceil sawtooth plateaus up to 1024 wei).
  const maxLinearStep = cap > 1024n ? 1023n : cap - 1n;
  for (let step = 1n; step <= maxLinearStep; step++) {
    const nextVal = cap - step;
    if (isPairValid(nextVal)) {
      return nextVal;
    }
  }

  // Phase 2b: Multi-scale probe below cap - 1024n if plateau exceeds 1024 wei, then refine upward.
  if (cap <= 1024n) return 0n;
  const upperRem = cap - 1024n;
  let best = 0n;

  let delta = 1n;
  while (delta < upperRem) {
    const probeVal = upperRem - delta;
    if (isPairValid(probeVal)) {
      best = probeVal;
      break;
    }
    delta = delta + (delta >> 2n) + 1n;
  }

  if (best === 0n) {
    const stride = upperRem > 10_000n ? upperRem / 10_000n : 1n;
    for (let i = 1n; i <= 512n; i++) {
      const probeVal = upperRem > i * stride ? upperRem - i * stride : 0n;
      if (probeVal < 1n) break;
      if (isPairValid(probeVal)) {
        best = probeVal;
        break;
      }
    }
  }

  if (best === 0n) {
    let bLo = 1n;
    let bHi = upperRem;
    while (bLo <= bHi) {
      const mid = (bLo + bHi) >> 1n;
      const p = previewFor(mid);
      if (p.expectedShares === 0n) {
        bLo = mid + 1n;
      } else {
        const selfUsed = solveFor === 1 ? p.amount1Used : p.amount0Used;
        if (selfUsed <= mid) {
          best = mid;
          bLo = mid + 1n;
        } else {
          bHi = mid - 1n;
        }
      }
    }
  }

  if (best > 0n && best < upperRem) {
    let rLo = best + 1n;
    let rHi = upperRem;
    for (let iter = 0; iter < 48 && rLo <= rHi; iter++) {
      const mid = (rLo + rHi) >> 1n;
      if (isPairValid(mid)) {
        best = mid;
        rLo = mid + 1n;
      } else {
        rHi = mid - 1n;
      }
    }
  }

  return best;
}

export function solveAutoSyncAmount1(
  amount0Desired: bigint,
  state: FeatureWorkspaceProps['state'],
): bigint {
  return solveAutoSyncTarget(amount0Desired, state, 1);
}

export function solveAutoSyncAmount0(
  amount1Desired: bigint,
  state: FeatureWorkspaceProps['state'],
): bigint {
  return solveAutoSyncTarget(amount1Desired, state, 0);
}

export function VaultFeature({
  state,
  wallet,
  txFlow,
  refetch,
  onNavigateTab,
}: FeatureWorkspaceProps) {
  const { vault, hook, user, lastUpdatedBlock } = state;
  const loaded = lastUpdatedBlock !== null;

  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const modeTabRefs = useRef<Partial<Record<'deposit' | 'withdraw', HTMLButtonElement | null>>>({});

  const handleModeTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentMode: 'deposit' | 'withdraw',
  ) => {
    const order: readonly ('deposit' | 'withdraw')[] = ['deposit', 'withdraw'];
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
      setMode(target);
      modeTabRefs.current[target]?.focus();
    }
  };

  // Deposit state
  const [amount0Str, setAmount0Str] = useState('');
  const [amount1Str, setAmount1Str] = useState('');
  const [autoSyncRatio, setAutoSyncRatio] = useState(true);
  const [approvalMode, setApprovalMode] = useState<'exact' | 'unlimited'>('exact');
  const [depositSlippageBpsStr, setDepositSlippageBpsStr] = useState('50');
  const [useDepositReceiver, setUseDepositReceiver] = useState(false);
  const [depositReceiverStr, setDepositReceiverStr] = useState('');

  // Withdraw state
  const [withdrawSharesStr, setWithdrawSharesStr] = useState('');
  const [withdrawSlippageBpsStr, setWithdrawSlippageBpsStr] = useState('50');
  const [useWithdrawReceiver, setUseWithdrawReceiver] = useState(false);
  const [withdrawReceiverStr, setWithdrawReceiverStr] = useState('');

  // cvLP Transfer & Approve panel state
  const [transferToStr, setTransferToStr] = useState('');
  const [transferAmountStr, setTransferAmountStr] = useState('');
  const [approveSpenderStr, setApproveSpenderStr] = useState('');
  const [approveAmountStr, setApproveAmountStr] = useState('');

  const isSepolia =
    wallet.isConnected && !wallet.isWrongNetwork && wallet.chainId === SEPOLIA_CHAIN_ID;

  // Vault deposit branch detection
  const isBranch1 = loaded && vault.totalSupply === 0n;
  const isBranch2 = loaded && vault.totalSupply > 0n && vault.activeLiquidity === 0n;
  const isBranch3 = loaded && vault.totalSupply > 0n && vault.activeLiquidity > 0n;

  const effIdle0 = vault.idle0 + hook.claimableVaultFees0;
  const effIdle1 = vault.idle1 + hook.claimableVaultFees1;
  const isBranch2ZeroIdle = isBranch2 && effIdle0 === 0n && effIdle1 === 0n;

  // Probe requiredRatio and single-sided allowance when totalSupply > 0
  const baselineProbe = loaded ? computeVaultDepositPreview(0n, 0n, state) : null;
  const requiredRatio = baselineProbe?.requiredRatio ?? null;
  const singleSidedOnly0 =
    loaded &&
    vault.totalSupply > 0n &&
    requiredRatio === null &&
    computeVaultDepositPreview(10n ** 18n, 0n, state).expectedShares > 0n;
  const singleSidedOnly1 =
    loaded &&
    vault.totalSupply > 0n &&
    requiredRatio === null &&
    computeVaultDepositPreview(0n, 10n ** 18n, state).expectedShares > 0n;

  // Deposit inputs parsing
  const hasAmt0 = amount0Str.trim().length > 0;
  const hasAmt1 = amount1Str.trim().length > 0;
  const parsed0 = hasAmt0 ? parseTokenInput(amount0Str, 18) : { value: 0n };
  const parsed1 = hasAmt1 ? parseTokenInput(amount1Str, 18) : { value: 0n };
  const amount0Bn = parsed0.value ?? 0n;
  const amount1Bn = parsed1.value ?? 0n;

  const depositSlippageValid = /^\d+$/.test(depositSlippageBpsStr.trim());
  const depositSlippageBps = depositSlippageValid ? Number(depositSlippageBpsStr.trim()) : -1;
  const depositSlippageError =
    !depositSlippageValid || depositSlippageBps < 0 || depositSlippageBps > 5000
      ? 'Slippage must be between 0 and 5,000 bps (0% to 50%).'
      : undefined;

  let depositReceiver: `0x${string}` | undefined = wallet.address;
  let depositReceiverError: string | undefined;
  if (useDepositReceiver) {
    const trimmed = depositReceiverStr.trim();
    if (!trimmed) {
      depositReceiverError = 'Enter a receiver 0x… address or uncheck custom receiver.';
    } else if (!isAddress(trimmed)) {
      depositReceiverError = 'Enter a valid Ethereum address (0x followed by 40 hex characters).';
    } else {
      depositReceiver = getAddress(trimmed);
    }
  }

  const depositPreview =
    loaded && parsed0.error === undefined && parsed1.error === undefined
      ? computeVaultDepositPreview(amount0Bn, amount1Bn, state)
      : { expectedShares: 0n, amount0Used: 0n, amount1Used: 0n, requiredRatio };

  // Branch 1 MINIMUM_LIQUIDITY guard
  let branch1Error: string | undefined;
  if (isBranch1 && (hasAmt0 || hasAmt1) && parsed0.error === undefined && parsed1.error === undefined) {
    if (amount0Bn === 0n || amount1Bn === 0n) {
      branch1Error = `First vault deposit requires both ${vault.symbol0} and ${vault.symbol1} > 0.`;
    } else if (floorSqrt(amount0Bn * amount1Bn) <= MINIMUM_LIQUIDITY) {
      branch1Error = `Initial deposit must mint more than ${MINIMUM_LIQUIDITY.toString()} wei of shares (MINIMUM_LIQUIDITY).`;
    }
  }

  const zeroSharesError =
    loaded &&
    !isBranch1 &&
    !isBranch2ZeroIdle &&
    (hasAmt0 || hasAmt1) &&
    parsed0.error === undefined &&
    parsed1.error === undefined &&
    (amount0Bn > 0n || amount1Bn > 0n) &&
    depositPreview.expectedShares === 0n
      ? 'Deposit amounts produce 0 cvLP shares (enter proportional non-zero amounts for the active range).'
      : undefined;

  const exceedsDesired0 =
    loaded &&
    parsed0.error === undefined &&
    parsed1.error === undefined &&
    depositPreview.expectedShares > 0n &&
    depositPreview.amount0Used > amount0Bn;
  const exceedsDesired1 =
    loaded &&
    parsed0.error === undefined &&
    parsed1.error === undefined &&
    depositPreview.expectedShares > 0n &&
    depositPreview.amount1Used > amount1Bn;

  const desiredCapError =
    exceedsDesired0 || exceedsDesired1
      ? `Required ${exceedsDesired0 && exceedsDesired1 ? `${vault.symbol0} and ${vault.symbol1}` : exceedsDesired0 ? vault.symbol0 : vault.symbol1} (${exceedsDesired0 ? `${formatTokenAmount(depositPreview.amount0Used, 18, 6)} ${vault.symbol0}` : ''}${exceedsDesired0 && exceedsDesired1 ? ', ' : ''}${exceedsDesired1 ? `${formatTokenAmount(depositPreview.amount1Used, 18, 6)} ${vault.symbol1}` : ''}) exceeds desired input due to onchain ceil rounding (SlippageExceeded). Increase desired amount or reduce the counterpart amount.`
      : undefined;

  const insufficientBal0 = isSepolia && amount0Bn > 0n && amount0Bn > user.bal0;
  const insufficientBal1 = isSepolia && amount1Bn > 0n && amount1Bn > user.bal1;
  const zeroNeededBalance =
    isSepolia &&
    ((!singleSidedOnly1 && user.bal0 === 0n) || (!singleSidedOnly0 && user.bal1 === 0n));

  const amount0Min = applySlippageMin(depositPreview.amount0Used, depositSlippageBps);
  const amount1Min = applySlippageMin(depositPreview.amount1Used, depositSlippageBps);

  const hasExcess0 =
    depositPreview.expectedShares > 0n && amount0Bn > depositPreview.amount0Used;
  const hasExcess1 =
    depositPreview.expectedShares > 0n && amount1Bn > depositPreview.amount1Used;

  const needApprove0 =
    isSepolia &&
    depositPreview.amount0Used > 0n &&
    user.allowanceVault0 < depositPreview.amount0Used;
  const needApprove1 =
    isSepolia &&
    depositPreview.amount1Used > 0n &&
    user.allowanceVault1 < depositPreview.amount1Used;

  const canDeposit =
    isSepolia &&
    loaded &&
    !isBranch2ZeroIdle &&
    parsed0.error === undefined &&
    parsed1.error === undefined &&
    depositSlippageError === undefined &&
    depositReceiverError === undefined &&
    branch1Error === undefined &&
    zeroSharesError === undefined &&
    desiredCapError === undefined &&
    depositPreview.expectedShares > 0n &&
    depositPreview.amount0Used <= amount0Bn &&
    depositPreview.amount1Used <= amount1Bn &&
    !insufficientBal0 &&
    !insufficientBal1 &&
    depositReceiver !== undefined;

  const handleAmount0Change = (nextRaw: string) => {
    setAmount0Str(nextRaw);
    if (!autoSyncRatio || requiredRatio === null) return;
    if (!nextRaw.trim()) {
      setAmount1Str('');
      return;
    }
    const p = parseTokenInput(nextRaw, 18);
    if (p.error !== undefined || p.value === undefined) {
      setAmount1Str('');
      return;
    }
    if (p.value <= 0n) {
      setAmount1Str('0');
      return;
    }
    const synced1 = solveAutoSyncAmount1(p.value, state);
    setAmount1Str(synced1 > 0n ? formatUnits(synced1, 18) : '0');
  };

  const handleAmount1Change = (nextRaw: string) => {
    setAmount1Str(nextRaw);
    if (!autoSyncRatio || requiredRatio === null) return;
    if (!nextRaw.trim()) {
      setAmount0Str('');
      return;
    }
    const p = parseTokenInput(nextRaw, 18);
    if (p.error !== undefined || p.value === undefined) {
      setAmount0Str('');
      return;
    }
    if (p.value <= 0n) {
      setAmount0Str('0');
      return;
    }
    const synced0 = solveAutoSyncAmount0(p.value, state);
    setAmount0Str(synced0 > 0n ? formatUnits(synced0, 18) : '0');
  };

  const handleDepositChip = (tokenIndex: 0 | 1, pct: bigint) => {
    const bal = tokenIndex === 0 ? user.bal0 : user.bal1;
    if (bal <= 0n) return;
    const target = pct === 100n ? bal : (bal * pct) / 100n;
    const formatted = formatUnits(target, 18);
    if (tokenIndex === 0) {
      handleAmount0Change(formatted);
    } else {
      handleAmount1Change(formatted);
    }
  };

  const handleDepositSubmit = async () => {
    if (!wallet.isConnected) {
      await wallet.connect();
      return;
    }
    if (!isSepolia) {
      await wallet.switchToSepolia();
      return;
    }
    if (
      !canDeposit ||
      !depositReceiver ||
      amount0Bn < depositPreview.amount0Used ||
      amount1Bn < depositPreview.amount1Used
    ) {
      return;
    }

    const approveAmt0 =
      approvalMode === 'unlimited'
        ? MAX_UINT256
        : amount0Bn >= depositPreview.amount0Used
          ? amount0Bn
          : depositPreview.amount0Used;
    const approveAmt1 =
      approvalMode === 'unlimited'
        ? MAX_UINT256
        : amount1Bn >= depositPreview.amount1Used
          ? amount1Bn
          : depositPreview.amount1Used;

    const steps = [
      ...(needApprove0 ? [{ id: 'approve0', label: `Approve ${vault.symbol0}` }] : []),
      ...(needApprove1 ? [{ id: 'approve1', label: `Approve ${vault.symbol1}` }] : []),
      { id: 'deposit', label: 'Deposit into CuratorVault' },
    ];

    await txFlow.executeTx({
      label: 'Deposit into CuratorVault',
      steps,
      run: async ({ publicClient, walletClient, account, setStep }) => {
        let anyApprovalConfirmed = false;
        try {
          if (needApprove0) {
            setStep('approve0', 'active');
            const { request } = await publicClient.simulateContract({
              address: CONTRACTS.token0,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'approve',
              args: [CONTRACTS.curatorVault, approveAmt0],
              account,
            });
            const h0 = await walletClient.writeContract(request);
            const r0 = await publicClient.waitForTransactionReceipt({ hash: h0 });
            if (r0.status === 'reverted') {
              throw new Error(`${vault.symbol0} approval reverted (${h0}).`);
            }
            anyApprovalConfirmed = true;
            setStep('approve0', 'completed', h0);
          }

          if (needApprove1) {
            setStep('approve1', 'active');
            const { request } = await publicClient.simulateContract({
              address: CONTRACTS.token1,
              abi: ERC20_MINTABLE_ABI,
              functionName: 'approve',
              args: [CONTRACTS.curatorVault, approveAmt1],
              account,
            });
            const h1 = await walletClient.writeContract(request);
            const r1 = await publicClient.waitForTransactionReceipt({ hash: h1 });
            if (r1.status === 'reverted') {
              throw new Error(`${vault.symbol1} approval reverted (${h1}).`);
            }
            anyApprovalConfirmed = true;
            setStep('approve1', 'completed', h1);
          }

          setStep('deposit', 'active');
          const { request } = await publicClient.simulateContract({
            address: CONTRACTS.curatorVault,
            abi: CURATOR_VAULT_ABI,
            functionName: 'deposit',
            args: [amount0Bn, amount1Bn, amount0Min, amount1Min, depositReceiver],
            account,
          });
          return await walletClient.writeContract(request);
        } catch (err) {
          if (anyApprovalConfirmed) {
            void refetch();
          }
          throw err;
        }
      },
    });
  };

  // Withdraw logic
  const hasSharesInput = withdrawSharesStr.trim().length > 0;
  const parsedWithdraw = hasSharesInput ? parseTokenInput(withdrawSharesStr, 18) : { value: 0n };
  const withdrawSharesBn = parsedWithdraw.value ?? 0n;
  const withdrawAmountError =
    hasSharesInput && parsedWithdraw.error
      ? parsedWithdraw.error
      : hasSharesInput && withdrawSharesBn <= 0n
        ? 'Enter a cvLP share amount greater than 0.'
        : isSepolia && withdrawSharesBn > user.shares
          ? `Exceeds your cvLP balance (${formatTokenAmount(user.shares, 18, 4)} cvLP).`
          : undefined;

  const withdrawSlippageValid = /^\d+$/.test(withdrawSlippageBpsStr.trim());
  const withdrawSlippageBps = withdrawSlippageValid ? Number(withdrawSlippageBpsStr.trim()) : -1;
  const withdrawSlippageError =
    !withdrawSlippageValid || withdrawSlippageBps < 0 || withdrawSlippageBps > 5000
      ? 'Slippage must be between 0 and 5,000 bps (0% to 50%).'
      : undefined;

  let withdrawReceiver: `0x${string}` | undefined = wallet.address;
  let withdrawReceiverError: string | undefined;
  if (useWithdrawReceiver) {
    const trimmed = withdrawReceiverStr.trim();
    if (!trimmed) {
      withdrawReceiverError = 'Enter a receiver 0x… address or uncheck custom receiver.';
    } else if (!isAddress(trimmed)) {
      withdrawReceiverError = 'Enter a valid Ethereum address (0x followed by 40 hex characters).';
    } else {
      withdrawReceiver = getAddress(trimmed);
    }
  }

  const withdrawPreview =
    loaded && withdrawAmountError === undefined && withdrawSharesBn > 0n
      ? computeVaultWithdrawPreview(withdrawSharesBn, state)
      : { expected0: 0n, expected1: 0n };

  const withdrawMin0 = applySlippageMin(withdrawPreview.expected0, withdrawSlippageBps);
  const withdrawMin1 = applySlippageMin(withdrawPreview.expected1, withdrawSlippageBps);

  const clampedWithdrawShares =
    vault.totalSupply > 0n && withdrawSharesBn > vault.totalSupply
      ? vault.totalSupply
      : withdrawSharesBn;
  const liquidityToRemove =
    vault.totalSupply > 0n && vault.activeLiquidity > 0n
      ? (clampedWithdrawShares * vault.activeLiquidity) / vault.totalSupply
      : 0n;
  const isTinyShareZeroOut =
    loaded &&
    withdrawSharesBn > 0n &&
    withdrawAmountError === undefined &&
    withdrawPreview.expected0 === 0n &&
    withdrawPreview.expected1 === 0n;
  const isTinyShareSkipPoke =
    loaded &&
    withdrawSharesBn > 0n &&
    withdrawAmountError === undefined &&
    vault.activeLiquidity > 0n &&
    liquidityToRemove === 0n;

  const canWithdraw =
    isSepolia &&
    loaded &&
    withdrawAmountError === undefined &&
    withdrawSlippageError === undefined &&
    withdrawReceiverError === undefined &&
    withdrawSharesBn > 0n &&
    withdrawSharesBn <= user.shares &&
    withdrawReceiver !== undefined;

  const handleWithdrawChip = (pct: bigint) => {
    if (user.shares <= 0n) return;
    const target = pct === 100n ? user.shares : (user.shares * pct) / 100n;
    setWithdrawSharesStr(formatUnits(target, 18));
  };

  const handleWithdrawSubmit = async () => {
    if (!wallet.isConnected) {
      await wallet.connect();
      return;
    }
    if (!isSepolia) {
      await wallet.switchToSepolia();
      return;
    }
    if (!canWithdraw || !withdrawReceiver) return;

    await txFlow.executeTx({
      label: 'Withdraw from CuratorVault',
      steps: [{ id: 'withdraw', label: 'Burn cvLP & Withdraw Reserves' }],
      run: async ({ publicClient, walletClient, account, setStep }) => {
        setStep('withdraw', 'active');
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'withdraw',
          args: [withdrawSharesBn, withdrawMin0, withdrawMin1, withdrawReceiver],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  // cvLP Transfer & Approve handlers
  const transferToTrimmed = transferToStr.trim();
  const transferToError =
    transferToTrimmed.length > 0 && !isAddress(transferToTrimmed)
      ? 'Enter a valid recipient 0x… address.'
      : undefined;
  const transferParsed = transferAmountStr.trim()
    ? parseTokenInput(transferAmountStr, 18)
    : { value: undefined };
  const transferAmountBn = transferParsed.value;
  const transferAmountError =
    transferAmountStr.trim().length > 0
      ? transferParsed.error ??
        (transferAmountBn !== undefined && transferAmountBn <= 0n
          ? 'Transfer amount must be greater than 0.'
          : isSepolia && transferAmountBn !== undefined && transferAmountBn > user.shares
            ? `Exceeds your cvLP balance (${formatTokenAmount(user.shares, 18, 4)} cvLP).`
            : undefined)
      : undefined;

  const canTransferShares =
    isSepolia &&
    isAddress(transferToTrimmed) &&
    transferAmountError === undefined &&
    transferAmountBn !== undefined &&
    transferAmountBn > 0n &&
    transferAmountBn <= user.shares;

  const handleTransferShares = async () => {
    if (!canTransferShares || !transferAmountBn) return;
    const toAddr = getAddress(transferToTrimmed);
    await txFlow.executeTx({
      label: 'Transfer cvLP Shares',
      steps: [{ id: 'transfer', label: 'Transfer cvLP' }],
      run: async ({ publicClient, walletClient, account, setStep }) => {
        setStep('transfer', 'active');
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'transfer',
          args: [toAddr, transferAmountBn],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  const approveSpenderTrimmed = approveSpenderStr.trim();
  const approveSpenderError =
    approveSpenderTrimmed.length > 0 && !isAddress(approveSpenderTrimmed)
      ? 'Enter a valid spender 0x… address.'
      : undefined;
  const approveParsed = approveAmountStr.trim()
    ? parseTokenInput(approveAmountStr, 18)
    : { value: undefined };
  const approveAmountBn = approveParsed.value;
  const approveAmountError =
    approveAmountStr.trim().length > 0 ? approveParsed.error : undefined;

  const canApproveShares =
    isSepolia &&
    isAddress(approveSpenderTrimmed) &&
    approveAmountError === undefined &&
    approveAmountBn !== undefined &&
    approveAmountBn >= 0n;

  const handleApproveShares = async () => {
    if (!canApproveShares || approveAmountBn === undefined) return;
    const spenderAddr = getAddress(approveSpenderTrimmed);
    await txFlow.executeTx({
      label: 'Approve cvLP Spender',
      steps: [{ id: 'approve-cvlp', label: 'Approve cvLP Spender' }],
      run: async ({ publicClient, walletClient, account, setStep }) => {
        setStep('approve-cvlp', 'active');
        const { request } = await publicClient.simulateContract({
          address: CONTRACTS.curatorVault,
          abi: CURATOR_VAULT_ABI,
          functionName: 'approve',
          args: [spenderAddr, approveAmountBn],
          account,
        });
        return walletClient.writeContract(request);
      },
    });
  };

  let depositCtaLabel = 'Deposit into Vault';
  if (!wallet.isConnected) {
    depositCtaLabel = 'Connect Wallet';
  } else if (!isSepolia) {
    depositCtaLabel = wallet.isSwitching ? 'Switching to Sepolia…' : 'Switch to Ethereum Sepolia';
  } else if (txFlow.isBusy) {
    depositCtaLabel = needApprove0 || needApprove1 ? 'Approving & Depositing…' : 'Depositing…';
  } else if (needApprove0 || needApprove1) {
    depositCtaLabel = 'Approve & Deposit';
  }

  let withdrawCtaLabel = 'Withdraw Reserves';
  if (!wallet.isConnected) {
    withdrawCtaLabel = 'Connect Wallet';
  } else if (!isSepolia) {
    withdrawCtaLabel = wallet.isSwitching ? 'Switching to Sepolia…' : 'Switch to Ethereum Sepolia';
  } else if (txFlow.isBusy) {
    withdrawCtaLabel = 'Withdrawing…';
  }

  return (
    <div className="card feature-stack" data-testid="feature-vault">
      <div className="feature-header" style={{ marginBottom: 0 }}>
        <h2 style={{ fontSize: '1.15rem' }}>Vault Depositor Workspace</h2>
        <span className="pill accent">
          {txFlow.isBusy ? 'Transaction Active' : 'Primary Workspace'}
        </span>
      </div>

      <p className="feature-description" style={{ marginBottom: 0 }}>
        Deposit <span translate="no">{vault.symbol0}</span> and{' '}
        <span translate="no">{vault.symbol1}</span> into the managed Uniswap v4 vault to mint{' '}
        <span translate="no">cvLP</span> shares, or burn shares permissionlessly to withdraw
        underlying reserves at any time.
      </p>

      <div
        className="tabs"
        role="tablist"
        aria-label="Vault action mode"
        style={{ marginBottom: 0 }}
      >
        <button
          ref={(el) => {
            modeTabRefs.current.deposit = el;
          }}
          id="vault-tab-deposit"
          type="button"
          role="tab"
          aria-selected={mode === 'deposit'}
          aria-controls="vault-tabpanel-deposit"
          tabIndex={mode === 'deposit' ? 0 : -1}
          className={`tab-btn${mode === 'deposit' ? ' active' : ''}`}
          data-testid="vault-mode-deposit"
          onClick={() => setMode('deposit')}
          onKeyDown={(e) => handleModeTabKeyDown(e, 'deposit')}
        >
          Deposit
        </button>
        <button
          ref={(el) => {
            modeTabRefs.current.withdraw = el;
          }}
          id="vault-tab-withdraw"
          type="button"
          role="tab"
          aria-selected={mode === 'withdraw'}
          aria-controls="vault-tabpanel-withdraw"
          tabIndex={mode === 'withdraw' ? 0 : -1}
          className={`tab-btn${mode === 'withdraw' ? ' active' : ''}`}
          data-testid="vault-mode-withdraw"
          onClick={() => setMode('withdraw')}
          onKeyDown={(e) => handleModeTabKeyDown(e, 'withdraw')}
        >
          Withdraw
        </button>
      </div>

      {mode === 'deposit' ? (
        <div
          id="vault-tabpanel-deposit"
          role="tabpanel"
          aria-labelledby="vault-tab-deposit"
          className="feature-stack"
          data-testid="vault-deposit-panel"
        >
          {/* Branch Disclosures */}
          {isBranch1 && (
            <div className="banner warning" data-testid="vault-branch1-disclosure">
              <div className="banner-copy">
                <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong>First deposit rules:</strong> Supply both{' '}
                  <span translate="no">{vault.symbol0}</span> and{' '}
                  <span translate="no">{vault.symbol1}</span>.{' '}
                  <span className="num">MINIMUM_LIQUIDITY = 1,000</span> wei of initial shares are
                  permanently locked to{' '}
                  <span className="mono" translate="no">
                    {shortenAddress(DEAD_ADDRESS)}
                  </span>{' '}
                  with no excess refund.
                </div>
              </div>
            </div>
          )}

          {isBranch2 && (
            <div className="banner warning" data-testid="vault-branch2-disclosure">
              <div className="banner-copy">
                <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong>Idle-only mode:</strong> The vault currently has{' '}
                  <span className="num">0</span> active pool liquidity (awaiting Curator{' '}
                  <span className="mono">initializePosition</span>). Deposits price against idle
                  reserves using <span className="mono">Math.Rounding.Ceil</span>.
                </div>
              </div>
            </div>
          )}

          {isBranch2ZeroIdle && (
            <div role="alert" className="banner danger" data-testid="vault-branch2-empty-guard">
              <div className="banner-copy">
                <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong>Deposits blocked:</strong> Vault supply is non-zero while both effective
                  idle balances are <span className="num">0</span>, which would divide by zero
                  onchain.
                </div>
              </div>
            </div>
          )}

          {loaded && vault.totalSupply > 0n && requiredRatio === null && !isBranch2ZeroIdle && (
            <div className="disclosure-box" data-testid="vault-single-sided-disclosure">
              <strong>Single-sided range active:</strong> Only{' '}
              <span translate="no">
                {singleSidedOnly0 ? vault.symbol0 : singleSidedOnly1 ? vault.symbol1 : 'one token'}
              </span>{' '}
              is required at the current tick; leave the unused token at{' '}
              <span className="num">0</span>.
            </div>
          )}

          {/* Ratio sync & approval mode */}
          <div className="input-well-header">
            <label className="toggle-row">
              <input
                type="checkbox"
                checked={autoSyncRatio && requiredRatio !== null}
                disabled={requiredRatio === null}
                onChange={(e) => setAutoSyncRatio(e.target.checked)}
                data-testid="vault-auto-sync-toggle"
              />
              <span>
                Auto-sync ratio{' '}
                {requiredRatio === null ? '(Single-sided / initial)' : ''}
              </span>
            </label>

            <div className="chip-row" role="group" aria-label="Vault ERC-20 approval mode">
              <button
                type="button"
                className={`chip-btn${approvalMode === 'exact' ? ' active' : ''}`}
                data-testid="vault-approval-exact"
                onClick={() => setApprovalMode('exact')}
              >
                Exact Approve
              </button>
              <button
                type="button"
                className={`chip-btn${approvalMode === 'unlimited' ? ' active' : ''}`}
                data-testid="vault-approval-unlimited"
                onClick={() => setApprovalMode('unlimited')}
              >
                Unlimited
              </button>
            </div>
          </div>

          {/* Token 0 Input */}
          <div className="input-well">
            <div className="input-well-header">
              <label htmlFor="vault-deposit-amount0" className="input-label">
                <span translate="no">{vault.symbol0}</span> Desired
              </label>
              <span className="balance-meta num" translate="no">
                Balance: {wallet.isConnected ? `${formatTokenAmount(user.bal0, 18, 4)} ${vault.symbol0}` : '—'}
              </span>
            </div>

            <div className="input-with-unit">
              <input
                id="vault-deposit-amount0"
                name="vaultDepositAmount0"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.0…"
                className="input"
                data-testid="vault-deposit-amount0"
                value={amount0Str}
                onChange={(e) => handleAmount0Change(e.target.value)}
                aria-invalid={Boolean(parsed0.error || insufficientBal0)}
              />
              <span className="token-badge" translate="no">
                {vault.symbol0}
              </span>
            </div>

            {isSepolia && (
              <div className="chip-row" role="group" aria-label={`Quick fill ${vault.symbol0}`}>
                {FILL_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    className="chip-btn"
                    data-testid={`vault-fill0-${chip.label.toLowerCase()}`}
                    disabled={user.bal0 <= 0n}
                    onClick={() => handleDepositChip(0, chip.pct)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            {parsed0.error && hasAmt0 && (
              <p className="field-error" role="alert">
                {parsed0.error}
              </p>
            )}
            {insufficientBal0 && (
              <p className="field-error" role="alert">
                Exceeds your <span translate="no">{vault.symbol0}</span> balance.
              </p>
            )}
          </div>

          {/* Token 1 Input */}
          <div className="input-well">
            <div className="input-well-header">
              <label htmlFor="vault-deposit-amount1" className="input-label">
                <span translate="no">{vault.symbol1}</span> Desired
              </label>
              <span className="balance-meta num" translate="no">
                Balance: {wallet.isConnected ? `${formatTokenAmount(user.bal1, 18, 4)} ${vault.symbol1}` : '—'}
              </span>
            </div>

            <div className="input-with-unit">
              <input
                id="vault-deposit-amount1"
                name="vaultDepositAmount1"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.0…"
                className="input"
                data-testid="vault-deposit-amount1"
                value={amount1Str}
                onChange={(e) => handleAmount1Change(e.target.value)}
                aria-invalid={Boolean(parsed1.error || insufficientBal1)}
              />
              <span className="token-badge" translate="no">
                {vault.symbol1}
              </span>
            </div>

            {isSepolia && (
              <div className="chip-row" role="group" aria-label={`Quick fill ${vault.symbol1}`}>
                {FILL_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    className="chip-btn"
                    data-testid={`vault-fill1-${chip.label.toLowerCase()}`}
                    disabled={user.bal1 <= 0n}
                    onClick={() => handleDepositChip(1, chip.pct)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            {parsed1.error && hasAmt1 && (
              <p className="field-error" role="alert">
                {parsed1.error}
              </p>
            )}
            {insufficientBal1 && (
              <p className="field-error" role="alert">
                Exceeds your <span translate="no">{vault.symbol1}</span> balance.
              </p>
            )}
          </div>

          {/* Zero-balance Faucet CTA */}
          {(zeroNeededBalance || insufficientBal0 || insufficientBal1) && onNavigateTab && (
            <div className="banner warning" data-testid="vault-zero-balance-banner">
              <div className="banner-copy">
                <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  Need testnet <span translate="no">{vault.symbol0}</span> or{' '}
                  <span translate="no">{vault.symbol1}</span>? Mint test tokens in the Faucet.
                </div>
              </div>
              <div className="banner-actions">
                <button
                  type="button"
                  className="btn sm"
                  data-testid="vault-goto-faucet-btn"
                  onClick={() => onNavigateTab('faucet')}
                >
                  Get Tokens in Faucet
                </button>
              </div>
            </div>
          )}

          {branch1Error && (
            <p className="field-error" role="alert" data-testid="vault-branch1-error">
              {branch1Error}
            </p>
          )}
          {zeroSharesError && (
            <p className="field-error" role="alert" data-testid="vault-zero-shares-error">
              {zeroSharesError}
            </p>
          )}
          {desiredCapError && (
            <p className="field-error" role="alert" data-testid="vault-desired-cap-error">
              {desiredCapError}
            </p>
          )}

          {/* Slippage & Receiver */}
          <div className="subcard">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <div className="form-label-row">
                <label htmlFor="vault-deposit-slippage-bps">
                  Slippage Tolerance (bps, default 50 bps = 0.50%)
                </label>
                <span className="num">
                  {depositSlippageError === undefined
                    ? `${(depositSlippageBps / 100).toFixed(2)}%`
                    : 'Invalid'}
                </span>
              </div>
              <div className="chip-row" style={{ marginBottom: '8px' }}>
                {SLIPPAGE_PRESETS_BPS.map((preset) => (
                  <button
                    key={preset.bps}
                    type="button"
                    className={`chip-btn num${depositSlippageBps === preset.bps ? ' active' : ''}`}
                    data-testid={`vault-deposit-slippage-preset-${preset.bps}`}
                    onClick={() => setDepositSlippageBpsStr(String(preset.bps))}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                id="vault-deposit-slippage-bps"
                name="vaultDepositSlippageBps"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="50…"
                className="input"
                data-testid="vault-deposit-slippage-input"
                value={depositSlippageBpsStr}
                onChange={(e) => setDepositSlippageBpsStr(e.target.value)}
                aria-invalid={Boolean(depositSlippageError)}
              />
              {depositSlippageError && (
                <p className="field-error" role="alert">
                  {depositSlippageError}
                </p>
              )}
            </div>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={useDepositReceiver}
                onChange={(e) => setUseDepositReceiver(e.target.checked)}
                data-testid="vault-deposit-receiver-toggle"
              />
              <span>Send minted cvLP shares to custom receiver</span>
            </label>

            {useDepositReceiver && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="vault-deposit-receiver-input" className="form-label-row">
                  Receiver Address
                </label>
                <input
                  id="vault-deposit-receiver-input"
                  name="vaultDepositReceiver"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x…"
                  className="input mono"
                  data-testid="vault-deposit-receiver-input"
                  value={depositReceiverStr}
                  onChange={(e) => setDepositReceiverStr(e.target.value)}
                  aria-invalid={Boolean(depositReceiverError)}
                />
                {depositReceiverError && (
                  <p className="field-error" role="alert" data-testid="vault-deposit-receiver-error">
                    {depositReceiverError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Deposit Preview Summary */}
          <div className="summary-box" data-testid="vault-deposit-summary">
            <div className="summary-row">
              <span className="summary-key">Estimated Shares Minted</span>
              <span className="summary-val num" translate="no" data-testid="vault-expected-shares">
                {depositPreview.expectedShares > 0n
                  ? `${formatTokenAmount(depositPreview.expectedShares, 18, 6)} cvLP`
                  : '0 cvLP'}
              </span>
            </div>
            <div className="summary-row">
              <span className="summary-key">
                Estimated <span translate="no">{vault.symbol0}</span> Used (Min)
              </span>
              <span className="summary-val num" translate="no">
                {formatTokenAmount(depositPreview.amount0Used, 18, 6)} {vault.symbol0} (min{' '}
                {formatTokenAmount(amount0Min, 18, 6)})
              </span>
            </div>
            <div className="summary-row">
              <span className="summary-key">
                Estimated <span translate="no">{vault.symbol1}</span> Used (Min)
              </span>
              <span className="summary-val num" translate="no">
                {formatTokenAmount(depositPreview.amount1Used, 18, 6)} {vault.symbol1} (min{' '}
                {formatTokenAmount(amount1Min, 18, 6)})
              </span>
            </div>
            <div className="summary-row">
              <span className="summary-key">Vault Allowances</span>
              <span className="summary-val num" translate="no">
                {wallet.isConnected
                  ? `${formatTokenAmount(user.allowanceVault0, 18, 2)} ${vault.symbol0} / ${formatTokenAmount(user.allowanceVault1, 18, 2)} ${vault.symbol1}`
                  : 'Connect wallet'}
              </span>
            </div>

            {(hasExcess0 || hasExcess1) && (
              <p className="field-hint" data-testid="vault-excess-disclosure">
                <strong>Excess stays in wallet:</strong>{' '}
                <span className="num" translate="no">
                  {hasExcess0
                    ? `${formatTokenAmount(amount0Bn - depositPreview.amount0Used, 18, 6)} ${vault.symbol0}`
                    : ''}
                  {hasExcess0 && hasExcess1 ? ' and ' : ''}
                  {hasExcess1
                    ? `${formatTokenAmount(amount1Bn - depositPreview.amount1Used, 18, 6)} ${vault.symbol1}`
                    : ''}
                </span>{' '}
                will not be pulled by <span translate="no">CuratorVault</span>.
              </p>
            )}

            {isBranch3 && (
              <p className="field-hint" data-testid="vault-crystallization-note">
                Onchain LP fees inside <span translate="no">PoolManager</span> are crystallized on
                execution, which may slightly adjust final token deltas and minted shares.
              </p>
            )}
          </div>

          {(needApprove0 || needApprove1) && (
            <ol className="step-list" aria-label="Deposit steps" data-testid="vault-deposit-steps">
              {needApprove0 && (
                <li className="step-item active">
                  <span className="step-badge num">1</span>
                  <span>
                    Approve <span translate="no">{vault.symbol0}</span> for{' '}
                    <span translate="no">CuratorVault</span>
                  </span>
                </li>
              )}
              {needApprove1 && (
                <li className={`step-item${!needApprove0 ? ' active' : ''}`}>
                  <span className="step-badge num">{needApprove0 ? 2 : 1}</span>
                  <span>
                    Approve <span translate="no">{vault.symbol1}</span> for{' '}
                    <span translate="no">CuratorVault</span>
                  </span>
                </li>
              )}
              <li className="step-item">
                <span className="step-badge num">
                  {(needApprove0 ? 1 : 0) + (needApprove1 ? 1 : 0) + 1}
                </span>
                <span>
                  Execute <span className="mono">deposit()</span>
                </span>
              </li>
            </ol>
          )}

          <button
            type="button"
            className="btn primary cta-full"
            data-testid="vault-deposit-submit-btn"
            disabled={
              wallet.isConnected && isSepolia ? !canDeposit || txFlow.isBusy : wallet.isSwitching
            }
            onClick={() => void handleDepositSubmit()}
          >
            {depositCtaLabel}
          </button>
        </div>
      ) : (
        /* Withdraw Mode */
        <div
          id="vault-tabpanel-withdraw"
          role="tabpanel"
          aria-labelledby="vault-tab-withdraw"
          className="feature-stack"
          data-testid="vault-withdraw-panel"
        >
          <div className="banner success" data-testid="vault-permissionless-assurance">
            <div className="banner-copy">
              <Lock size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <strong>Permissionless escape hatch:</strong> Share withdrawals are always enabled
                for every <span translate="no">cvLP</span> holder, even when the vault is{' '}
                <strong>Out of Range</strong> or the Curator is absent.
              </div>
            </div>
          </div>

          {isSepolia && user.shares === 0n && (
            <div className="banner" data-testid="vault-zero-shares-banner">
              <div className="banner-copy">
                <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  Your wallet holds <span className="num">0</span>{' '}
                  <span translate="no">cvLP</span> shares. Deposit tokens to mint vault shares.
                </div>
              </div>
              <div className="banner-actions">
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => setMode('deposit')}
                >
                  Switch to Deposit
                </button>
              </div>
            </div>
          )}

          <div className="input-well">
            <div className="input-well-header">
              <label htmlFor="vault-withdraw-shares" className="input-label">
                Shares to Burn (<span translate="no">cvLP</span>)
              </label>
              <span className="balance-meta num" translate="no">
                Balance: {wallet.isConnected ? `${formatTokenAmount(user.shares, 18, 4)} cvLP` : '—'}
              </span>
            </div>

            <div className="input-with-unit">
              <input
                id="vault-withdraw-shares"
                name="vaultWithdrawShares"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.0…"
                className="input"
                data-testid="vault-withdraw-shares"
                value={withdrawSharesStr}
                onChange={(e) => setWithdrawSharesStr(e.target.value)}
                aria-invalid={Boolean(withdrawAmountError)}
              />
              <span className="token-badge" translate="no">
                cvLP
              </span>
            </div>

            {isSepolia && (
              <div className="chip-row" role="group" aria-label="Quick fill cvLP share percentage">
                {FILL_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    className="chip-btn"
                    data-testid={`vault-withdraw-fill-${chip.label.toLowerCase()}`}
                    disabled={user.shares <= 0n}
                    onClick={() => handleWithdrawChip(chip.pct)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            {withdrawAmountError && (
              <p className="field-error" role="alert" data-testid="vault-withdraw-error">
                {withdrawAmountError}
              </p>
            )}
          </div>

          {(isTinyShareZeroOut || isTinyShareSkipPoke) && (
            <div role="alert" className="banner warning" data-testid="vault-dust-withdraw-warning">
              <div className="banner-copy">
                <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  {isTinyShareZeroOut ? (
                    <>
                      <strong>Tiny dust share warning:</strong> This share amount previews{' '}
                      <span className="num">0</span>{' '}
                      <span translate="no">
                        {vault.symbol0} / {vault.symbol1}
                      </span>{' '}
                      output (and <span className="mono">liquidityToRemove == 0</span> skips LP fee
                      crystallization). Increase shares before withdrawing.
                    </>
                  ) : (
                    <>
                      <strong>Tiny-share notice:</strong> Proportional liquidity to remove rounds
                      to <span className="num">0</span>, so this withdrawal skips{' '}
                      <span translate="no">PoolManager</span> LP fee crystallization and draws from
                      idle reserves only.
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="subcard">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <div className="form-label-row">
                <label htmlFor="vault-withdraw-slippage-bps">
                  Slippage Tolerance (bps, default 50 bps = 0.50%)
                </label>
                <span className="num">
                  {withdrawSlippageError === undefined
                    ? `${(withdrawSlippageBps / 100).toFixed(2)}%`
                    : 'Invalid'}
                </span>
              </div>
              <div className="chip-row" style={{ marginBottom: '8px' }}>
                {SLIPPAGE_PRESETS_BPS.map((preset) => (
                  <button
                    key={preset.bps}
                    type="button"
                    className={`chip-btn num${withdrawSlippageBps === preset.bps ? ' active' : ''}`}
                    data-testid={`vault-withdraw-slippage-preset-${preset.bps}`}
                    onClick={() => setWithdrawSlippageBpsStr(String(preset.bps))}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                id="vault-withdraw-slippage-bps"
                name="vaultWithdrawSlippageBps"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="50…"
                className="input"
                data-testid="vault-withdraw-slippage-input"
                value={withdrawSlippageBpsStr}
                onChange={(e) => setWithdrawSlippageBpsStr(e.target.value)}
                aria-invalid={Boolean(withdrawSlippageError)}
              />
              {withdrawSlippageError && (
                <p className="field-error" role="alert">
                  {withdrawSlippageError}
                </p>
              )}
            </div>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={useWithdrawReceiver}
                onChange={(e) => setUseWithdrawReceiver(e.target.checked)}
                data-testid="vault-withdraw-receiver-toggle"
              />
              <span>Send withdrawn reserves to custom receiver</span>
            </label>

            {useWithdrawReceiver && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="vault-withdraw-receiver-input" className="form-label-row">
                  Receiver Address
                </label>
                <input
                  id="vault-withdraw-receiver-input"
                  name="vaultWithdrawReceiver"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x…"
                  className="input mono"
                  data-testid="vault-withdraw-receiver-input"
                  value={withdrawReceiverStr}
                  onChange={(e) => setWithdrawReceiverStr(e.target.value)}
                  aria-invalid={Boolean(withdrawReceiverError)}
                />
                {withdrawReceiverError && (
                  <p className="field-error" role="alert" data-testid="vault-withdraw-receiver-error">
                    {withdrawReceiverError}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="summary-box" data-testid="vault-withdraw-summary">
            <div className="summary-row">
              <span className="summary-key">
                Estimated <span translate="no">{vault.symbol0}</span> Output (Min)
              </span>
              <span className="summary-val num" translate="no" data-testid="vault-withdraw-out0">
                {formatTokenAmount(withdrawPreview.expected0, 18, 6)} {vault.symbol0} (min{' '}
                {formatTokenAmount(withdrawMin0, 18, 6)})
              </span>
            </div>
            <div className="summary-row">
              <span className="summary-key">
                Estimated <span translate="no">{vault.symbol1}</span> Output (Min)
              </span>
              <span className="summary-val num" translate="no" data-testid="vault-withdraw-out1">
                {formatTokenAmount(withdrawPreview.expected1, 18, 6)} {vault.symbol1} (min{' '}
                {formatTokenAmount(withdrawMin1, 18, 6)})
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn primary cta-full"
            data-testid="vault-withdraw-submit-btn"
            disabled={
              wallet.isConnected && isSepolia ? !canWithdraw || txFlow.isBusy : wallet.isSwitching
            }
            onClick={() => void handleWithdrawSubmit()}
          >
            {withdrawCtaLabel}
          </button>
        </div>
      )}

      {/* Share Transfer & Allowance Progressive Disclosure */}
      <details className="disclosure-details" data-testid="cvlp-erc20-panel">
        <summary className="disclosure-summary">
          <span>
            <span translate="no">cvLP</span> Share Transfer &amp; Allowance (ERC-20)
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>

        <div className="disclosure-body">
          <p className="field-hint num">
            Your <span translate="no">cvLP</span> share balance:{' '}
            <strong translate="no">
              {wallet.isConnected ? `${formatTokenAmount(user.shares, 18, 4)} cvLP` : '—'}
            </strong>
          </p>

          <div className="row-2">
            {/* Transfer cvLP */}
            <div className="subcard">
              <strong style={{ fontSize: '0.92rem' }}>
                Transfer <span translate="no">cvLP</span>
              </strong>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="cvlp-transfer-to" className="form-label-row">
                  Recipient Address
                </label>
                <input
                  id="cvlp-transfer-to"
                  name="cvlpTransferTo"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x…"
                  className="input mono"
                  data-testid="cvlp-transfer-to"
                  value={transferToStr}
                  onChange={(e) => setTransferToStr(e.target.value)}
                  aria-invalid={Boolean(transferToError)}
                />
                {transferToError && (
                  <p className="field-error" role="alert">
                    {transferToError}
                  </p>
                )}
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <div className="form-label-row">
                  <label htmlFor="cvlp-transfer-amount">
                    Amount (<span translate="no">cvLP</span>)
                  </label>
                  {isSepolia && user.shares > 0n && (
                    <button
                      type="button"
                      className="chip-btn"
                      onClick={() => setTransferAmountStr(formatUnits(user.shares, 18))}
                    >
                      Max
                    </button>
                  )}
                </div>
                <input
                  id="cvlp-transfer-amount"
                  name="cvlpTransferAmount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.0…"
                  className="input"
                  data-testid="cvlp-transfer-amount"
                  value={transferAmountStr}
                  onChange={(e) => setTransferAmountStr(e.target.value)}
                  aria-invalid={Boolean(transferAmountError)}
                />
                {transferAmountError && (
                  <p className="field-error" role="alert">
                    {transferAmountError}
                  </p>
                )}
              </div>

              <button
                type="button"
                className="btn sm"
                data-testid="cvlp-transfer-btn"
                disabled={!canTransferShares || txFlow.isBusy}
                onClick={() => void handleTransferShares()}
              >
                Transfer cvLP
              </button>
            </div>

            {/* Approve cvLP Spender */}
            <div className="subcard">
              <strong style={{ fontSize: '0.92rem' }}>
                Approve <span translate="no">cvLP</span> Spender
              </strong>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="cvlp-approve-spender" className="form-label-row">
                  Spender Address
                </label>
                <input
                  id="cvlp-approve-spender"
                  name="cvlpApproveSpender"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0x…"
                  className="input mono"
                  data-testid="cvlp-approve-spender"
                  value={approveSpenderStr}
                  onChange={(e) => setApproveSpenderStr(e.target.value)}
                  aria-invalid={Boolean(approveSpenderError)}
                />
                {approveSpenderError && (
                  <p className="field-error" role="alert">
                    {approveSpenderError}
                  </p>
                )}
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="cvlp-approve-amount" className="form-label-row">
                  Allowance Amount (<span translate="no">cvLP</span>, 0 to revoke)
                </label>
                <input
                  id="cvlp-approve-amount"
                  name="cvlpApproveAmount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.0…"
                  className="input"
                  data-testid="cvlp-approve-amount"
                  value={approveAmountStr}
                  onChange={(e) => setApproveAmountStr(e.target.value)}
                  aria-invalid={Boolean(approveAmountError)}
                />
                {approveAmountError && (
                  <p className="field-error" role="alert">
                    {approveAmountError}
                  </p>
                )}
              </div>

              <button
                type="button"
                className="btn sm"
                data-testid="cvlp-approve-btn"
                disabled={!canApproveShares || txFlow.isBusy}
                onClick={() => void handleApproveShares()}
              >
                Approve cvLP
              </button>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
