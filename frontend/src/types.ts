import type { PublicClient, WalletClient } from 'viem';

export type RouteTab = 'home' | 'vault' | 'swap' | 'lp' | 'curator' | 'admin' | 'faucet';

export type EventKind =
  | 'Deposited'
  | 'Withdrawn'
  | 'PositionInitialized'
  | 'Rebalanced'
  | 'Compounded'
  | 'CuratorProposed'
  | 'CuratorUpdated'
  | 'FeeConfigUpdated'
  | 'CuratorFeesClaimed'
  | 'VaultFeesClaimed'
  | 'VaultRegistered'
  | 'Swap'
  | 'ModifyLiquidity';

export interface RecentEvent {
  id: string;
  kind: EventKind;
  blockNumber: bigint;
  txHash: `0x${string}`;
  logIndex: number;
  summary: string;
  actor?: `0x${string}`;
  timestamp?: number;
}

export type TxStatus = 'simulating' | 'pending' | 'confirmed' | 'failed';
export type TxStepStatus = 'pending' | 'active' | 'completed' | 'failed';

export interface TxStep {
  id: string;
  label: string;
  status: TxStepStatus;
  txHash?: `0x${string}`;
}

export interface DecodedError {
  title: string;
  message: string;
  recovery: string;
  code?: string;
  actionUrl?: string;
  actionLabel?: string;
}

export interface TxItem {
  id: string;
  label: string;
  status: TxStatus;
  hash?: `0x${string}`;
  blockNumber?: bigint;
  error?: DecodedError;
  steps: TxStep[];
  createdAt: number;
  updatedAt: number;
}

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'error';
  title: string;
  message: string;
  recovery?: string;
  actionUrl?: string;
  actionLabel?: string;
  txHash?: `0x${string}`;
  createdAt: number;
}

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface WalletProviderOption {
  id: string;
  name: string;
  icon?: string;
  rdns?: string;
  provider: Eip1193Provider;
}

export interface WalletState {
  address?: `0x${string}`;
  chainId?: number;
  isConnected: boolean;
  isWrongNetwork: boolean;
  isConnecting: boolean;
  isSwitching: boolean;
  providers: WalletProviderOption[];
  activeProvider?: Eip1193Provider;
  activeProviderName?: string;
  error: string | null;
  connect: (providerOption?: WalletProviderOption) => Promise<void>;
  disconnect: () => void;
  switchToSepolia: () => Promise<void>;
}

export interface Permit2Details {
  amount: bigint;
  expiration: number;
  nonce: number;
}

export interface PoolState {
  sqrtPriceX96: bigint;
  tick: number;
  lpFee: number;
  poolLiquidity: bigint;
  protocolFee: number;
  feeGrowthGlobal0X128: bigint;
  feeGrowthGlobal1X128: bigint;
}

export interface VaultState {
  totalSupply: bigint;
  total0: bigint;
  total1: bigint;
  idle0: bigint;
  idle1: bigint;
  tickLower: number;
  tickUpper: number;
  activeLiquidity: bigint;
  curator: `0x${string}`;
  pendingCurator: `0x${string}`;
  owner: `0x${string}`;
  symbol0: string;
  symbol1: string;
}

export interface HookState {
  owner: `0x${string}`;
  curator?: `0x${string}`;
  hookFeeBps: number;
  curatorShareBps: number;
  isVaultInRange: boolean;
  claimableVaultFees0: bigint;
  claimableVaultFees1: bigint;
  claimableCuratorFees0: bigint;
  claimableCuratorFees1: bigint;
  registeredVault: `0x${string}`;
}

export interface UserState {
  address?: `0x${string}`;
  chainId?: number;
  ethBalance: bigint;
  bal0: bigint;
  bal1: bigint;
  shares: bigint;
  allowanceVault0: bigint;
  allowanceVault1: bigint;
  allowanceRouter0: bigint;
  allowanceRouter1: bigint;
  permit2Allowance0: bigint;
  permit2Allowance1: bigint;
  posmAllowance0: bigint;
  posmAllowance1: bigint;
  posmPermit2Details0?: Permit2Details;
  posmPermit2Details1?: Permit2Details;
}

export interface ProtocolState {
  loading: boolean;
  rpcError: string | null;
  lastUpdatedBlock: bigint | null;
  lastUpdatedAt: number | null;
  pool: PoolState;
  vault: VaultState;
  hook: HookState;
  user: UserState;
  events: RecentEvent[];
}

export interface TxRunContext {
  publicClient: PublicClient;
  walletClient: WalletClient;
  account: `0x${string}`;
  setStep: (stepId: string, status: TxStepStatus, txHash?: `0x${string}`) => void;
}

export interface TxStepDefinition {
  id: string;
  label: string;
}

export interface TxFlowInput {
  label: string;
  steps?: TxStepDefinition[];
  run: (ctx: TxRunContext) => Promise<{ hash: `0x${string}`; blockNumber?: bigint } | `0x${string}`>;
}

export interface TxFlowState {
  txs: TxItem[];
  toasts: ToastItem[];
  isBusy: boolean;
  activeTxId: string | null;
  executeTx: (input: TxFlowInput) => Promise<boolean>;
  dismissToast: (id: string) => void;
  clearTxs: () => void;
}

export interface FeatureWorkspaceProps {
  state: ProtocolState;
  wallet: WalletState;
  txFlow: TxFlowState;
  refetch: () => Promise<void>;
  onNavigateTab?: (tab: RouteTab) => void;
}
