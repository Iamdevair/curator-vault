import { encodePacked, keccak256, pad, toHex } from 'viem';

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_HEX_CHAIN_ID = '0xaa36a7' as const;
export const MAINNET_CHAIN_ID = 1;
export const MAINNET_HEX_CHAIN_ID = '0x1' as const;

export const SEPOLIA_RPC_PATTERN = /ethereum-sepolia-rpc\.publicnode\.com/;
export const EXPLORER_BASE_URL = 'https://sepolia.etherscan.io';

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
export const DEAD_ADDRESS = '0x000000000000000000000000000000000000dEaD' as const;

export const TEST_ACCOUNTS = {
  USER: '0x1111111111111111111111111111111111111111',
  CURATOR: '0x2222222222222222222222222222222222222222',
  PENDING_CURATOR: '0x3333333333333333333333333333333333333333',
  OWNER: '0x4444444444444444444444444444444444444444',
  ZERO_ETH_USER: '0x5555555555555555555555555555555555555555',
  RECIPIENT: '0x6666666666666666666666666666666666666666',
} as const;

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
  multicall3: '0xca11bde05977b3631167028862be2a173976ca11',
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
export const POOLS_SLOT = 6n;

export const POOL_STATE_SLOT = keccak256(
  encodePacked(['bytes32', 'bytes32'], [POOL_ID, pad(toHex(POOLS_SLOT), { size: 32 })]),
);

export function encodeSlot0(
  sqrtPriceX96: bigint,
  tick: number,
  protocolFee = 0,
  lpFee = 3000,
): `0x${string}` {
  const mask160 = (1n << 160n) - 1n;
  const tickU24 = BigInt(tick < 0 ? tick + 0x1000000 : tick) & 0xffffffn;
  const protoU24 = BigInt(protocolFee) & 0xffffffn;
  const lpU24 = BigInt(lpFee) & 0xffffffn;
  const word =
    (sqrtPriceX96 & mask160) |
    (tickU24 << 160n) |
    (protoU24 << 184n) |
    (lpU24 << 208n);
  return pad(toHex(word), { size: 32 });
}

export function encodePositionInfo(
  poolId: `0x${string}`,
  tickLower: number,
  tickUpper: number,
  hasSubscriber = false,
): bigint {
  const prefix25 = BigInt(poolId) >> 56n;
  const lowerU24 = BigInt(tickLower < 0 ? tickLower + 0x1000000 : tickLower) & 0xffffffn;
  const upperU24 = BigInt(tickUpper < 0 ? tickUpper + 0x1000000 : tickUpper) & 0xffffffn;
  const subByte = hasSubscriber ? 1n : 0n;
  return (prefix25 << 56n) | (upperU24 << 32n) | (lowerU24 << 8n) | subByte;
}

export function shortAddr(addr: string, chars = 4): string {
  return `${addr.slice(0, 2 + chars)}…${addr.slice(-chars)}`;
}
