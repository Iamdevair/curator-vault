import { decodeErrorResult, formatEther, type Abi } from 'viem';
import {
  CURATOR_HOOK_ABI,
  CURATOR_VAULT_ABI,
  PERMIT2_ABI,
  POOL_MANAGER_ABI,
  POSITION_MANAGER_ABI,
  V4_SWAP_ROUTER_ABI,
  SEPOLIA_ETH_FAUCET_URL,
} from '../contracts';
import type { DecodedError } from '../types';

type AbiErrorItem = Extract<Abi[number], { type: 'error' }>;

function buildMergedErrorAbi(): Abi {
  const sources: readonly Abi[] = [
    CURATOR_VAULT_ABI,
    CURATOR_HOOK_ABI,
    POSITION_MANAGER_ABI,
    PERMIT2_ABI,
    V4_SWAP_ROUTER_ABI,
    POOL_MANAGER_ABI,
  ];
  const seen = new Set<string>();
  const items: AbiErrorItem[] = [];

  for (const abi of sources) {
    for (const entry of abi) {
      if (entry.type !== 'error') continue;
      const sig = `${entry.name}(${entry.inputs.map((i) => i.type).join(',')})`;
      if (!seen.has(sig)) {
        seen.add(sig);
        items.push(entry);
      }
    }
  }
  return items;
}

const ALL_ERROR_ABI = buildMergedErrorAbi();

function formatArgAddress(arg: unknown): string {
  if (typeof arg === 'string' && arg.startsWith('0x') && arg.length >= 10) {
    return `${arg.slice(0, 6)}…${arg.slice(-4)}`;
  }
  return String(arg ?? '');
}

function formatArgAmount(arg: unknown): string {
  if (typeof arg === 'bigint') {
    return formatEther(arg);
  }
  return String(arg ?? '0');
}

function mapKnownCustomError(
  name: string,
  args: readonly unknown[] = [],
  depth = 0,
): DecodedError {
  switch (name) {
    // CuratorVault errors
    case 'ZeroAddress':
      return {
        title: 'Invalid Zero Address',
        message: 'A required address parameter cannot be the zero address (0x0000…0000).',
        recovery: 'Provide a valid non-zero Ethereum address and retry.',
        code: name,
      };
    case 'NativeCurrencyNotSupported':
      return {
        title: 'Native ETH Not Supported',
        message: 'This vault only accepts ERC-20 tokens (cUSD and cETH), not native ETH.',
        recovery: 'Use the ERC-20 pool tokens instead of native ETH.',
        code: name,
      };
    case 'InvalidPoolKey':
      return {
        title: 'Invalid Pool Configuration',
        message: 'The pool key does not match the expected hook or token ordering.',
        recovery: 'Verify pool parameters match the deployed CuratorHook pool.',
        code: name,
      };
    case 'NotPoolManager':
      return {
        title: 'Unauthorized PoolManager Callback',
        message: 'This internal callback can only be invoked by Uniswap v4 PoolManager.',
        recovery: 'Call the public vault or hook entry point instead.',
        code: name,
      };
    case 'NotCurator':
      return {
        title: 'Curator Role Required',
        message: 'Only the active vault curator address can perform this operation.',
        recovery: 'Connect with the active curator wallet or ask the curator to execute it.',
        code: name,
      };
    case 'NotPendingCurator':
      return {
        title: 'Pending Curator Required',
        message: 'Only the nominated pending curator can accept the curator transfer.',
        recovery: 'Connect with the pending curator address shown in Curator Console.',
        code: name,
      };
    case 'InvalidTickRange':
      return {
        title: 'Invalid Tick Range',
        message: 'Tick bounds must satisfy tickLower < tickUpper, stay within usable bounds, and align to tickSpacing (60).',
        recovery: 'Snap both ticks to multiples of 60 and ensure Lower Tick < Upper Tick.',
        code: name,
      };
    case 'PositionAlreadyInitialized':
      return {
        title: 'Position Already Initialized',
        message: 'The vault already has an active concentrated liquidity position.',
        recovery: 'Use Rebalance to move the existing position to a new tick range.',
        code: name,
      };
    case 'ZeroAmount':
      return {
        title: 'Zero Amount Submitted',
        message: 'Token input amounts cannot both be zero (or resulted in zero deployable liquidity).',
        recovery: 'Enter positive token amounts before submitting.',
        code: name,
      };
    case 'ZeroShares':
      return {
        title: 'Zero Vault Shares',
        message: 'The deposit or withdrawal amount is too small and rounds to 0 cvLP shares.',
        recovery: 'Increase your deposit amounts or withdrawal share count.',
        code: name,
      };
    case 'InsufficientShares':
      return {
        title: 'Insufficient Vault Shares',
        message: 'Your wallet does not hold enough cvLP shares for this withdrawal.',
        recovery: 'Reduce withdrawal shares to at most your cvLP balance.',
        code: name,
      };
    case 'InsufficientInitialLiquidity':
      return {
        title: 'Initial Deposit Too Small',
        message: 'The first vault deposit must mint more than 1,000 wei of shares (MINIMUM_LIQUIDITY).',
        recovery: 'Increase both token0 and token1 amounts for the initial vault deposit.',
        code: name,
      };
    case 'SlippageExceeded':
      return {
        title: 'Slippage Tolerance Exceeded',
        message: 'The pool ratio or output moved beyond your configured minimum/maximum bounds.',
        recovery: 'Refresh protocol state and either widen slippage tolerance or adjust token amounts.',
        code: name,
      };
    case 'FeeOnTransferNotSupported':
      return {
        title: 'Fee-on-Transfer Token Not Supported',
        message: 'Transferred token balance differed from expected amount.',
        recovery: 'Use standard ERC-20 tokens without transfer taxes.',
        code: name,
      };

    // CuratorHook & BaseHook errors
    case 'InvalidPoolHook':
      return {
        title: 'Invalid Pool Hook Address',
        message: 'The PoolKey hooks address does not match this CuratorHook contract.',
        recovery: 'Use the deployed CuratorHook address in the PoolKey.',
        code: name,
      };
    case 'VaultAlreadyRegistered':
      return {
        title: 'Vault Already Registered',
        message: 'A CuratorVault is already immutably registered for this PoolId.',
        recovery: 'Vault registration is one-time per pool; use governance actions instead.',
        code: name,
      };
    case 'VaultNotRegistered':
      return {
        title: 'Vault Not Registered',
        message: 'No CuratorVault is registered for this PoolId on CuratorHook.',
        recovery: 'Register the vault as the hook owner before configuring fees or curator.',
        code: name,
      };
    case 'FeeTooHigh':
      return {
        title: 'Hook Fee Exceeds Maximum',
        message: 'Hook fee cannot exceed 100 bps (1.00%).',
        recovery: 'Enter a hook fee between 0 and 100 bps.',
        code: name,
      };
    case 'InvalidShareBps':
      return {
        title: 'Curator Share Exceeds 100%',
        message: 'Curator share cannot exceed 10,000 bps (100%).',
        recovery: 'Enter a curator share between 0 and 10,000 bps.',
        code: name,
      };
    case 'Unauthorized':
      return {
        title: 'Unauthorized Caller',
        message: 'Your connected wallet does not have permission for this hook or position action.',
        recovery: 'Switch to the authorized curator, owner, or position NFT owner wallet.',
        code: name,
      };
    case 'MultipleVaultPositionsNotSupported':
      return {
        title: 'Multiple Vault Positions Not Supported',
        message: 'CuratorVault can only hold one active tick range at a time.',
        recovery: 'Use Rebalance instead of opening a second range.',
        code: name,
      };
    case 'FeeAmountOverflow':
      return {
        title: 'Hook Fee Overflow',
        message: 'Calculated swap fee exceeds int128 delta limits.',
        recovery: 'Swap a smaller amount.',
        code: name,
      };
    case 'NotSelf':
      return {
        title: 'Internal Hook Call Only',
        message: 'This hook method may only be called internally by the hook itself.',
        recovery: 'Use the external CuratorHook entry points.',
        code: name,
      };
    case 'InvalidPool':
      return {
        title: 'Invalid Pool Reference',
        message: 'The referenced pool is invalid or uninitialized.',
        recovery: 'Verify the Sepolia pool key and deployment addresses.',
        code: name,
      };
    case 'HookNotImplemented':
      return {
        title: 'Hook Callback Not Implemented',
        message: 'PoolManager invoked a hook callback flag that is disabled on CuratorHook.',
        recovery: 'Verify hook permissions match the deployed hook address.',
        code: name,
      };

    // OpenZeppelin Ownable / ERC20 / ReentrancyGuard
    case 'OwnableUnauthorizedAccount':
      return {
        title: 'Owner Permission Required',
        message: `Connected wallet (${formatArgAddress(args[0])}) is not the contract owner.`,
        recovery: 'Switch to the contract owner wallet shown in Admin Governance.',
        code: name,
      };
    case 'OwnableInvalidOwner':
      return {
        title: 'Invalid New Owner',
        message: `Address ${formatArgAddress(args[0])} cannot be assigned as contract owner.`,
        recovery: 'Provide a valid non-zero owner address.',
        code: name,
      };
    case 'ERC20InsufficientBalance':
      return {
        title: 'Insufficient Token Balance',
        message: `Wallet holds ${formatArgAmount(args[1])} tokens but needs ${formatArgAmount(args[2])}.`,
        recovery: 'Mint test tokens from the Faucet tab or lower the input amount.',
        code: name,
      };
    case 'ERC20InsufficientAllowance':
      return {
        title: 'Insufficient Token Allowance',
        message: `Spender ${formatArgAddress(args[0])} allowance is ${formatArgAmount(args[1])}, needs ${formatArgAmount(args[2])}.`,
        recovery: 'Approve the target contract before submitting the transaction.',
        code: name,
      };
    case 'ERC20InvalidSender':
    case 'ERC20InvalidReceiver':
    case 'ERC20InvalidApprover':
    case 'ERC20InvalidSpender':
      return {
        title: 'Invalid ERC-20 Address Parameter',
        message: `Invalid ERC-20 address (${formatArgAddress(args[0])}) passed to token operation.`,
        recovery: 'Check the sender, receiver, or spender address and retry.',
        code: name,
      };
    case 'ReentrancyGuardReentrantCall':
      return {
        title: 'Reentrant Call Blocked',
        message: 'A reentrant contract call was detected and rejected.',
        recovery: 'Retry the transaction normally.',
        code: name,
      };

    // PositionManager errors
    case 'NotApproved':
      return {
        title: 'NFT Position Not Approved',
        message: `Caller ${formatArgAddress(args[0])} is neither the owner nor approved for this LP NFT.`,
        recovery: 'Connect the NFT owner wallet or approve the operator.',
        code: name,
      };
    case 'DeadlinePassed':
      return {
        title: 'Transaction Deadline Expired',
        message: 'The transaction deadline timestamp passed before execution.',
        recovery: 'Resubmit the transaction with a fresh deadline.',
        code: name,
      };
    case 'MaximumAmountExceeded':
      return {
        title: 'Slippage Cap Exceeded',
        message: `Liquidity operation required ${formatArgAmount(args[1])} tokens, above your max limit ${formatArgAmount(args[0])}.`,
        recovery: 'Refresh pool state or increase your slippage tolerance.',
        code: name,
      };
    case 'MinimumAmountInsufficient':
      return {
        title: 'Received Below Minimum',
        message: `Operation returned ${formatArgAmount(args[1])} tokens, below your min limit ${formatArgAmount(args[0])}.`,
        recovery: 'Refresh pool state or increase your slippage tolerance.',
        code: name,
      };
    case 'DeltaNotPositive':
    case 'DeltaNotNegative':
      return {
        title: 'Unbalanced Settlement Delta',
        message: 'PoolManager currency delta direction did not match the settle/take action.',
        recovery: 'Refresh pool state and rebuild the PositionManager action payload.',
        code: name,
      };
    case 'InsufficientBalance':
      return {
        title: 'Insufficient Balance for Settlement',
        message: 'Contract or wallet lacked sufficient balance to settle the Uniswap v4 delta.',
        recovery: 'Ensure your wallet has enough tokens and Permit2/ERC-20 approvals.',
        code: name,
      };
    case 'InvalidTokenId':
      return {
        title: 'Invalid LP Position Token ID',
        message: `Position NFT #${String(args[0] ?? '')} does not exist or has been burned.`,
        recovery: 'Check the tokenId or mint a new LP position.',
        code: name,
      };
    case 'PoolManagerMustBeLocked':
    case 'ContractLocked':
    case 'InputLengthMismatch':
    case 'UnsupportedAction':
    case 'SliceOutOfBounds':
    case 'SignatureDeadlineExpired':
    case 'NoSelfPermit':
    case 'NonceAlreadyUsed':
    case 'NotSubscribed':
    case 'NoCodeSubscriber':
    case 'GasLimitTooLow':
    case 'AlreadySubscribed':
      return {
        title: `PositionManager Error (${name})`,
        message: `PositionManager rejected the action with ${name}.`,
        recovery: 'Verify your inputs, approvals, and deadline, then retry.',
        code: name,
      };
    case 'SubscriptionReverted':
    case 'ModifyLiquidityNotificationReverted':
    case 'BurnNotificationReverted': {
      const innerHex = typeof args[1] === 'string' && args[1].startsWith('0x') ? (args[1] as `0x${string}`) : null;
      if (innerHex && innerHex.length > 2 && depth < 4) {
        const inner = decodeRevertHex(innerHex, depth + 1);
        if (inner) {
          return {
            title: `${name}: ${inner.title}`,
            message: inner.message,
            recovery: inner.recovery,
            code: inner.code ?? name,
          };
        }
      }
      return {
        title: 'Position Subscriber Callback Reverted',
        message: `Subscriber ${formatArgAddress(args[0])} reverted during notification.`,
        recovery: 'Unsubscribe the faulty subscriber or retry.',
        code: name,
      };
    }

    // Permit2 errors
    case 'AllowanceExpired':
      return {
        title: 'Permit2 Allowance Expired',
        message: 'Your Permit2 spending authorization for PositionManager has expired.',
        recovery: 'Re-approve PositionManager on Permit2 in the Public LP approval step.',
        code: name,
      };
    case 'InsufficientAllowance':
      return {
        title: 'Insufficient Permit2 Allowance',
        message: `Permit2 allowance is below the required amount (${formatArgAmount(args[0])}).`,
        recovery: 'Complete both ERC-20 approve to Permit2 and Permit2 approve to PositionManager.',
        code: name,
      };
    case 'InvalidAmount':
      return {
        title: 'Permit2 Amount Overflow',
        message: 'Approval amount exceeds uint160 maximum supported by Permit2.',
        recovery: 'Use a smaller approval amount (<= 2^160 - 1).',
        code: name,
      };
    case 'SignatureExpired':
    case 'InvalidNonce':
    case 'InvalidSignatureLength':
    case 'InvalidSignature':
    case 'InvalidSigner':
    case 'InvalidContractSignature':
    case 'ExcessiveInvalidation':
    case 'LengthMismatch':
    case 'UnsafeCast':
      return {
        title: `Permit2 Error (${name})`,
        message: `Permit2 rejected the permit or allowance call (${name}).`,
        recovery: 'Re-approve Permit2 allowance directly onchain and retry.',
        code: name,
      };

    // V4SwapRouter errors
    case 'V4TooLittleReceived':
      return {
        title: 'Swap Output Below Minimum',
        message: `Swap would receive ${formatArgAmount(args[1])}, which is below your minimum ${formatArgAmount(args[0])}.`,
        recovery: 'Increase slippage tolerance or reduce the swap size.',
        code: name,
      };
    case 'V4TooMuchRequested':
      return {
        title: 'Swap Input Exceeds Maximum',
        message: `Exact-out swap requires ${formatArgAmount(args[1])} input, above your max ${formatArgAmount(args[0])}.`,
        recovery: 'Increase slippage tolerance or reduce the desired output amount.',
        code: name,
      };

    // PoolManager errors
    case 'WrappedError': {
      const innerHex = typeof args[2] === 'string' && args[2].startsWith('0x') ? (args[2] as `0x${string}`) : null;
      if (innerHex && innerHex.length > 2 && depth < 4) {
        const inner = decodeRevertHex(innerHex, depth + 1);
        if (inner) {
          return {
            title: `Hook Reverted: ${inner.title}`,
            message: inner.message,
            recovery: inner.recovery,
            code: inner.code ?? name,
          };
        }
      }
      return {
        title: 'Wrapped Hook/Target Error',
        message: `Target ${formatArgAddress(args[0])} reverted inside PoolManager unlock.`,
        recovery: 'Check hook/vault constraints (tick alignment, permissions, balances) and retry.',
        code: name,
      };
    }
    case 'PoolNotInitialized':
      return {
        title: 'Pool Not Initialized',
        message: 'The Uniswap v4 pool has not been initialized yet.',
        recovery: 'Initialize the pool on PoolManager before adding liquidity or swapping.',
        code: name,
      };
    case 'TicksMisordered':
    case 'TickLowerOutOfBounds':
    case 'TickUpperOutOfBounds':
    case 'TickMisaligned':
    case 'InvalidTick':
      return {
        title: 'Invalid Pool Tick Parameter',
        message: 'Tick bounds are out of range, misordered, or not aligned to tick spacing 60.',
        recovery: 'Ensure tickLower < tickUpper and both are multiples of 60.',
        code: name,
      };
    case 'NotEnoughLiquidity':
    case 'SwapAmountCannotBeZero':
    case 'PriceLimitAlreadyExceeded':
    case 'PriceLimitOutOfBounds':
    case 'InvalidPriceOrLiquidity':
    case 'InvalidPrice':
    case 'PriceOverflow':
      return {
        title: `Pool Liquidity / Price Error (${name})`,
        message: `Uniswap v4 PoolManager rejected the swap or liquidity change (${name}).`,
        recovery: 'Check available pool liquidity and price bounds, or use a smaller trade size.',
        code: name,
      };
    case 'CurrencyNotSettled':
    case 'AlreadyUnlocked':
    case 'ManagerLocked':
    case 'TickSpacingTooLarge':
    case 'TickSpacingTooSmall':
    case 'CurrenciesOutOfOrderOrEqual':
    case 'UnauthorizedDynamicLPFeeUpdate':
    case 'NonzeroNativeValue':
    case 'MustClearExactPositiveDelta':
    case 'DelegateCallNotAllowed':
    case 'TickLiquidityOverflow':
    case 'PoolAlreadyInitialized':
    case 'NoLiquidityToReceiveFees':
    case 'InvalidFeeForExactOut':
    case 'HookAddressNotValid':
    case 'InvalidHookResponse':
    case 'HookCallFailed':
    case 'HookDeltaExceedsSwapAmount':
    case 'InvalidSqrtPrice':
    case 'LPFeeTooLarge':
    case 'SafeCastOverflow':
    case 'CannotUpdateEmptyPosition':
    case 'NativeTransferFailed':
    case 'ERC20TransferFailed':
      return {
        title: `PoolManager Error (${name})`,
        message: `Uniswap v4 PoolManager reverted with ${name}.`,
        recovery: 'Verify pool state, balances, and parameters, then retry.',
        code: name,
      };

    default:
      return {
        title: `Contract Reverted (${name})`,
        message: `The contract reverted with custom error ${name}.`,
        recovery: 'Inspect your input parameters, allowances, and wallet role, then retry.',
        code: name,
      };
  }
}

function mapPanicCode(panicCode: bigint): DecodedError {
  if (panicCode === 0x11n) {
    return {
      title: 'Insufficient Balance or Allowance (Arithmetic Underflow)',
      message:
        'A token transfer or burn underflowed (Panic 0x11) — typically caused by spending more tokens than your balance or allowance.',
      recovery: 'Check your token balance, mint test tokens in Faucet if needed, and approve the spender.',
      code: 'Panic(0x11)',
    };
  }
  if (panicCode === 0x12n) {
    return {
      title: 'Division by Zero',
      message: 'An onchain calculation attempted to divide by zero (Panic 0x12).',
      recovery: 'Verify pool liquidity and input amounts are non-zero.',
      code: 'Panic(0x12)',
    };
  }
  return {
    title: `EVM Panic (0x${panicCode.toString(16)})`,
    message: `Smart contract execution halted with EVM panic code 0x${panicCode.toString(16)}.`,
    recovery: 'Verify input bounds and contract state before retrying.',
    code: `Panic(0x${panicCode.toString(16)})`,
  };
}

function mapStringRevert(reason: string): DecodedError {
  const clean = reason.trim();
  const upper = clean.toUpperCase();
  if (upper === 'NOT_MINTED') {
    return {
      title: 'Position NFT Does Not Exist',
      message: 'The queried or target PositionManager NFT token ID has not been minted or was burned.',
      recovery: 'Enter an active UNI-V4-POSM token ID or mint a new position.',
      code: 'NOT_MINTED',
    };
  }
  if (upper === 'NOT_AUTHORIZED') {
    return {
      title: 'Not Authorized for Position NFT',
      message: 'Your wallet is not the owner or approved operator of this LP NFT.',
      recovery: 'Connect the position owner wallet.',
      code: 'NOT_AUTHORIZED',
    };
  }
  if (upper === 'PERMIT_DEADLINE_EXPIRED') {
    return {
      title: 'Permit Signature Expired',
      message: 'The EIP-2612 permit deadline has passed.',
      recovery: 'Sign a fresh permit or approve directly onchain.',
      code: 'PERMIT_DEADLINE_EXPIRED',
    };
  }
  if (upper === 'INVALID_SIGNER') {
    return {
      title: 'Invalid Permit Signer',
      message: 'The recovered signer did not match the token owner.',
      recovery: 'Re-sign with the active wallet or approve directly onchain.',
      code: 'INVALID_SIGNER',
    };
  }
  if (
    upper === 'ZERO_ADDRESS' ||
    upper === 'WRONG_FROM' ||
    upper === 'INVALID_RECIPIENT' ||
    upper === 'UNSAFE_RECIPIENT' ||
    upper === 'ALREADY_MINTED'
  ) {
    return {
      title: `ERC-721 Revert (${upper})`,
      message: `PositionManager ERC-721 operation reverted with "${clean}".`,
      recovery: 'Check the recipient address and token ID ownership.',
      code: upper,
    };
  }
  return {
    title: 'Transaction Reverted',
    message: clean || 'Execution reverted onchain.',
    recovery: 'Verify inputs, approvals, and Sepolia state before retrying.',
  };
}

export function decodeRevertHex(data: `0x${string}`, depth = 0): DecodedError | null {
  if (!data || data === '0x' || data.length < 10) return null;
  try {
    const decoded = decodeErrorResult({
      abi: ALL_ERROR_ABI,
      data,
    });
    if (decoded.errorName === 'Error') {
      const msg = typeof decoded.args?.[0] === 'string' ? decoded.args[0] : '';
      return mapStringRevert(msg);
    }
    if (decoded.errorName === 'Panic') {
      const code = typeof decoded.args?.[0] === 'bigint' ? decoded.args[0] : 0n;
      return mapPanicCode(code);
    }
    return mapKnownCustomError(decoded.errorName, decoded.args ?? [], depth);
  } catch {
    return null;
  }
}

interface ErrorLike {
  name?: string;
  code?: number | string;
  message?: string;
  shortMessage?: string;
  details?: string;
  data?: unknown;
  cause?: unknown;
  walk?: (fn?: (e: unknown) => boolean) => unknown;
}

function collectErrorChain(err: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  const seen = new Set<unknown>();
  let curr: unknown = err;
  while (curr && typeof curr === 'object' && !seen.has(curr) && chain.length < 12) {
    seen.add(curr);
    const obj = curr as ErrorLike;
    chain.push(obj);
    curr = obj.cause;
  }
  return chain;
}

function extractHexData(val: unknown): `0x${string}` | null {
  if (typeof val === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(val)) {
    return val as `0x${string}`;
  }
  if (val && typeof val === 'object') {
    const record = val as { raw?: unknown; data?: unknown };
    if (typeof record.raw === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(record.raw)) {
      return record.raw as `0x${string}`;
    }
    if (typeof record.data === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(record.data)) {
      return record.data as `0x${string}`;
    }
  }
  return null;
}

export function decodeContractError(err: unknown): DecodedError {
  if (!err) {
    return {
      title: 'Unknown Error',
      message: 'An unexpected error occurred.',
      recovery: 'Retry the operation or refresh Sepolia state.',
    };
  }

  if (typeof err === 'string') {
    return mapStringRevert(err);
  }

  const chain = collectErrorChain(err);

  // 1. Check EIP-1193 wallet codes and viem user rejection / insufficient funds
  for (const node of chain) {
    if (node.code === 4001 || node.name === 'UserRejectedRequestError') {
      return {
        title: 'Transaction Cancelled in Wallet',
        message: 'You rejected the signature or transaction request in your wallet.',
        recovery: 'Click the action button again and confirm in your wallet when ready.',
        code: '4001',
      };
    }
    if (node.code === -32002) {
      return {
        title: 'Wallet Request Already Pending',
        message: 'Your wallet already has an open approval or connection prompt.',
        recovery: 'Open your wallet extension, complete or dismiss the pending prompt, then retry.',
        code: '-32002',
      };
    }
    if (node.code === 4902) {
      return {
        title: 'Sepolia Network Missing in Wallet',
        message: 'Ethereum Sepolia (chain ID 11155111) is not configured in your wallet.',
        recovery: 'Approve the network addition prompt or add Sepolia manually in your wallet.',
        code: '4902',
      };
    }
    if (node.name === 'InsufficientFundsError') {
      return {
        title: 'Insufficient Sepolia ETH for Gas',
        message: 'Your connected wallet does not have enough Sepolia ETH to cover gas fees.',
        recovery: 'Fund your wallet with Sepolia ETH from a testnet faucet and retry.',
        code: 'INSUFFICIENT_FUNDS',
        actionUrl: SEPOLIA_ETH_FAUCET_URL,
        actionLabel: 'Claim Sepolia ETH (Google Cloud Faucet)',
      };
    }
  }

  // 2. Check viem ContractFunctionRevertedError structured data (errorName + args)
  for (const node of chain) {
    const dataObj = node.data as
      | { errorName?: string; args?: readonly unknown[] }
      | `0x${string}`
      | undefined;
    if (dataObj && typeof dataObj === 'object' && typeof dataObj.errorName === 'string') {
      if (dataObj.errorName === 'Error') {
        const msg = typeof dataObj.args?.[0] === 'string' ? dataObj.args[0] : '';
        return mapStringRevert(msg);
      }
      if (dataObj.errorName === 'Panic') {
        const code = typeof dataObj.args?.[0] === 'bigint' ? dataObj.args[0] : 0n;
        return mapPanicCode(code);
      }
      return mapKnownCustomError(dataObj.errorName, dataObj.args ?? [], 0);
    }

    const hex = extractHexData(node.data);
    if (hex) {
      const decoded = decodeRevertHex(hex, 0);
      if (decoded) return decoded;
    }
  }

  // 3. Fallback text matching across shortMessage / details / message
  const combinedText = chain
    .map((n) => [n.shortMessage, n.details, n.message].filter(Boolean).join(' '))
    .join(' ');

  if (/user rejected|user denied|rejected the request/i.test(combinedText)) {
    return {
      title: 'Transaction Cancelled in Wallet',
      message: 'The wallet request was rejected before broadcast.',
      recovery: 'Retry and approve the request in your wallet.',
      code: '4001',
    };
  }

  if (/insufficient funds for gas|insufficient funds for intrinsic/i.test(combinedText)) {
    return {
      title: 'Insufficient Sepolia ETH for Gas',
      message: 'Your wallet lacks enough Sepolia ETH to pay transaction gas.',
      recovery: 'Obtain Sepolia ETH from a testnet faucet and retry.',
      code: 'INSUFFICIENT_FUNDS',
      actionUrl: SEPOLIA_ETH_FAUCET_URL,
      actionLabel: 'Claim Sepolia ETH (Google Cloud Faucet)',
    };
  }

  const customErrorNameMatch = combinedText.match(/custom error ['"]([A-Za-z0-9_]+)\(/);
  if (customErrorNameMatch && customErrorNameMatch[1]) {
    return mapKnownCustomError(customErrorNameMatch[1], [], 0);
  }

  const reasonMatch = combinedText.match(/reverted with (?:the following )?reason(?:\s+string)?:\s*['"]?([^'"\n]+)['"]?/i);
  if (reasonMatch && reasonMatch[1]) {
    return mapStringRevert(reasonMatch[1]);
  }

  const hexInMsgMatch = combinedText.match(/\b(0x[0-9a-fA-F]{8,})\b/);
  if (hexInMsgMatch && hexInMsgMatch[1]) {
    const decoded = decodeRevertHex(hexInMsgMatch[1] as `0x${string}`, 0);
    if (decoded) return decoded;
  }

  if (/timeout|failed to fetch|network error|http request failed|429|rate limit/i.test(combinedText)) {
    return {
      title: 'Sepolia RPC Network Error',
      message: 'The Sepolia RPC endpoint timed out or returned a network error.',
      recovery: 'Wait a moment and retry, or refresh protocol state.',
      code: 'RPC_ERROR',
    };
  }

  const firstShort = chain.find((n) => n.shortMessage)?.shortMessage;
  const firstMsg = chain.find((n) => n.message)?.message;
  const summary = (firstShort || firstMsg || 'Transaction execution failed.').split('\n')[0];

  return {
    title: 'Transaction Failed',
    message: summary,
    recovery: 'Verify wallet network (Sepolia 11155111), balances, and allowances, then retry.',
  };
}
