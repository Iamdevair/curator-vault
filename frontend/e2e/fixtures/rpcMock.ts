import type { Page, Route } from '@playwright/test';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  pad,
  parseAbi,
  parseEther,
  toHex,
  type Abi,
} from 'viem';
import {
  CONTRACTS,
  encodePositionInfo,
  encodeSlot0,
  POOL_ID,
  POOL_KEY,
  SEPOLIA_HEX_CHAIN_ID,
  SEPOLIA_RPC_PATTERN,
  TEST_ACCOUNTS,
  ZERO_ADDRESS,
} from './accounts';

const MULTICALL3_ABI = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
]);

const VAULT_ABI = parseAbi([
  'function MINIMUM_LIQUIDITY() view returns (uint256)',
  'function DEAD_ADDRESS() view returns (address)',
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
  'function deposit(uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address receiver) returns (uint256 shares, uint256 amount0Used, uint256 amount1Used)',
  'function withdraw(uint256 shares, uint256 amount0Min, uint256 amount1Min, address receiver) returns (uint256 amount0Out, uint256 amount1Out)',
  'function initializePosition(int24 newTickLower, int24 newTickUpper) returns (uint128 newLiquidity)',
  'function rebalance(int24 newTickLower, int24 newTickUpper) returns (uint128 newLiquidity)',
  'function compound() returns (uint128 addedLiquidity)',
  'function proposeCurator(address newCurator)',
  'function acceptCurator()',
  'function overrideCurator(address newCurator)',
  'event Deposited(address indexed sender, address indexed receiver, uint256 shares, uint256 amount0Used, uint256 amount1Used)',
  'event Rebalanced(int24 oldTickLower, int24 oldTickUpper, int24 newTickLower, int24 newTickUpper, uint128 newLiquidity)',
  'error ZeroAddress()',
  'error NotCurator()',
  'error NotPendingCurator()',
  'error InvalidTickRange()',
  'error PositionAlreadyInitialized()',
  'error ZeroAmount()',
  'error ZeroShares()',
  'error InsufficientShares()',
  'error InsufficientInitialLiquidity()',
  'error SlippageExceeded()',
  'error OwnableUnauthorizedAccount(address account)',
  'error OwnableInvalidOwner(address owner)',
]);

const HOOK_ABI = parseAbi([
  'function BPS_DENOMINATOR() view returns (uint16)',
  'function MAX_HOOK_FEE_BPS() view returns (uint16)',
  'function owner() view returns (address)',
  'function transferOwnership(address newOwner)',
  'function renounceOwnership()',
  'function poolConfigs(bytes32 poolId) view returns (address vault, address curator, uint16 hookFeeBps, uint16 curatorShareBps, int24 vaultTickLower, int24 vaultTickUpper, uint128 vaultLiquidity)',
  'function claimableCuratorFees(bytes32 poolId, address currency) view returns (uint256)',
  'function claimableVaultFees(bytes32 poolId, address currency) view returns (uint256)',
  'function isVaultInRange(bytes32 poolId) view returns (bool)',
  'function registerVault((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, address vault, address curator, uint16 hookFeeBps, uint16 curatorShareBps)',
  'function setFeeConfig(bytes32 poolId, uint16 hookFeeBps, uint16 curatorShareBps)',
  'function setCurator(bytes32 poolId, address newCurator)',
  'function claimCuratorFees(bytes32 poolId, address currency, address recipient) returns (uint256 amount)',
  'function claimVaultFees(bytes32 poolId, address currency, address recipient) returns (uint256 amount)',
  'event FeeConfigUpdated(bytes32 indexed poolId, uint16 hookFeeBps, uint16 curatorShareBps)',
  'error FeeTooHigh()',
  'error InvalidShareBps()',
  'error VaultAlreadyRegistered()',
  'error Unauthorized()',
  'error OwnableUnauthorizedAccount(address account)',
]);

const POOL_MANAGER_ABI = parseAbi([
  'function extsload(bytes32 slot) view returns (bytes32 value)',
  'function extsload(bytes32 startSlot, uint256 nSlots) view returns (bytes32[] values)',
  'function extsload(bytes32[] slots) view returns (bytes32[] values)',
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
]);

const ERC20_ABI = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function mint(address to, uint256 value)',
  'function burn(address from, uint256 value)',
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  'error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)',
]);

const PERMIT2_ABI = parseAbi([
  'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'error AllowanceExpired(uint256 deadline)',
  'error InsufficientAllowance(uint256 amount)',
]);

const POSM_ABI = parseAbi([
  'function nextTokenId() view returns (uint256)',
  'function getPositionLiquidity(uint256 tokenId) view returns (uint128 liquidity)',
  'function getPoolAndPositionInfo(uint256 tokenId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, uint256 info)',
  'function positionInfo(uint256 tokenId) view returns (uint256 info)',
  'function ownerOf(uint256 id) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function modifyLiquidities(bytes unlockData, uint256 deadline) payable',
  'function multicall(bytes[] data) payable returns (bytes[] results)',
  'error InvalidTokenId(uint256 tokenId)',
  'error MaximumAmountExceeded(uint128 maximumAmount, uint128 amountRequested)',
  'error NotApproved(address caller)',
]);

const ROUTER_ABI = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, bool zeroForOne, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bytes hookData, address receiver, uint256 deadline) payable returns (int256)',
  'function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, bool zeroForOne, (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bytes hookData, address receiver, uint256 deadline) payable returns (int256)',
  'error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)',
  'error V4TooMuchRequested(uint256 maxAmountInRequested, uint256 amountRequested)',
  'error DeadlinePassed(uint256 deadline)',
]);

export interface MockLpPosition {
  tokenId: bigint;
  owner: `0x${string}`;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
}

export interface MockProtocolSnapshot {
  blockNumber: bigint;
  sqrtPriceX96: bigint;
  tick: number;
  lpFee: number;
  poolLiquidity: bigint;
  total0: bigint;
  total1: bigint;
  idle0: bigint;
  idle1: bigint;
  totalSupply: bigint;
  activeLiquidity: bigint;
  tickLower: number;
  tickUpper: number;
  vaultCurator: `0x${string}`;
  hookCurator: `0x${string}`;
  pendingCurator: `0x${string}`;
  vaultOwner: `0x${string}`;
  hookOwner: `0x${string}`;
  registeredVault: `0x${string}`;
  hookFeeBps: number;
  curatorShareBps: number;
  isVaultInRange: boolean;
  claimableVaultFees0: bigint;
  claimableVaultFees1: bigint;
  claimableCuratorFees0: bigint;
  claimableCuratorFees1: bigint;
  ethBalances: Record<string, bigint>;
  token0Balances: Record<string, bigint>;
  token1Balances: Record<string, bigint>;
  vaultShares: Record<string, bigint>;
  allowancesToken0: Record<string, bigint>;
  allowancesToken1: Record<string, bigint>;
  allowancesVaultShare: Record<string, bigint>;
  permit2Allowances: Record<string, { amount: bigint; expiration: number; nonce: number }>;
  positions: MockLpPosition[];
  includeSampleEvents: boolean;
}

export type RpcFailMode = 'none' | 'http-500' | 'core-multicall-fail' | 'logs-fail';

export interface RevertInjection {
  abi: 'vault' | 'hook' | 'router' | 'posm' | 'permit2' | 'erc20';
  errorName: string;
  args?: readonly unknown[];
}

export interface RpcMockController {
  install: (overrides?: Partial<MockProtocolSnapshot>) => Promise<void>;
  updateState: (patch: Partial<MockProtocolSnapshot>) => void;
  getState: () => MockProtocolSnapshot;
  setFailMode: (mode: RpcFailMode) => void;
  setDelayMs: (ms: number) => void;
  setNextSimulateRevert: (revert: RevertInjection | null) => void;
  setNextReceiptReverted: (reverted: boolean) => void;
  setAccountBalances: (
    account: `0x${string}`,
    balances: {
      eth?: bigint;
      token0?: bigint;
      token1?: bigint;
      shares?: bigint;
      allowanceVault0?: bigint;
      allowanceVault1?: bigint;
      allowanceRouter0?: bigint;
      allowanceRouter1?: bigint;
      permit2Allowance0?: bigint;
      permit2Allowance1?: bigint;
      posmAllowance0?: bigint;
      posmAllowance1?: bigint;
    },
  ) => void;
  getCallCount: () => number;
}

function allowanceKey(owner: string, spender: string): string {
  return `${owner.toLowerCase()}:${spender.toLowerCase()}`;
}

function permit2Key(user: string, token: string, spender: string): string {
  return `${user.toLowerCase()}:${token.toLowerCase()}:${spender.toLowerCase()}`;
}

export function createDefaultSnapshot(
  overrides: Partial<MockProtocolSnapshot> = {},
): MockProtocolSnapshot {
  const user = TEST_ACCOUNTS.USER.toLowerCase();
  const curator = TEST_ACCOUNTS.CURATOR.toLowerCase();
  const owner = TEST_ACCOUNTS.OWNER.toLowerCase();
  const zeroEth = TEST_ACCOUNTS.ZERO_ETH_USER.toLowerCase();
  const futureExp = Math.floor(Date.now() / 1000) + 86_400 * 30;

  return {
    blockNumber: 7_450_120n,
    sqrtPriceX96: 79228162514264337593543950336n, // tick 0 (1:1)
    tick: 0,
    lpFee: 3000,
    poolLiquidity: 500_000_000_000_000_000_000n,
    total0: parseEther('2500'),
    total1: parseEther('1.25'),
    idle0: parseEther('250'),
    idle1: parseEther('0.125'),
    totalSupply: parseEther('50'),
    activeLiquidity: 250_000_000_000_000_000_000n,
    tickLower: -600,
    tickUpper: 600,
    vaultCurator: TEST_ACCOUNTS.CURATOR,
    hookCurator: TEST_ACCOUNTS.CURATOR,
    pendingCurator: ZERO_ADDRESS,
    vaultOwner: TEST_ACCOUNTS.OWNER,
    hookOwner: TEST_ACCOUNTS.OWNER,
    registeredVault: CONTRACTS.curatorVault,
    hookFeeBps: 20,
    curatorShareBps: 5000,
    isVaultInRange: true,
    claimableVaultFees0: parseEther('12.5'),
    claimableVaultFees1: parseEther('0.008'),
    claimableCuratorFees0: parseEther('6.25'),
    claimableCuratorFees1: parseEther('0.004'),
    ethBalances: {
      [user]: parseEther('1.5'),
      [curator]: parseEther('2.0'),
      [owner]: parseEther('3.0'),
      [TEST_ACCOUNTS.PENDING_CURATOR.toLowerCase()]: parseEther('1.0'),
      [zeroEth]: 0n,
    },
    token0Balances: {
      [user]: parseEther('10000'),
      [curator]: parseEther('5000'),
      [owner]: parseEther('5000'),
      [zeroEth]: parseEther('100'),
    },
    token1Balances: {
      [user]: parseEther('10'),
      [curator]: parseEther('5'),
      [owner]: parseEther('5'),
      [zeroEth]: parseEther('1'),
    },
    vaultShares: {
      [user]: parseEther('10'),
      [curator]: parseEther('20'),
    },
    allowancesToken0: {
      [allowanceKey(user, CONTRACTS.curatorVault)]: parseEther('100000'),
      [allowanceKey(user, CONTRACTS.swapRouter)]: parseEther('100000'),
      [allowanceKey(user, CONTRACTS.permit2)]: parseEther('100000'),
    },
    allowancesToken1: {
      [allowanceKey(user, CONTRACTS.curatorVault)]: parseEther('1000'),
      [allowanceKey(user, CONTRACTS.swapRouter)]: parseEther('1000'),
      [allowanceKey(user, CONTRACTS.permit2)]: parseEther('1000'),
    },
    allowancesVaultShare: {},
    permit2Allowances: {
      [permit2Key(user, CONTRACTS.token0, CONTRACTS.positionManager)]: {
        amount: parseEther('100000'),
        expiration: futureExp,
        nonce: 0,
      },
      [permit2Key(user, CONTRACTS.token1, CONTRACTS.positionManager)]: {
        amount: parseEther('1000'),
        expiration: futureExp,
        nonce: 0,
      },
    },
    positions: [
      {
        tokenId: 101n,
        owner: TEST_ACCOUNTS.USER,
        tickLower: -1200,
        tickUpper: 1200,
        liquidity: 15_000_000_000_000_000_000n,
      },
    ],
    includeSampleEvents: true,
    ...overrides,
  };
}

export function createRpcMockController(page: Page): RpcMockController {
  let state = createDefaultSnapshot();
  let failMode: RpcFailMode = 'none';
  let delayMs = 0;
  let nextSimulateRevert: RevertInjection | null = null;
  let nextReceiptReverted = false;
  let callCount = 0;
  let installed = false;

  const resolveAbi = (kind: RevertInjection['abi']): Abi => {
    switch (kind) {
      case 'vault':
        return VAULT_ABI;
      case 'hook':
        return HOOK_ABI;
      case 'router':
        return ROUTER_ABI;
      case 'posm':
        return POSM_ABI;
      case 'permit2':
        return PERMIT2_ABI;
      case 'erc20':
        return ERC20_ABI;
    }
  };

  const handleContractCall = (
    toRaw: string | undefined,
    dataRaw: `0x${string}` | undefined,
    indexHint = -1,
  ): { success: boolean; returnData: `0x${string}` } => {
    if (!toRaw || !dataRaw || dataRaw === '0x') {
      return { success: false, returnData: '0x' };
    }

    if (
      failMode === 'core-multicall-fail' &&
      (indexHint === 3 || indexHint === 9 || indexHint === 10 || indexHint === 19)
    ) {
      return { success: false, returnData: '0x' };
    }

    const to = toRaw.toLowerCase();

    if (to === CONTRACTS.curatorVault.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: VAULT_ABI, data: dataRaw });
      const enc = (res: unknown): `0x${string}` =>
        encodeFunctionResult({
          abi: VAULT_ABI,
          functionName: decoded.functionName as never,
          result: res as never,
        });

      switch (decoded.functionName) {
        case 'MINIMUM_LIQUIDITY':
          return { success: true, returnData: enc(1000n) };
        case 'DEAD_ADDRESS':
          return { success: true, returnData: enc('0x000000000000000000000000000000000000dEaD') };
        case 'poolId':
          return { success: true, returnData: enc(POOL_ID) };
        case 'token0':
          return { success: true, returnData: enc(CONTRACTS.token0) };
        case 'token1':
          return { success: true, returnData: enc(CONTRACTS.token1) };
        case 'poolKey':
          return { success: true, returnData: enc(POOL_KEY) };
        case 'name':
          return { success: true, returnData: enc('CuratorVault LP') };
        case 'symbol':
          return { success: true, returnData: enc('cvLP') };
        case 'decimals':
          return { success: true, returnData: enc(18) };
        case 'totalAssets':
          return { success: true, returnData: enc([state.total0, state.total1]) };
        case 'totalSupply':
          return { success: true, returnData: enc(state.totalSupply) };
        case 'activeLiquidity':
          return { success: true, returnData: enc(state.activeLiquidity) };
        case 'tickLower':
          return { success: true, returnData: enc(state.tickLower) };
        case 'tickUpper':
          return { success: true, returnData: enc(state.tickUpper) };
        case 'curator':
          return { success: true, returnData: enc(state.vaultCurator) };
        case 'pendingCurator':
          return { success: true, returnData: enc(state.pendingCurator) };
        case 'owner':
          return { success: true, returnData: enc(state.vaultOwner) };
        case 'balanceOf': {
          const acct = String(decoded.args[0]).toLowerCase();
          return { success: true, returnData: enc(state.vaultShares[acct] ?? 0n) };
        }
        case 'allowance': {
          const key = allowanceKey(String(decoded.args[0]), String(decoded.args[1]));
          return { success: true, returnData: enc(state.allowancesVaultShare[key] ?? 0n) };
        }
        case 'approve':
        case 'transfer':
        case 'transferFrom':
          return { success: true, returnData: enc(true) };
        case 'deposit': {
          const a0 = decoded.args[0] as bigint;
          const a1 = decoded.args[1] as bigint;
          let shares = parseEther('1');
          if (state.totalSupply > 0n && state.total0 > 0n && state.total1 > 0n) {
            const s0 = (a0 * state.totalSupply) / state.total0;
            const s1 = (a1 * state.totalSupply) / state.total1;
            shares = s0 < s1 ? s0 : s1;
          }
          return {
            success: true,
            returnData: enc([shares, a0, a1]),
          };
        }
        case 'withdraw': {
          const shares = decoded.args[0] as bigint;
          const out0 =
            state.totalSupply > 0n ? (shares * state.total0) / state.totalSupply : 0n;
          const out1 =
            state.totalSupply > 0n ? (shares * state.total1) / state.totalSupply : 0n;
          return {
            success: true,
            returnData: enc([out0, out1]),
          };
        }
        case 'initializePosition':
        case 'rebalance':
        case 'compound':
          return { success: true, returnData: enc(state.activeLiquidity || 1_000_000n) };
        case 'proposeCurator':
        case 'acceptCurator':
        case 'overrideCurator':
        case 'transferOwnership':
        case 'renounceOwnership':
          return { success: true, returnData: '0x' };
      }
    }

    if (to === CONTRACTS.curatorHook.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: HOOK_ABI, data: dataRaw });
      const enc = (res: unknown): `0x${string}` =>
        encodeFunctionResult({
          abi: HOOK_ABI,
          functionName: decoded.functionName as never,
          result: res as never,
        });

      switch (decoded.functionName) {
        case 'BPS_DENOMINATOR':
          return { success: true, returnData: enc(10000) };
        case 'MAX_HOOK_FEE_BPS':
          return { success: true, returnData: enc(100) };
        case 'owner':
          return { success: true, returnData: enc(state.hookOwner) };
        case 'isVaultInRange':
          return { success: true, returnData: enc(state.isVaultInRange) };
        case 'poolConfigs':
          return {
            success: true,
            returnData: enc([
              state.registeredVault,
              state.hookCurator,
              state.hookFeeBps,
              state.curatorShareBps,
              state.tickLower,
              state.tickUpper,
              state.activeLiquidity,
            ]),
          };
        case 'claimableCuratorFees': {
          const currency = String(decoded.args[1]).toLowerCase();
          const val =
            currency === CONTRACTS.token0.toLowerCase()
              ? state.claimableCuratorFees0
              : state.claimableCuratorFees1;
          return { success: true, returnData: enc(val) };
        }
        case 'claimableVaultFees': {
          const currency = String(decoded.args[1]).toLowerCase();
          const val =
            currency === CONTRACTS.token0.toLowerCase()
              ? state.claimableVaultFees0
              : state.claimableVaultFees1;
          return { success: true, returnData: enc(val) };
        }
        case 'claimCuratorFees': {
          const currency = String(decoded.args[1]).toLowerCase();
          const val =
            currency === CONTRACTS.token0.toLowerCase()
              ? state.claimableCuratorFees0
              : state.claimableCuratorFees1;
          return { success: true, returnData: enc(val) };
        }
        case 'claimVaultFees': {
          const currency = String(decoded.args[1]).toLowerCase();
          const val =
            currency === CONTRACTS.token0.toLowerCase()
              ? state.claimableVaultFees0
              : state.claimableVaultFees1;
          return { success: true, returnData: enc(val) };
        }
        case 'registerVault':
        case 'setFeeConfig':
        case 'setCurator':
        case 'transferOwnership':
        case 'renounceOwnership':
          return { success: true, returnData: '0x' };
      }
    }

    if (to === CONTRACTS.poolManager.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: POOL_MANAGER_ABI, data: dataRaw });
      const slot0 = encodeSlot0(state.sqrtPriceX96, state.tick, 0, state.lpFee);
      const feeGrowth0 = pad(toHex(123456789n), { size: 32 });
      const feeGrowth1 = pad(toHex(987654321n), { size: 32 });
      const liqWord = pad(toHex(state.poolLiquidity), { size: 32 });

      if (decoded.functionName === 'extsload') {
        const arg1 = decoded.args[1];
        if (typeof arg1 === 'bigint') {
          const words = [slot0, feeGrowth0, feeGrowth1, liqWord].slice(0, Number(arg1));
          return {
            success: true,
            returnData: encodeAbiParameters([{ type: 'bytes32[]' }], [words]),
          };
        }
        if (Array.isArray(decoded.args[0])) {
          const words = (decoded.args[0] as `0x${string}`[]).map(() => slot0);
          return {
            success: true,
            returnData: encodeAbiParameters([{ type: 'bytes32[]' }], [words]),
          };
        }
        return {
          success: true,
          returnData: slot0,
        };
      }
    }

    if (
      to === CONTRACTS.token0.toLowerCase() ||
      to === CONTRACTS.token1.toLowerCase()
    ) {
      const isToken0 = to === CONTRACTS.token0.toLowerCase();
      const decoded = decodeFunctionData({ abi: ERC20_ABI, data: dataRaw });
      const enc = (res: unknown): `0x${string}` =>
        encodeFunctionResult({
          abi: ERC20_ABI,
          functionName: decoded.functionName as never,
          result: res as never,
        });

      switch (decoded.functionName) {
        case 'symbol':
          return { success: true, returnData: enc(isToken0 ? 'cUSD' : 'cETH') };
        case 'name':
          return { success: true, returnData: enc(isToken0 ? 'Curator USD' : 'Curator ETH') };
        case 'decimals':
          return { success: true, returnData: enc(18) };
        case 'totalSupply':
          return { success: true, returnData: enc(parseEther('1000000')) };
        case 'balanceOf': {
          const acct = String(decoded.args[0]).toLowerCase();
          if (acct === CONTRACTS.curatorVault.toLowerCase()) {
            return {
              success: true,
              returnData: enc(isToken0 ? state.idle0 : state.idle1),
            };
          }
          const map = isToken0 ? state.token0Balances : state.token1Balances;
          return { success: true, returnData: enc(map[acct] ?? 0n) };
        }
        case 'allowance': {
          const key = allowanceKey(String(decoded.args[0]), String(decoded.args[1]));
          const map = isToken0 ? state.allowancesToken0 : state.allowancesToken1;
          return { success: true, returnData: enc(map[key] ?? 0n) };
        }
        case 'approve':
        case 'transfer':
          return { success: true, returnData: enc(true) };
        case 'mint':
        case 'burn':
          return { success: true, returnData: '0x' };
      }
    }

    if (to === CONTRACTS.permit2.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: PERMIT2_ABI, data: dataRaw });
      const enc = (res: unknown): `0x${string}` =>
        encodeFunctionResult({
          abi: PERMIT2_ABI,
          functionName: decoded.functionName as never,
          result: res as never,
        });

      switch (decoded.functionName) {
        case 'allowance': {
          const key = permit2Key(
            String(decoded.args[0]),
            String(decoded.args[1]),
            String(decoded.args[2]),
          );
          const entry = state.permit2Allowances[key] ?? {
            amount: 0n,
            expiration: 0,
            nonce: 0,
          };
          return {
            success: true,
            returnData: enc([entry.amount, entry.expiration, entry.nonce]),
          };
        }
        case 'approve':
          return { success: true, returnData: '0x' };
      }
    }

    if (to === CONTRACTS.positionManager.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: POSM_ABI, data: dataRaw });
      const enc = (res: unknown): `0x${string}` =>
        encodeFunctionResult({
          abi: POSM_ABI,
          functionName: decoded.functionName as never,
          result: res as never,
        });

      switch (decoded.functionName) {
        case 'nextTokenId': {
          const maxId = state.positions.reduce(
            (max, p) => (p.tokenId > max ? p.tokenId : max),
            100n,
          );
          return { success: true, returnData: enc(maxId + 1n) };
        }
        case 'balanceOf': {
          const acct = String(decoded.args[0]).toLowerCase();
          const count = BigInt(
            state.positions.filter((p) => p.owner.toLowerCase() === acct).length,
          );
          return { success: true, returnData: enc(count) };
        }
        case 'ownerOf': {
          const id = decoded.args[0] as bigint;
          const pos = state.positions.find((p) => p.tokenId === id);
          if (!pos) {
            return {
              success: false,
              returnData: encodeErrorResult({
                abi: POSM_ABI,
                errorName: 'InvalidTokenId',
                args: [id],
              }),
            };
          }
          return { success: true, returnData: enc(pos.owner) };
        }
        case 'getPositionLiquidity': {
          const id = decoded.args[0] as bigint;
          const pos = state.positions.find((p) => p.tokenId === id);
          return { success: true, returnData: enc(pos ? pos.liquidity : 0n) };
        }
        case 'getPoolAndPositionInfo': {
          const id = decoded.args[0] as bigint;
          const pos = state.positions.find((p) => p.tokenId === id);
          if (!pos) {
            return {
              success: false,
              returnData: encodeErrorResult({
                abi: POSM_ABI,
                errorName: 'InvalidTokenId',
                args: [id],
              }),
            };
          }
          const info = encodePositionInfo(POOL_ID, pos.tickLower, pos.tickUpper);
          return { success: true, returnData: enc([POOL_KEY, info]) };
        }
        case 'positionInfo': {
          const id = decoded.args[0] as bigint;
          const pos = state.positions.find((p) => p.tokenId === id);
          const info = pos
            ? encodePositionInfo(POOL_ID, pos.tickLower, pos.tickUpper)
            : 0n;
          return { success: true, returnData: enc(info) };
        }
        case 'modifyLiquidities':
          return { success: true, returnData: '0x' };
        case 'multicall':
          return { success: true, returnData: enc([[]]) };
      }
    }

    if (to === CONTRACTS.swapRouter.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: ROUTER_ABI, data: dataRaw });
      const enc = (res: unknown): `0x${string}` =>
        encodeFunctionResult({
          abi: ROUTER_ABI,
          functionName: decoded.functionName as never,
          result: res as never,
        });

      switch (decoded.functionName) {
        case 'swapExactTokensForTokens':
        case 'swapTokensForExactTokens':
          return { success: true, returnData: enc(-parseEther('0.05')) };
      }
    }

    return { success: false, returnData: '0x' };
  };

  const buildSampleLogs = (filterAddress?: string) => {
    if (!state.includeSampleEvents) return [];
    const target = filterAddress?.toLowerCase();
    const blockHex = toHex(state.blockNumber - 12n);
    const logs: Array<Record<string, unknown>> = [];

    if (!target || target === CONTRACTS.curatorVault.toLowerCase()) {
      const topics = encodeEventTopics({
        abi: VAULT_ABI,
        eventName: 'Deposited',
        args: {
          sender: TEST_ACCOUNTS.USER,
          receiver: TEST_ACCOUNTS.USER,
        },
      });
      const data = encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
        [parseEther('5'), parseEther('250'), parseEther('0.125')],
      );
      logs.push({
        address: CONTRACTS.curatorVault,
        blockHash: pad('0xabc1', { size: 32 }),
        blockNumber: blockHex,
        data,
        logIndex: '0x0',
        removed: false,
        topics,
        transactionHash: `0x${'1'.repeat(64)}`,
        transactionIndex: '0x0',
      });
    }

    if (!target || target === CONTRACTS.curatorHook.toLowerCase()) {
      const topics = encodeEventTopics({
        abi: HOOK_ABI,
        eventName: 'FeeConfigUpdated',
        args: {
          poolId: POOL_ID,
        },
      });
      const data = encodeAbiParameters(
        [{ type: 'uint16' }, { type: 'uint16' }],
        [state.hookFeeBps, state.curatorShareBps],
      );
      logs.push({
        address: CONTRACTS.curatorHook,
        blockHash: pad('0xabc2', { size: 32 }),
        blockNumber: toHex(state.blockNumber - 8n),
        data,
        logIndex: '0x1',
        removed: false,
        topics,
        transactionHash: `0x${'2'.repeat(64)}`,
        transactionIndex: '0x0',
      });
    }

    if (!target || target === CONTRACTS.poolManager.toLowerCase()) {
      const topics = encodeEventTopics({
        abi: POOL_MANAGER_ABI,
        eventName: 'Swap',
        args: {
          id: POOL_ID,
          sender: CONTRACTS.swapRouter,
        },
      });
      const data = encodeAbiParameters(
        [
          { type: 'int128' },
          { type: 'int128' },
          { type: 'uint160' },
          { type: 'uint128' },
          { type: 'int24' },
          { type: 'uint24' },
        ],
        [
          -parseEther('100'),
          parseEther('0.05'),
          state.sqrtPriceX96,
          state.poolLiquidity,
          state.tick,
          state.lpFee,
        ],
      );
      logs.push({
        address: CONTRACTS.poolManager,
        blockHash: pad('0xabc3', { size: 32 }),
        blockNumber: toHex(state.blockNumber - 4n),
        data,
        logIndex: '0x2',
        removed: false,
        topics,
        transactionHash: `0x${'3'.repeat(64)}`,
        transactionIndex: '0x0',
      });
    }

    return logs;
  };

  const handleSingleRpc = (req: { id: unknown; method: string; params?: unknown[] }) => {
    const { id, method, params = [] } = req;

    switch (method) {
      case 'eth_chainId':
        return { jsonrpc: '2.0', id, result: SEPOLIA_HEX_CHAIN_ID };
      case 'eth_blockNumber':
        return { jsonrpc: '2.0', id, result: toHex(state.blockNumber) };
      case 'eth_gasPrice':
        return { jsonrpc: '2.0', id, result: '0x3b9aca00' };
      case 'eth_maxPriorityFeePerGas':
        return { jsonrpc: '2.0', id, result: '0x59682f00' };
      case 'eth_estimateGas':
        return { jsonrpc: '2.0', id, result: '0x52080' };
      case 'eth_getTransactionCount':
        return { jsonrpc: '2.0', id, result: '0x1' };
      case 'eth_getBalance': {
        const acct = String(params[0] ?? ZERO_ADDRESS).toLowerCase();
        const bal = state.ethBalances[acct] ?? parseEther('1');
        return { jsonrpc: '2.0', id, result: toHex(bal) };
      }
      case 'eth_getBlockByNumber':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            number: toHex(state.blockNumber),
            hash: pad('0xbeef', { size: 32 }),
            timestamp: toHex(Math.floor(Date.now() / 1000)),
            baseFeePerGas: '0x3b9aca00',
            gasLimit: '0x1c9c380',
            gasUsed: '0x52080',
            transactions: [],
          },
        };
      case 'eth_getTransactionByHash': {
        const txHash = String(params[0] ?? pad('0xaa', { size: 32 }));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            hash: txHash,
            nonce: '0x1',
            blockHash: pad('0xcafe', { size: 32 }),
            blockNumber: toHex(state.blockNumber),
            transactionIndex: '0x0',
            from: TEST_ACCOUNTS.USER,
            to: CONTRACTS.curatorVault,
            value: '0x0',
            gasPrice: '0x3b9aca00',
            maxFeePerGas: '0x77359400',
            maxPriorityFeePerGas: '0x59682f00',
            gas: '0x52080',
            input: '0x',
            type: '0x2',
            chainId: SEPOLIA_HEX_CHAIN_ID,
            v: '0x0',
            r: pad('0x1', { size: 32 }),
            s: pad('0x2', { size: 32 }),
          },
        };
      }
      case 'eth_getTransactionReceipt': {
        const txHash = String(params[0] ?? pad('0xaa', { size: 32 }));
        const status = nextReceiptReverted ? '0x0' : '0x1';
        nextReceiptReverted = false;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            transactionHash: txHash,
            transactionIndex: '0x0',
            blockHash: pad('0xcafe', { size: 32 }),
            blockNumber: toHex(state.blockNumber),
            from: TEST_ACCOUNTS.USER,
            to: CONTRACTS.curatorVault,
            cumulativeGasUsed: '0x52080',
            gasUsed: '0x30d40',
            contractAddress: null,
            logs: [],
            logsBloom: `0x${'0'.repeat(512)}`,
            status,
            type: '0x2',
          },
        };
      }
      case 'eth_getLogs': {
        if (failMode === 'logs-fail') {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Log range exceeds limit' },
          };
        }
        const filter = (params[0] as { address?: string } | undefined) ?? {};
        return {
          jsonrpc: '2.0',
          id,
          result: buildSampleLogs(filter.address),
        };
      }
      case 'eth_call': {
        const callObj = (params[0] as { to?: string; data?: `0x${string}` } | undefined) ?? {};
        const toLower = (callObj.to ?? '').toLowerCase();

        if (toLower === CONTRACTS.multicall3.toLowerCase() && callObj.data) {
          const decoded = decodeFunctionData({ abi: MULTICALL3_ABI, data: callObj.data });
          const calls = decoded.args[0] as ReadonlyArray<{
            target: `0x${string}`;
            allowFailure: boolean;
            callData: `0x${string}`;
          }>;
          const results = calls.map((c, idx) => handleContractCall(c.target, c.callData, idx));
          const encoded = encodeFunctionResult({
            abi: MULTICALL3_ABI,
            functionName: 'aggregate3',
            result: [results] as never,
          });
          return { jsonrpc: '2.0', id, result: encoded };
        }

        if (nextSimulateRevert !== null) {
          const inj = nextSimulateRevert;
          nextSimulateRevert = null;
          const revertData = encodeErrorResult({
            abi: resolveAbi(inj.abi),
            errorName: inj.errorName,
            args: inj.args as never,
          });
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: 3,
              message: `execution reverted: ${inj.errorName}`,
              data: revertData,
            },
          };
        }

        const single = handleContractCall(callObj.to, callObj.data);
        if (!single.success) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: 3,
              message: 'execution reverted',
              data: single.returnData,
            },
          };
        }
        return { jsonrpc: '2.0', id, result: single.returnData };
      }
      default:
        return { jsonrpc: '2.0', id, result: null };
    }
  };

  const install = async (overrides: Partial<MockProtocolSnapshot> = {}) => {
    state = createDefaultSnapshot(overrides);
    failMode = 'none';
    delayMs = 0;
    nextSimulateRevert = null;
    nextReceiptReverted = false;
    callCount = 0;

    if (installed) return;
    installed = true;

    await page.route(/fonts\.g(oogleapis|static)\.com/, async (route: Route) => {
      await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    });

    await page.route(SEPOLIA_RPC_PATTERN, async (route: Route) => {
      callCount += 1;

      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      if (failMode === 'http-500') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            error: { code: -32603, message: 'Simulated Sepolia RPC outage' },
          }),
        });
        return;
      }

      const rawBody = route.request().postData();
      if (!rawBody) {
        await route.fulfill({ status: 400, body: '{}' });
        return;
      }

      const parsed = JSON.parse(rawBody) as unknown;
      const responsePayload = Array.isArray(parsed)
        ? parsed.map((item) => handleSingleRpc(item as { id: unknown; method: string; params?: unknown[] }))
        : handleSingleRpc(parsed as { id: unknown; method: string; params?: unknown[] });

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(responsePayload),
      });
    });
  };

  return {
    install,
    updateState: (patch) => {
      state = { ...state, ...patch };
    },
    getState: () => state,
    setFailMode: (mode) => {
      failMode = mode;
    },
    setDelayMs: (ms) => {
      delayMs = ms;
    },
    setNextSimulateRevert: (revert) => {
      nextSimulateRevert = revert;
    },
    setNextReceiptReverted: (reverted) => {
      nextReceiptReverted = reverted;
    },
    setAccountBalances: (account, balances) => {
      const acct = account.toLowerCase();
      if (balances.eth !== undefined) {
        state.ethBalances[acct] = balances.eth;
      }
      if (balances.token0 !== undefined) {
        state.token0Balances[acct] = balances.token0;
      }
      if (balances.token1 !== undefined) {
        state.token1Balances[acct] = balances.token1;
      }
      if (balances.shares !== undefined) {
        state.vaultShares[acct] = balances.shares;
      }
      if (balances.allowanceVault0 !== undefined) {
        state.allowancesToken0[allowanceKey(acct, CONTRACTS.curatorVault)] =
          balances.allowanceVault0;
      }
      if (balances.allowanceVault1 !== undefined) {
        state.allowancesToken1[allowanceKey(acct, CONTRACTS.curatorVault)] =
          balances.allowanceVault1;
      }
      if (balances.allowanceRouter0 !== undefined) {
        state.allowancesToken0[allowanceKey(acct, CONTRACTS.swapRouter)] =
          balances.allowanceRouter0;
      }
      if (balances.allowanceRouter1 !== undefined) {
        state.allowancesToken1[allowanceKey(acct, CONTRACTS.swapRouter)] =
          balances.allowanceRouter1;
      }
      if (balances.permit2Allowance0 !== undefined) {
        state.allowancesToken0[allowanceKey(acct, CONTRACTS.permit2)] =
          balances.permit2Allowance0;
      }
      if (balances.permit2Allowance1 !== undefined) {
        state.allowancesToken1[allowanceKey(acct, CONTRACTS.permit2)] =
          balances.permit2Allowance1;
      }
      const futureExp = Math.floor(Date.now() / 1000) + 86_400 * 30;
      if (balances.posmAllowance0 !== undefined) {
        state.permit2Allowances[
          permit2Key(acct, CONTRACTS.token0, CONTRACTS.positionManager)
        ] = {
          amount: balances.posmAllowance0,
          expiration: balances.posmAllowance0 > 0n ? futureExp : 0,
          nonce: 0,
        };
      }
      if (balances.posmAllowance1 !== undefined) {
        state.permit2Allowances[
          permit2Key(acct, CONTRACTS.token1, CONTRACTS.positionManager)
        ] = {
          amount: balances.posmAllowance1,
          expiration: balances.posmAllowance1 > 0n ? futureExp : 0,
          nonce: 0,
        };
      }
    },
    getCallCount: () => callCount,
  };
}
