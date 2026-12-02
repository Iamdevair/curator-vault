import { encodePacked, keccak256, pad, parseAbi, toHex } from 'viem';

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_RPC_URL: string =
  import.meta.env.VITE_SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
export const SEPOLIA_ETH_FAUCET_URL =
  'https://cloud.google.com/application/web3/faucet/ethereum/sepolia';
export const EXPLORER_BASE_URL = 'https://sepolia.etherscan.io';

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
export const DEAD_ADDRESS = '0x000000000000000000000000000000000000dEaD' as const;

export const CONTRACTS = {
  poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543',
  swapRouter: '0xf13D190e9117920c703d79B5F33732e10049b115',
  positionManager: '0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4',
  permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  curatorHook: '0x38ef41c8D29E5ac7CE82BFe0FD68f8d624c88544',
  curatorVault: '0x260489AfE003051b366a4AE2783b216E341165A3',
  token0: '0x26597cA8C3EdDD47E9c2CbCf5044458D6308ec85',
  token1: '0x2808bf5C7402764DAf0D432386A4167aBdA08b15',
  poolId: '0x52b3fb067d7b813905d00c930028c25754663d59ed6ec743664f482294bbdc28',
} as const;

export const POOL_ID = CONTRACTS.poolId;

export const POOL_KEY = {
  currency0: CONTRACTS.token0,
  currency1: CONTRACTS.token1,
  fee: 3000,
  tickSpacing: 60,
  hooks: CONTRACTS.curatorHook,
} as const;

export const TICK_SPACING = 60;
export const MIN_TICK = -887220;
export const MAX_TICK = 887220;
export const FEE_BPS_MAX = 100;
export const SHARE_BPS_MAX = 10000;
export const MINIMUM_LIQUIDITY = 1000n;

export const ACTIONS = {
  INCREASE_LIQUIDITY: 0x00,
  DECREASE_LIQUIDITY: 0x01,
  MINT_POSITION: 0x02,
  BURN_POSITION: 0x03,
  INCREASE_LIQUIDITY_FROM_DELTAS: 0x04,
  MINT_POSITION_FROM_DELTAS: 0x05,
  SETTLE: 0x0b,
  SETTLE_ALL: 0x0c,
  SETTLE_PAIR: 0x0d,
  TAKE: 0x0e,
  TAKE_ALL: 0x0f,
  TAKE_PORTION: 0x10,
  TAKE_PAIR: 0x11,
  CLOSE_CURRENCY: 0x12,
  CLEAR_OR_TAKE: 0x13,
  SWEEP: 0x14,
  WRAP: 0x15,
  UNWRAP: 0x16,
} as const;

export const ACTION_CONSTANTS = {
  OPEN_DELTA: 0n,
  CONTRACT_BALANCE: 1n << 255n,
  MSG_SENDER: '0x0000000000000000000000000000000000000001' as const,
  ADDRESS_THIS: '0x0000000000000000000000000000000000000002' as const,
} as const;

export const POOLS_SLOT = 6n;

export function getPoolStateSlot(poolId: `0x${string}` = POOL_ID): `0x${string}` {
  return keccak256(
    encodePacked(['bytes32', 'bytes32'], [poolId, pad(toHex(POOLS_SLOT), { size: 32 })]),
  );
}

export const POOL_STATE_SLOT = getPoolStateSlot(POOL_ID);
export const POOL_LIQUIDITY_SLOT = pad(toHex(BigInt(POOL_STATE_SLOT) + 3n), { size: 32 });

export function getPositionSlot(
  owner: `0x${string}`,
  tickLower: number,
  tickUpper: number,
  salt: `0x${string}`,
  poolId: `0x${string}` = POOL_ID,
): `0x${string}` {
  const positionKey = keccak256(
    encodePacked(
      ['address', 'int24', 'int24', 'bytes32'],
      [owner, tickLower, tickUpper, salt],
    ),
  );
  const poolSlot = getPoolStateSlot(poolId);
  const positionsMappingSlot = pad(toHex(BigInt(poolSlot) + 6n), { size: 32 });
  return keccak256(encodePacked(['bytes32', 'bytes32'], [positionKey, positionsMappingSlot]));
}

function signExtend24(val: bigint): number {
  const n = Number(val & 0xffffffn);
  return n >= 0x800000 ? n - 0x1000000 : n;
}

export interface DecodedSlot0 {
  sqrtPriceX96: bigint;
  tick: number;
  protocolFee: number;
  lpFee: number;
}

export function decodeSlot0(slot0Word: `0x${string}` | undefined): DecodedSlot0 | null {
  if (!slot0Word) return null;
  const raw = BigInt(slot0Word);
  const sqrtPriceX96 = raw & ((1n << 160n) - 1n);
  const tick = signExtend24((raw >> 160n) & 0xffffffn);
  const protocolFee = Number((raw >> 184n) & 0xffffffn);
  const lpFee = Number((raw >> 208n) & 0xffffffn);
  return { sqrtPriceX96, tick, protocolFee, lpFee };
}

export function decodeSlot0Tick(slot0Word: `0x${string}` | undefined): number | null {
  const decoded = decodeSlot0(slot0Word);
  return decoded ? decoded.tick : null;
}

export interface DecodedPositionInfo {
  poolIdPrefix: `0x${string}`;
  tickUpper: number;
  tickLower: number;
  hasSubscriber: boolean;
}

export function decodePositionInfo(info: bigint): DecodedPositionInfo {
  const poolIdPrefix = pad(toHex(info >> 56n), { size: 25 });
  const tickUpper = signExtend24((info >> 32n) & 0xffffffn);
  const tickLower = signExtend24((info >> 8n) & 0xffffffn);
  const hasSubscriber = (info & 0xffn) !== 0n;
  return { poolIdPrefix, tickUpper, tickLower, hasSubscriber };
}

export const CURATOR_VAULT_ABI = parseAbi([
  // Constants & Immutables & Getters
  'function MINIMUM_LIQUIDITY() view returns (uint256)',
  'function DEAD_ADDRESS() view returns (address)',
  'function poolManager() view returns (address)',
  'function curatorHook() view returns (address)',
  'function poolId() view returns (bytes32)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function poolKey() view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))',
  'function curator() view returns (address)',
  'function pendingCurator() view returns (address)',
  'function tickLower() view returns (int24)',
  'function tickUpper() view returns (int24)',
  'function activeLiquidity() view returns (uint128)',
  'function totalAssets() view returns (uint256 total0, uint256 total1)',
  // Inherited ERC20 + Ownable
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function transferFrom(address from, address to, uint256 value) returns (bool)',
  'function owner() view returns (address)',
  'function transferOwnership(address newOwner)',
  'function renounceOwnership()',
  // Vault writes
  'function deposit(uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address receiver) returns (uint256 shares, uint256 amount0Used, uint256 amount1Used)',
  'function withdraw(uint256 shares, uint256 amount0Min, uint256 amount1Min, address receiver) returns (uint256 amount0Out, uint256 amount1Out)',
  'function initializePosition(int24 newTickLower, int24 newTickUpper) returns (uint128 newLiquidity)',
  'function rebalance(int24 newTickLower, int24 newTickUpper) returns (uint128 newLiquidity)',
  'function compound() returns (uint128 addedLiquidity)',
  'function proposeCurator(address newCurator)',
  'function acceptCurator()',
  'function overrideCurator(address newCurator)',
  // Events
  'event Deposited(address indexed sender, address indexed receiver, uint256 shares, uint256 amount0Used, uint256 amount1Used)',
  'event Withdrawn(address indexed sender, address indexed receiver, uint256 shares, uint256 amount0Out, uint256 amount1Out)',
  'event PositionInitialized(int24 tickLower, int24 tickUpper, uint128 liquidity)',
  'event Rebalanced(int24 oldTickLower, int24 oldTickUpper, int24 newTickLower, int24 newTickUpper, uint128 newLiquidity)',
  'event Compounded(uint128 addedLiquidity, uint128 totalLiquidity)',
  'event CuratorProposed(address indexed currentCurator, address indexed pendingCurator)',
  'event CuratorUpdated(address indexed oldCurator, address indexed newCurator)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)',
  // Custom Errors
  'error ZeroAddress()',
  'error NativeCurrencyNotSupported()',
  'error InvalidPoolKey()',
  'error NotPoolManager()',
  'error NotCurator()',
  'error NotPendingCurator()',
  'error InvalidTickRange()',
  'error PositionAlreadyInitialized()',
  'error ZeroAmount()',
  'error ZeroShares()',
  'error InsufficientShares()',
  'error InsufficientInitialLiquidity()',
  'error SlippageExceeded()',
  'error FeeOnTransferNotSupported()',
  'error OwnableUnauthorizedAccount(address account)',
  'error OwnableInvalidOwner(address owner)',
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  'error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)',
  'error ERC20InvalidSender(address sender)',
  'error ERC20InvalidReceiver(address receiver)',
  'error ERC20InvalidApprover(address approver)',
  'error ERC20InvalidSpender(address spender)',
  'error ReentrancyGuardReentrantCall()',
]);

export const CURATOR_HOOK_ABI = parseAbi([
  'function BPS_DENOMINATOR() view returns (uint16)',
  'function MAX_HOOK_FEE_BPS() view returns (uint16)',
  'function poolManager() view returns (address)',
  'function owner() view returns (address)',
  'function transferOwnership(address newOwner)',
  'function renounceOwnership()',
  'function poolConfigs(bytes32 poolId) view returns (address vault, address curator, uint16 hookFeeBps, uint16 curatorShareBps, int24 vaultTickLower, int24 vaultTickUpper, uint128 vaultLiquidity)',
  'function claimableCuratorFees(bytes32 poolId, address currency) view returns (uint256)',
  'function claimableVaultFees(bytes32 poolId, address currency) view returns (uint256)',
  'function getHookPermissions() pure returns ((bool beforeInitialize, bool afterInitialize, bool beforeAddLiquidity, bool afterAddLiquidity, bool beforeRemoveLiquidity, bool afterRemoveLiquidity, bool beforeSwap, bool afterSwap, bool beforeDonate, bool afterDonate, bool beforeSwapReturnDelta, bool afterSwapReturnDelta, bool afterAddLiquidityReturnDelta, bool afterRemoveLiquidityReturnDelta))',
  'function isVaultInRange(bytes32 poolId) view returns (bool)',
  'function registerVault((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, address vault, address curator, uint16 hookFeeBps, uint16 curatorShareBps)',
  'function setFeeConfig(bytes32 poolId, uint16 hookFeeBps, uint16 curatorShareBps)',
  'function setCurator(bytes32 poolId, address newCurator)',
  'function claimCuratorFees(bytes32 poolId, address currency, address recipient) returns (uint256 amount)',
  'function claimVaultFees(bytes32 poolId, address currency, address recipient) returns (uint256 amount)',
  // Events
  'event VaultRegistered(bytes32 indexed poolId, address indexed vault, address indexed curator, uint16 hookFeeBps, uint16 curatorShareBps)',
  'event FeeConfigUpdated(bytes32 indexed poolId, uint16 hookFeeBps, uint16 curatorShareBps)',
  'event CuratorUpdated(bytes32 indexed poolId, address indexed oldCurator, address indexed newCurator)',
  'event VaultPositionUpdated(bytes32 indexed poolId, int24 tickLower, int24 tickUpper, uint128 liquidity)',
  'event PerformanceFeeCollected(bytes32 indexed poolId, address indexed currency, uint256 curatorFee, uint256 vaultFee)',
  'event CuratorFeesClaimed(bytes32 indexed poolId, address indexed currency, address indexed recipient, uint256 amount)',
  'event VaultFeesClaimed(bytes32 indexed poolId, address indexed currency, address indexed recipient, uint256 amount)',
  'event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)',
  // Custom Errors
  'error ZeroAddress()',
  'error InvalidPoolHook()',
  'error VaultAlreadyRegistered()',
  'error VaultNotRegistered()',
  'error FeeTooHigh()',
  'error InvalidShareBps()',
  'error Unauthorized()',
  'error MultipleVaultPositionsNotSupported()',
  'error FeeAmountOverflow()',
  'error NotSelf()',
  'error InvalidPool()',
  'error HookNotImplemented()',
  'error NotPoolManager()',
  'error OwnableUnauthorizedAccount(address account)',
  'error OwnableInvalidOwner(address owner)',
  'error ReentrancyGuardReentrantCall()',
]);

export const V4_SWAP_ROUTER_ABI = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, bool zeroForOne, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bytes hookData, address receiver, uint256 deadline) payable returns (int256)',
  'function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, bool zeroForOne, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bytes hookData, address receiver, uint256 deadline) payable returns (int256)',
  'function swap(int256 amountSpecified, uint256 amountLimit, bool zeroForOne, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bytes hookData, address receiver, uint256 deadline) payable returns (int256)',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address startCurrency, (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path, address receiver, uint256 deadline) payable returns (int256)',
  'function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, address startCurrency, (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path, address receiver, uint256 deadline) payable returns (int256)',
  'function swap(int256 amountSpecified, uint256 amountLimit, address startCurrency, (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path, address receiver, uint256 deadline) payable returns (int256)',
  'function swap(bytes data, uint256 deadline) payable returns (int256)',
  'function msgSender() view returns (address)',
  // Custom Errors
  'error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)',
  'error V4TooMuchRequested(uint256 maxAmountInRequested, uint256 amountRequested)',
  'error DeltaNotPositive(address currency)',
  'error DeltaNotNegative(address currency)',
  'error InsufficientBalance()',
  'error InputLengthMismatch()',
  'error UnsupportedAction(uint256 action)',
  'error SliceOutOfBounds()',
  'error DeadlinePassed(uint256 deadline)',
]);

export const POSITION_MANAGER_ABI = parseAbi([
  'function modifyLiquidities(bytes unlockData, uint256 deadline) payable',
  'function modifyLiquiditiesWithoutUnlock(bytes actions, bytes[] params) payable',
  'function initializePool((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, uint160 sqrtPriceX96) payable returns (int24)',
  'function multicall(bytes[] data) payable returns (bytes[] results)',
  'function permit(address owner, ((address token, uint160 amount, uint48 expiration, uint48 nonce) details, address spender, uint256 sigDeadline) permitSingle, bytes signature) payable returns (bytes err)',
  'function permitBatch(address owner, ((address token, uint160 amount, uint48 expiration, uint48 nonce)[] details, address spender, uint256 sigDeadline) _permitBatch, bytes signature) payable returns (bytes err)',
  'function nextTokenId() view returns (uint256)',
  'function getPositionLiquidity(uint256 tokenId) view returns (uint128 liquidity)',
  'function getPoolAndPositionInfo(uint256 tokenId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, uint256 info)',
  'function positionInfo(uint256 tokenId) view returns (uint256 info)',
  'function poolKeys(bytes25 poolId) view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)',
  'function poolManager() view returns (address)',
  'function permit2() view returns (address)',
  'function msgSender() view returns (address)',
  // ERC721 & Permit
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function tokenURI(uint256 id) view returns (string)',
  'function ownerOf(uint256 id) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function getApproved(uint256 id) view returns (address)',
  'function isApprovedForAll(address owner, address operator) view returns (bool)',
  'function approve(address spender, uint256 id)',
  'function setApprovalForAll(address operator, bool approved)',
  'function transferFrom(address from, address to, uint256 id)',
  'function safeTransferFrom(address from, address to, uint256 id)',
  'function permit(address spender, uint256 tokenId, uint256 deadline, uint256 nonce, bytes signature) payable',
  'function permitForAll(address owner, address operator, bool approved, uint256 deadline, uint256 nonce, bytes signature) payable',
  'function nonces(address owner, uint256 word) view returns (uint256)',
  'function revokeNonce(uint256 nonce) payable',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function subscriber(uint256 tokenId) view returns (address)',
  'function unsubscribeGasLimit() view returns (uint256)',
  // Events
  'event Transfer(address indexed from, address indexed to, uint256 indexed id)',
  'event Approval(address indexed owner, address indexed spender, uint256 indexed id)',
  'event ApprovalForAll(address indexed owner, address indexed operator, bool approved)',
  'event Subscription(uint256 indexed tokenId, address indexed subscriber)',
  'event Unsubscription(uint256 indexed tokenId, address indexed subscriber)',
  // Custom Errors
  'error NotApproved(address caller)',
  'error DeadlinePassed(uint256 deadline)',
  'error PoolManagerMustBeLocked()',
  'error InputLengthMismatch()',
  'error UnsupportedAction(uint256 action)',
  'error NotPoolManager()',
  'error ContractLocked()',
  'error MaximumAmountExceeded(uint128 maximumAmount, uint128 amountRequested)',
  'error MinimumAmountInsufficient(uint128 minimumAmount, uint128 amountReceived)',
  'error SliceOutOfBounds()',
  'error DeltaNotPositive(address currency)',
  'error DeltaNotNegative(address currency)',
  'error InsufficientBalance()',
  'error SignatureDeadlineExpired()',
  'error NoSelfPermit()',
  'error Unauthorized()',
  'error NonceAlreadyUsed()',
  'error NotSubscribed()',
  'error NoCodeSubscriber()',
  'error GasLimitTooLow()',
  'error SubscriptionReverted(address subscriber, bytes reason)',
  'error ModifyLiquidityNotificationReverted(address subscriber, bytes reason)',
  'error BurnNotificationReverted(address subscriber, bytes reason)',
  'error AlreadySubscribed(uint256 tokenId, address subscriber)',
  'error InvalidTokenId(uint256 tokenId)',
]);

export const PERMIT2_ABI = parseAbi([
  'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function permit(address owner, ((address token, uint160 amount, uint48 expiration, uint48 nonce) details, address spender, uint256 sigDeadline) permitSingle, bytes signature)',
  'function lockdown((address token, address spender)[] approvals)',
  'function invalidateNonces(address token, address spender, uint48 newNonce)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  // Events
  'event Approval(address indexed owner, address indexed token, address indexed spender, uint160 amount, uint48 expiration)',
  'event Permit(address indexed owner, address indexed token, address indexed spender, uint160 amount, uint48 expiration, uint48 nonce)',
  'event NonceInvalidation(address indexed owner, address indexed token, address indexed spender, uint48 newNonce, uint48 oldNonce)',
  'event Lockdown(address indexed owner, address token, address spender)',
  // Custom Errors
  'error AllowanceExpired(uint256 deadline)',
  'error InsufficientAllowance(uint256 amount)',
  'error ExcessiveInvalidation()',
  'error InvalidAmount(uint256 maxAmount)',
  'error LengthMismatch()',
  'error SignatureExpired(uint256 signatureDeadline)',
  'error InvalidNonce()',
  'error InvalidSignatureLength()',
  'error InvalidSignature()',
  'error InvalidSigner()',
  'error InvalidContractSignature()',
  'error UnsafeCast()',
]);

export const POOL_MANAGER_ABI = parseAbi([
  'function extsload(bytes32 slot) view returns (bytes32 value)',
  'function extsload(bytes32 startSlot, uint256 nSlots) view returns (bytes32[] values)',
  'function extsload(bytes32[] slots) view returns (bytes32[] values)',
  'function balanceOf(address owner, uint256 id) view returns (uint256)',
  'function isOperator(address owner, address operator) view returns (bool)',
  'function allowance(address owner, address spender, uint256 id) view returns (uint256)',
  // Events
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
  'event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)',
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
  'event Donate(bytes32 indexed id, address indexed sender, uint256 amount0, uint256 amount1)',
  // Custom Errors
  'error CurrencyNotSettled()',
  'error PoolNotInitialized()',
  'error AlreadyUnlocked()',
  'error ManagerLocked()',
  'error TickSpacingTooLarge(int24 tickSpacing)',
  'error TickSpacingTooSmall(int24 tickSpacing)',
  'error CurrenciesOutOfOrderOrEqual(address currency0, address currency1)',
  'error UnauthorizedDynamicLPFeeUpdate()',
  'error SwapAmountCannotBeZero()',
  'error NonzeroNativeValue()',
  'error MustClearExactPositiveDelta()',
  'error DelegateCallNotAllowed()',
  'error TicksMisordered(int24 tickLower, int24 tickUpper)',
  'error TickLowerOutOfBounds(int24 tickLower)',
  'error TickUpperOutOfBounds(int24 tickUpper)',
  'error TickLiquidityOverflow(int24 tick)',
  'error PoolAlreadyInitialized()',
  'error PriceLimitAlreadyExceeded(uint160 sqrtPriceCurrentX96, uint160 sqrtPriceLimitX96)',
  'error PriceLimitOutOfBounds(uint160 sqrtPriceLimitX96)',
  'error NoLiquidityToReceiveFees()',
  'error InvalidFeeForExactOut()',
  'error HookAddressNotValid(address hooks)',
  'error InvalidHookResponse()',
  'error HookCallFailed()',
  'error HookDeltaExceedsSwapAmount()',
  'error InvalidTick(int24 tick)',
  'error InvalidSqrtPrice(uint160 sqrtPriceX96)',
  'error LPFeeTooLarge(uint24 fee)',
  'error SafeCastOverflow()',
  'error InvalidPriceOrLiquidity()',
  'error InvalidPrice()',
  'error NotEnoughLiquidity()',
  'error PriceOverflow()',
  'error CannotUpdateEmptyPosition()',
  'error TickMisaligned(int24 tick, int24 tickSpacing)',
  'error NativeTransferFailed()',
  'error ERC20TransferFailed()',
  'error WrappedError(address target, bytes4 selector, bytes reason, bytes details)',
]);

export const ERC20_MINTABLE_ABI = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
  'function mint(address to, uint256 value)',
  'function burn(address from, uint256 value)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function nonces(address owner) view returns (uint256)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'event Transfer(address indexed from, address indexed to, uint256 amount)',
  'event Approval(address indexed owner, address indexed spender, uint256 amount)',
]);
