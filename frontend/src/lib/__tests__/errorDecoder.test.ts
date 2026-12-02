import { encodeErrorResult } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  CURATOR_HOOK_ABI,
  CURATOR_VAULT_ABI,
  PERMIT2_ABI,
  POOL_MANAGER_ABI,
  POSITION_MANAGER_ABI,
  V4_SWAP_ROUTER_ABI,
} from '../../contracts';
import { decodeContractError, decodeRevertHex } from '../errorDecoder';

describe('errorDecoder', () => {
  it('decodes CuratorVault custom errors from raw revert data', () => {
    const notCuratorHex = encodeErrorResult({
      abi: CURATOR_VAULT_ABI,
      errorName: 'NotCurator',
    });
    const decoded = decodeRevertHex(notCuratorHex);
    expect(decoded?.code).toBe('NotCurator');
    expect(decoded?.title).toMatch(/Curator/i);

    const slippageHex = encodeErrorResult({
      abi: CURATOR_VAULT_ABI,
      errorName: 'SlippageExceeded',
    });
    expect(decodeContractError({ data: slippageHex }).code).toBe('SlippageExceeded');

    const initLiqHex = encodeErrorResult({
      abi: CURATOR_VAULT_ABI,
      errorName: 'InsufficientInitialLiquidity',
    });
    expect(decodeContractError({ cause: { data: initLiqHex } }).code).toBe(
      'InsufficientInitialLiquidity',
    );
  });

  it('decodes CuratorHook, PositionManager, Permit2, and V4SwapRouter custom errors', () => {
    const feeTooHigh = encodeErrorResult({
      abi: CURATOR_HOOK_ABI,
      errorName: 'FeeTooHigh',
    });
    expect(decodeContractError({ data: feeTooHigh }).code).toBe('FeeTooHigh');

    const posmDeadline = encodeErrorResult({
      abi: POSITION_MANAGER_ABI,
      errorName: 'DeadlinePassed',
      args: [1700000000n],
    });
    expect(decodeContractError({ data: posmDeadline }).code).toBe('DeadlinePassed');

    const permit2Expired = encodeErrorResult({
      abi: PERMIT2_ABI,
      errorName: 'AllowanceExpired',
      args: [1700000000n],
    });
    expect(decodeContractError({ data: permit2Expired }).code).toBe('AllowanceExpired');

    const swapTooLittle = encodeErrorResult({
      abi: V4_SWAP_ROUTER_ABI,
      errorName: 'V4TooLittleReceived',
      args: [10n ** 18n, 9n * 10n ** 17n],
    });
    const decodedSwap = decodeContractError({ data: swapTooLittle });
    expect(decodedSwap.code).toBe('V4TooLittleReceived');
    expect(decodedSwap.message).toContain('0.9');
  });

  it('recursively unwraps PoolManager ERC-7751 WrappedError inner hook reverts', () => {
    const innerHookErr = encodeErrorResult({
      abi: CURATOR_HOOK_ABI,
      errorName: 'MultipleVaultPositionsNotSupported',
    });
    const wrappedHex = encodeErrorResult({
      abi: POOL_MANAGER_ABI,
      errorName: 'WrappedError',
      args: [
        '0x38ef41c8D29E5ac7CE82BFe0FD68f8d624c88544',
        '0x01020304',
        innerHookErr,
        '0x',
      ],
    });
    const decoded = decodeContractError({ data: wrappedHex });
    expect(decoded.code).toBe('MultipleVaultPositionsNotSupported');
    expect(decoded.title).toContain('Hook Reverted');
    expect(decoded.message).toMatch(/one active tick range/i);
  });

  it('decodes OpenZeppelin ERC20InsufficientAllowance and OwnableUnauthorizedAccount', () => {
    const allowanceHex = encodeErrorResult({
      abi: CURATOR_VAULT_ABI,
      errorName: 'ERC20InsufficientAllowance',
      args: ['0x260489AfE003051b366a4AE2783b216E341165A3', 0n, 10n ** 18n],
    });
    const decodedAllow = decodeContractError({ data: allowanceHex });
    expect(decodedAllow.code).toBe('ERC20InsufficientAllowance');
    expect(decodedAllow.recovery).toMatch(/Approve/i);

    const ownableHex = encodeErrorResult({
      abi: CURATOR_VAULT_ABI,
      errorName: 'OwnableUnauthorizedAccount',
      args: ['0x1111111111111111111111111111111111111111'],
    });
    const decodedOwn = decodeContractError({ data: ownableHex });
    expect(decodedOwn.code).toBe('OwnableUnauthorizedAccount');
    expect(decodedOwn.message).toContain('0x1111…1111');
  });

  it('decodes Solmate Panic(0x11), string reverts, and EIP-1193 wallet codes', () => {
    // Panic(0x11) selector 0x4e487b71 + uint256(0x11)
    const panic11 =
      '0x4e487b710000000000000000000000000000000000000000000000000000000000000011' as const;
    const decodedPanic = decodeContractError({ data: panic11 });
    expect(decodedPanic.code).toBe('Panic(0x11)');
    expect(decodedPanic.message).toMatch(/underflowed|balance|allowance/i);

    expect(decodeContractError('NOT_MINTED').code).toBe('NOT_MINTED');
    expect(decodeContractError('PERMIT_DEADLINE_EXPIRED').code).toBe('PERMIT_DEADLINE_EXPIRED');

    const rejected = decodeContractError({ code: 4001, message: 'User rejected the request.' });
    expect(rejected.code).toBe('4001');
    expect(rejected.title).toMatch(/Cancelled/i);

    const pending = decodeContractError({ code: -32002 });
    expect(pending.code).toBe('-32002');
  });
});
