// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "@openzeppelin/uniswap-hooks/src/base/BaseHook.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

/// @title CuratorHook
/// @notice Uniswap v4 hook for CuratorVault (UHI11 Active Management and Curation).
///         Public LPs may provide liquidity freely alongside the registered CuratorVault.
///         When swaps occur while the CuratorVault has active liquidity in-range,
///         the hook collects a capped fee in the unspecified swap currency and splits it
///         between the pool's curator and vault depositors.
contract CuratorHook is BaseHook, Ownable, ReentrancyGuard, IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    /// @notice Basis points denominator (100% = 10_000).
    uint16 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Hard ceiling on the swap hook fee (100 bps = 1.00%).
    uint16 public constant MAX_HOOK_FEE_BPS = 100;

    /// @notice Per-pool configuration and tracked vault position state.
    struct PoolConfig {
        address vault;
        address curator;
        uint16 hookFeeBps;
        uint16 curatorShareBps;
        int24 vaultTickLower;
        int24 vaultTickUpper;
        uint128 vaultLiquidity;
    }

    struct ClaimCallbackData {
        Currency currency;
        address recipient;
        uint256 amount;
    }

    /// @notice Configuration and tracked vault liquidity state per pool.
    mapping(PoolId => PoolConfig) public poolConfigs;

    /// @notice Accrued ERC-6909 fee claims withdrawable by each pool's curator.
    mapping(PoolId => mapping(Currency => uint256)) public claimableCuratorFees;

    /// @notice Accrued ERC-6909 fee claims withdrawable by each pool's CuratorVault.
    mapping(PoolId => mapping(Currency => uint256)) public claimableVaultFees;

    event VaultRegistered(
        PoolId indexed poolId,
        address indexed vault,
        address indexed curator,
        uint16 hookFeeBps,
        uint16 curatorShareBps
    );
    event FeeConfigUpdated(PoolId indexed poolId, uint16 hookFeeBps, uint16 curatorShareBps);
    event CuratorUpdated(PoolId indexed poolId, address indexed oldCurator, address indexed newCurator);
    event VaultPositionUpdated(PoolId indexed poolId, int24 tickLower, int24 tickUpper, uint128 liquidity);
    event PerformanceFeeCollected(
        PoolId indexed poolId, Currency indexed currency, uint256 curatorFee, uint256 vaultFee
    );
    event CuratorFeesClaimed(
        PoolId indexed poolId, Currency indexed currency, address indexed recipient, uint256 amount
    );
    event VaultFeesClaimed(
        PoolId indexed poolId, Currency indexed currency, address indexed recipient, uint256 amount
    );

    error ZeroAddress();
    error InvalidPoolHook();
    error VaultAlreadyRegistered();
    error VaultNotRegistered();
    error FeeTooHigh();
    error InvalidShareBps();
    error Unauthorized();
    error MultipleVaultPositionsNotSupported();
    error FeeAmountOverflow();

    constructor(IPoolManager _poolManager, address initialOwner)
        BaseHook(_poolManager)
        Ownable(initialOwner)
    {}

    /// @notice Declares minimal required permissions:
    ///         - afterAddLiquidity / afterRemoveLiquidity: track vault range & liquidity without blocking public LPs
    ///         - afterSwap / afterSwapReturnDelta: collect performance-gated fee when vault is in-range
    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: true,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: true,
            beforeSwap: false,
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: true,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    /// @notice Registers the CuratorVault and curator for a pool using this hook.
    /// @dev Vault binding is immutable per PoolId once registered.
    function registerVault(
        PoolKey calldata key,
        address vault,
        address curator,
        uint16 hookFeeBps,
        uint16 curatorShareBps
    ) external onlyOwner {
        if (address(key.hooks) != address(this)) revert InvalidPoolHook();
        if (vault == address(0) || curator == address(0)) revert ZeroAddress();
        if (hookFeeBps > MAX_HOOK_FEE_BPS) revert FeeTooHigh();
        if (curatorShareBps > BPS_DENOMINATOR) revert InvalidShareBps();

        PoolId poolId = key.toId();
        PoolConfig storage config = poolConfigs[poolId];
        if (config.vault != address(0)) revert VaultAlreadyRegistered();

        config.vault = vault;
        config.curator = curator;
        config.hookFeeBps = hookFeeBps;
        config.curatorShareBps = curatorShareBps;

        emit VaultRegistered(poolId, vault, curator, hookFeeBps, curatorShareBps);
    }

    /// @notice Updates bounded fee configuration for a registered pool.
    function setFeeConfig(PoolId poolId, uint16 hookFeeBps, uint16 curatorShareBps) external onlyOwner {
        PoolConfig storage config = poolConfigs[poolId];
        if (config.vault == address(0)) revert VaultNotRegistered();
        if (hookFeeBps > MAX_HOOK_FEE_BPS) revert FeeTooHigh();
        if (curatorShareBps > BPS_DENOMINATOR) revert InvalidShareBps();

        config.hookFeeBps = hookFeeBps;
        config.curatorShareBps = curatorShareBps;

        emit FeeConfigUpdated(poolId, hookFeeBps, curatorShareBps);
    }

    /// @notice Syncs the curator address for a registered pool.
    /// @dev Callable by the hook owner or the pool's registered CuratorVault.
    function setCurator(PoolId poolId, address newCurator) external {
        if (newCurator == address(0)) revert ZeroAddress();
        PoolConfig storage config = poolConfigs[poolId];
        if (config.vault == address(0)) revert VaultNotRegistered();
        if (msg.sender != config.vault && msg.sender != owner()) revert Unauthorized();

        address oldCurator = config.curator;
        config.curator = newCurator;

        emit CuratorUpdated(poolId, oldCurator, newCurator);
    }

    /// @notice Claims accrued curator performance fees as underlying tokens (pull payment).
    function claimCuratorFees(PoolId poolId, Currency currency, address recipient)
        external
        nonReentrant
        returns (uint256 amount)
    {
        if (recipient == address(0)) revert ZeroAddress();
        PoolConfig storage config = poolConfigs[poolId];
        if (msg.sender != config.curator) revert Unauthorized();

        amount = claimableCuratorFees[poolId][currency];
        if (amount == 0) return 0;

        claimableCuratorFees[poolId][currency] = 0;
        poolManager.unlock(abi.encode(ClaimCallbackData({currency: currency, recipient: recipient, amount: amount})));

        emit CuratorFeesClaimed(poolId, currency, recipient, amount);
    }

    /// @notice Claims accrued vault yield fees as underlying tokens for the registered CuratorVault.
    function claimVaultFees(PoolId poolId, Currency currency, address recipient)
        external
        nonReentrant
        returns (uint256 amount)
    {
        if (recipient == address(0)) revert ZeroAddress();
        PoolConfig storage config = poolConfigs[poolId];
        if (msg.sender != config.vault) revert Unauthorized();

        amount = claimableVaultFees[poolId][currency];
        if (amount == 0) return 0;

        claimableVaultFees[poolId][currency] = 0;
        poolManager.unlock(abi.encode(ClaimCallbackData({currency: currency, recipient: recipient, amount: amount})));

        emit VaultFeesClaimed(poolId, currency, recipient, amount);
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata data) external onlyPoolManager returns (bytes memory) {
        ClaimCallbackData memory claim = abi.decode(data, (ClaimCallbackData));
        // Burn hook ERC-6909 claims (+delta) and transfer underlying currency to recipient (-delta).
        poolManager.burn(address(this), claim.currency.toId(), claim.amount);
        poolManager.take(claim.currency, claim.recipient, claim.amount);
        return "";
    }

    /// @notice Returns whether the registered vault currently has active liquidity in-range.
    function isVaultInRange(PoolId poolId) public view returns (bool) {
        PoolConfig storage config = poolConfigs[poolId];
        if (config.vaultLiquidity == 0) return false;
        (, int24 currentTick,,) = poolManager.getSlot0(poolId);
        return config.vaultTickLower <= currentTick && currentTick < config.vaultTickUpper;
    }

    function _afterAddLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata params,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) internal override returns (bytes4, BalanceDelta) {
        PoolId poolId = key.toId();
        PoolConfig storage config = poolConfigs[poolId];

        if (sender == config.vault && params.liquidityDelta > 0) {
            if (
                config.vaultLiquidity > 0
                    && (config.vaultTickLower != params.tickLower || config.vaultTickUpper != params.tickUpper)
            ) {
                revert MultipleVaultPositionsNotSupported();
            }
            config.vaultTickLower = params.tickLower;
            config.vaultTickUpper = params.tickUpper;
            config.vaultLiquidity += uint128(uint256(params.liquidityDelta));

            emit VaultPositionUpdated(poolId, config.vaultTickLower, config.vaultTickUpper, config.vaultLiquidity);
        }

        return (this.afterAddLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    function _afterRemoveLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata params,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) internal override returns (bytes4, BalanceDelta) {
        PoolId poolId = key.toId();
        PoolConfig storage config = poolConfigs[poolId];

        if (sender == config.vault && params.liquidityDelta < 0) {
            uint128 removed = uint128(uint256(-params.liquidityDelta));
            config.vaultLiquidity = removed >= config.vaultLiquidity ? 0 : config.vaultLiquidity - removed;

            emit VaultPositionUpdated(poolId, config.vaultTickLower, config.vaultTickUpper, config.vaultLiquidity);
        }

        return (this.afterRemoveLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    function _afterSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata
    ) internal override returns (bytes4, int128) {
        PoolId poolId = key.toId();
        PoolConfig storage config = poolConfigs[poolId];

        if (config.vault == address(0) || config.hookFeeBps == 0 || config.vaultLiquidity == 0) {
            return (this.afterSwap.selector, 0);
        }

        (, int24 currentTick,,) = poolManager.getSlot0(poolId);
        if (currentTick < config.vaultTickLower || currentTick >= config.vaultTickUpper) {
            return (this.afterSwap.selector, 0);
        }

        (Currency unspecified, int128 unspecifiedAmount) = (params.amountSpecified < 0 == params.zeroForOne)
            ? (key.currency1, delta.amount1())
            : (key.currency0, delta.amount0());

        int256 signedAmount = int256(unspecifiedAmount);
        uint256 absUnspecified = uint256(signedAmount < 0 ? -signedAmount : signedAmount);

        uint256 feeAmount = FullMath.mulDiv(absUnspecified, config.hookFeeBps, BPS_DENOMINATOR);
        if (feeAmount == 0) {
            return (this.afterSwap.selector, 0);
        }
        if (feeAmount > uint256(uint128(type(int128).max))) {
            revert FeeAmountOverflow();
        }

        // Mint ERC-6909 claims to this hook (-delta), balanced by returning +int128(feeAmount).
        poolManager.mint(address(this), unspecified.toId(), feeAmount);

        uint256 curatorCut = FullMath.mulDiv(feeAmount, config.curatorShareBps, BPS_DENOMINATOR);
        uint256 vaultCut = feeAmount - curatorCut;

        if (curatorCut > 0) {
            claimableCuratorFees[poolId][unspecified] += curatorCut;
        }
        if (vaultCut > 0) {
            claimableVaultFees[poolId][unspecified] += vaultCut;
        }

        emit PerformanceFeeCollected(poolId, unspecified, curatorCut, vaultCut);

        return (this.afterSwap.selector, int128(int256(feeAmount)));
    }
}
