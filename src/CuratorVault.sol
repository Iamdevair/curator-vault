// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";

import {CuratorHook} from "./CuratorHook.sol";

/// @title CuratorVault
/// @notice Share-issuing vault that lets depositors pool liquidity in a Uniswap v4 pool
///         actively managed by a designated curator. Users may deposit and withdraw at any time
///         without curator approval, while the curator manages tick ranges and compounds yield.
contract CuratorVault is ERC20, Ownable, ReentrancyGuard, IUnlockCallback {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    enum CallbackAction {
        Deposit,
        Withdraw,
        InitializePosition,
        Rebalance,
        Compound
    }

    struct CallbackData {
        CallbackAction action;
        address actor;
        address receiver;
        uint256 param0;
        uint256 param1;
        uint256 param2;
        uint256 param3;
        int24 tickLower;
        int24 tickUpper;
    }

    /// @notice Shares permanently locked on the first deposit to prevent inflation attacks.
    uint256 public constant MINIMUM_LIQUIDITY = 1_000;

    /// @notice Burn sink address receiving MINIMUM_LIQUIDITY on initial mint.
    address public constant DEAD_ADDRESS = address(0x000000000000000000000000000000000000dEaD);

    IPoolManager public immutable poolManager;
    CuratorHook public immutable curatorHook;
    PoolId public immutable poolId;
    IERC20 public immutable token0;
    IERC20 public immutable token1;

    PoolKey internal _poolKey;

    address public curator;
    address public pendingCurator;

    int24 public tickLower;
    int24 public tickUpper;
    uint128 public activeLiquidity;

    event Deposited(
        address indexed sender,
        address indexed receiver,
        uint256 shares,
        uint256 amount0Used,
        uint256 amount1Used
    );
    event Withdrawn(
        address indexed sender,
        address indexed receiver,
        uint256 shares,
        uint256 amount0Out,
        uint256 amount1Out
    );
    event PositionInitialized(int24 tickLower, int24 tickUpper, uint128 liquidity);
    event Rebalanced(
        int24 oldTickLower,
        int24 oldTickUpper,
        int24 newTickLower,
        int24 newTickUpper,
        uint128 newLiquidity
    );
    event Compounded(uint128 addedLiquidity, uint128 totalLiquidity);
    event CuratorProposed(address indexed currentCurator, address indexed pendingCurator);
    event CuratorUpdated(address indexed oldCurator, address indexed newCurator);

    error ZeroAddress();
    error NativeCurrencyNotSupported();
    error InvalidPoolKey();
    error NotPoolManager();
    error NotCurator();
    error NotPendingCurator();
    error InvalidTickRange();
    error PositionAlreadyInitialized();
    error ZeroAmount();
    error ZeroShares();
    error InsufficientShares();
    error InsufficientInitialLiquidity();
    error SlippageExceeded();
    error FeeOnTransferNotSupported();

    modifier onlyCurator() {
        if (msg.sender != curator) revert NotCurator();
        _;
    }

    constructor(
        IPoolManager _poolManager,
        CuratorHook _curatorHook,
        PoolKey memory key,
        address _curator,
        address _owner,
        string memory _name,
        string memory _symbol
    ) ERC20(_name, _symbol) Ownable(_owner) {
        if (address(_poolManager) == address(0) || address(_curatorHook) == address(0) || _curator == address(0)) {
            revert ZeroAddress();
        }
        if (key.currency0.isAddressZero() || key.currency1.isAddressZero()) {
            revert NativeCurrencyNotSupported();
        }
        if (
            address(key.hooks) != address(_curatorHook)
                || Currency.unwrap(key.currency0) >= Currency.unwrap(key.currency1)
        ) {
            revert InvalidPoolKey();
        }

        poolManager = _poolManager;
        curatorHook = _curatorHook;
        _poolKey = key;
        poolId = key.toId();
        token0 = IERC20(Currency.unwrap(key.currency0));
        token1 = IERC20(Currency.unwrap(key.currency1));
        curator = _curator;

        emit CuratorUpdated(address(0), _curator);
    }

    /// @notice Returns the immutable PoolKey bound to this vault.
    function poolKey() external view returns (PoolKey memory) {
        return _poolKey;
    }

    /// @notice Deposits token0 and token1 proportionally and mints vault shares to `receiver`.
    function deposit(
        uint256 amount0Desired,
        uint256 amount1Desired,
        uint256 amount0Min,
        uint256 amount1Min,
        address receiver
    ) external nonReentrant returns (uint256 shares, uint256 amount0Used, uint256 amount1Used) {
        if (receiver == address(0)) revert ZeroAddress();
        if (amount0Desired == 0 && amount1Desired == 0) revert ZeroAmount();

        _claimPendingHookFees();

        uint256 supply = totalSupply();
        if (supply == 0) {
            if (amount0Desired == 0 || amount1Desired == 0) revert ZeroAmount();
            if (amount0Desired < amount0Min || amount1Desired < amount1Min) revert SlippageExceeded();

            shares = _initialShares(amount0Desired, amount1Desired);
            if (shares <= MINIMUM_LIQUIDITY) revert InsufficientInitialLiquidity();

            _pullExactToken(token0, msg.sender, amount0Desired);
            _pullExactToken(token1, msg.sender, amount1Desired);

            uint256 userShares = shares - MINIMUM_LIQUIDITY;
            _mint(DEAD_ADDRESS, MINIMUM_LIQUIDITY);
            _mint(receiver, userShares);

            emit Deposited(msg.sender, receiver, userShares, amount0Desired, amount1Desired);
            return (userShares, amount0Desired, amount1Desired);
        }

        if (activeLiquidity == 0) {
            uint256 idle0 = token0.balanceOf(address(this));
            uint256 idle1 = token1.balanceOf(address(this));
            shares = _computeProportionalShares(amount0Desired, amount1Desired, idle0, idle1, supply);
            if (shares == 0) revert ZeroShares();

            amount0Used = Math.mulDiv(shares, idle0, supply, Math.Rounding.Ceil);
            amount1Used = Math.mulDiv(shares, idle1, supply, Math.Rounding.Ceil);
            if (
                amount0Used > amount0Desired || amount1Used > amount1Desired || amount0Used < amount0Min
                    || amount1Used < amount1Min
            ) {
                revert SlippageExceeded();
            }

            _pullExactToken(token0, msg.sender, amount0Used);
            _pullExactToken(token1, msg.sender, amount1Used);
            _mint(receiver, shares);

            emit Deposited(msg.sender, receiver, shares, amount0Used, amount1Used);
            return (shares, amount0Used, amount1Used);
        }

        bytes memory result = poolManager.unlock(
            abi.encode(
                CallbackData({
                    action: CallbackAction.Deposit,
                    actor: msg.sender,
                    receiver: receiver,
                    param0: amount0Desired,
                    param1: amount1Desired,
                    param2: amount0Min,
                    param3: amount1Min,
                    tickLower: tickLower,
                    tickUpper: tickUpper
                })
            )
        );
        (shares, amount0Used, amount1Used) = abi.decode(result, (uint256, uint256, uint256));
        emit Deposited(msg.sender, receiver, shares, amount0Used, amount1Used);
    }

    /// @notice Burns `shares` and withdraws pro-rata liquidity and idle tokens to `receiver`.
    /// @dev Always permissionless for shareholders regardless of curator state.
    function withdraw(uint256 shares, uint256 amount0Min, uint256 amount1Min, address receiver)
        external
        nonReentrant
        returns (uint256 amount0Out, uint256 amount1Out)
    {
        if (receiver == address(0)) revert ZeroAddress();
        if (shares == 0) revert ZeroShares();
        if (shares > balanceOf(msg.sender)) revert InsufficientShares();

        _claimPendingHookFees();

        uint256 supply = totalSupply();
        _burn(msg.sender, shares);

        if (activeLiquidity > 0) {
            bytes memory result = poolManager.unlock(
                abi.encode(
                    CallbackData({
                        action: CallbackAction.Withdraw,
                        actor: msg.sender,
                        receiver: receiver,
                        param0: shares,
                        param1: supply,
                        param2: amount0Min,
                        param3: amount1Min,
                        tickLower: tickLower,
                        tickUpper: tickUpper
                    })
                )
            );
            (amount0Out, amount1Out) = abi.decode(result, (uint256, uint256));
        } else {
            amount0Out = Math.mulDiv(shares, token0.balanceOf(address(this)), supply);
            amount1Out = Math.mulDiv(shares, token1.balanceOf(address(this)), supply);
            if (amount0Out < amount0Min || amount1Out < amount1Min) revert SlippageExceeded();
            if (amount0Out > 0) token0.safeTransfer(receiver, amount0Out);
            if (amount1Out > 0) token1.safeTransfer(receiver, amount1Out);
        }

        emit Withdrawn(msg.sender, receiver, shares, amount0Out, amount1Out);
    }

    /// @notice Deploys initial idle vault balances into the first concentrated liquidity position.
    function initializePosition(int24 newTickLower, int24 newTickUpper)
        external
        onlyCurator
        nonReentrant
        returns (uint128 newLiquidity)
    {
        if (activeLiquidity > 0) revert PositionAlreadyInitialized();
        _validateTicks(newTickLower, newTickUpper);
        _claimPendingHookFees();

        bytes memory result = poolManager.unlock(
            abi.encode(
                CallbackData({
                    action: CallbackAction.InitializePosition,
                    actor: msg.sender,
                    receiver: address(this),
                    param0: 0,
                    param1: 0,
                    param2: 0,
                    param3: 0,
                    tickLower: newTickLower,
                    tickUpper: newTickUpper
                })
            )
        );
        newLiquidity = abi.decode(result, (uint128));
        emit PositionInitialized(newTickLower, newTickUpper, newLiquidity);
    }

    /// @notice Exits the active position (collecting LP fees) and deploys into a new tick range.
    function rebalance(int24 newTickLower, int24 newTickUpper)
        external
        onlyCurator
        nonReentrant
        returns (uint128 newLiquidity)
    {
        _validateTicks(newTickLower, newTickUpper);
        _claimPendingHookFees();

        int24 oldTickLower = tickLower;
        int24 oldTickUpper = tickUpper;

        bytes memory result = poolManager.unlock(
            abi.encode(
                CallbackData({
                    action: CallbackAction.Rebalance,
                    actor: msg.sender,
                    receiver: address(this),
                    param0: 0,
                    param1: 0,
                    param2: 0,
                    param3: 0,
                    tickLower: newTickLower,
                    tickUpper: newTickUpper
                })
            )
        );
        newLiquidity = abi.decode(result, (uint128));
        emit Rebalanced(oldTickLower, oldTickUpper, newTickLower, newTickUpper, newLiquidity);
    }

    /// @notice Collects accrued Uniswap v4 LP fees and hook vault fees and adds liquidity back.
    function compound() external onlyCurator nonReentrant returns (uint128 addedLiquidity) {
        _claimPendingHookFees();

        bytes memory result = poolManager.unlock(
            abi.encode(
                CallbackData({
                    action: CallbackAction.Compound,
                    actor: msg.sender,
                    receiver: address(this),
                    param0: 0,
                    param1: 0,
                    param2: 0,
                    param3: 0,
                    tickLower: tickLower,
                    tickUpper: tickUpper
                })
            )
        );
        addedLiquidity = abi.decode(result, (uint128));
        emit Compounded(addedLiquidity, activeLiquidity);
    }

    /// @notice Begins a two-step curator transfer.
    function proposeCurator(address newCurator) external onlyCurator {
        if (newCurator == address(0)) revert ZeroAddress();
        pendingCurator = newCurator;
        emit CuratorProposed(curator, newCurator);
    }

    /// @notice Accepts a pending curator transfer and syncs CuratorHook if registered.
    function acceptCurator() external {
        if (msg.sender != pendingCurator) revert NotPendingCurator();
        _setCurator(pendingCurator);
    }

    /// @notice Emergency owner override to replace an unresponsive or compromised curator.
    function overrideCurator(address newCurator) external onlyOwner {
        if (newCurator == address(0)) revert ZeroAddress();
        _setCurator(newCurator);
    }

    /// @notice Estimates total underlying token0 and token1 held across the active position and idle balances.
    function totalAssets() external view returns (uint256 total0, uint256 total1) {
        total0 = token0.balanceOf(address(this));
        total1 = token1.balanceOf(address(this));

        if (activeLiquidity > 0) {
            (uint160 sqrtPriceX96,,,) = poolManager.getSlot0(poolId);
            (uint256 pos0, uint256 pos1) = _getAmountsForPosition(sqrtPriceX96, tickLower, tickUpper, activeLiquidity, false);
            total0 += pos0;
            total1 += pos1;
        }
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata rawData) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        CallbackData memory cb = abi.decode(rawData, (CallbackData));

        if (cb.action == CallbackAction.Deposit) {
            return _handleDepositCallback(cb);
        }
        if (cb.action == CallbackAction.Withdraw) {
            return _handleWithdrawCallback(cb);
        }
        if (cb.action == CallbackAction.InitializePosition) {
            uint128 newLiq = _deployIdleIntoRange(cb.tickLower, cb.tickUpper);
            if (newLiq == 0) revert ZeroAmount();
            tickLower = cb.tickLower;
            tickUpper = cb.tickUpper;
            activeLiquidity = newLiq;
            return abi.encode(newLiq);
        }
        if (cb.action == CallbackAction.Rebalance) {
            return _handleRebalanceCallback(cb.tickLower, cb.tickUpper);
        }
        return _handleCompoundCallback();
    }

    struct DepositPlan {
        uint128 liquidityDelta;
        uint256 shares;
        uint256 idleNeeded0;
        uint256 idleNeeded1;
    }

    function _computeDepositPlan(uint256 amount0Desired, uint256 amount1Desired)
        internal
        view
        returns (DepositPlan memory plan)
    {
        uint256 supply = totalSupply();
        uint256 idle0 = token0.balanceOf(address(this));
        uint256 idle1 = token1.balanceOf(address(this));
        (uint160 sqrtPriceX96,,,) = poolManager.getSlot0(poolId);
        (uint256 pos0, uint256 pos1) = _getAmountsForPosition(sqrtPriceX96, tickLower, tickUpper, activeLiquidity, true);

        uint256 rawShares = _computeProportionalShares(amount0Desired, amount1Desired, pos0 + idle0, pos1 + idle1, supply);
        plan.liquidityDelta = uint128(Math.mulDiv(rawShares, activeLiquidity, supply));
        if (plan.liquidityDelta == 0) revert ZeroShares();

        plan.shares = Math.mulDiv(plan.liquidityDelta, supply, activeLiquidity);
        if (plan.shares == 0) revert ZeroShares();

        plan.idleNeeded0 = Math.mulDiv(idle0, plan.liquidityDelta, activeLiquidity, Math.Rounding.Ceil);
        plan.idleNeeded1 = Math.mulDiv(idle1, plan.liquidityDelta, activeLiquidity, Math.Rounding.Ceil);
    }

    function _handleDepositCallback(CallbackData memory cb) internal returns (bytes memory) {
        // Crystallize accrued LP fees before reading idle balances for share pricing.
        (BalanceDelta pokeDelta,) = poolManager.modifyLiquidity(
            _poolKey, ModifyLiquidityParams(tickLower, tickUpper, 0, bytes32(0)), ""
        );
        _applyDelta(pokeDelta);

        DepositPlan memory plan = _computeDepositPlan(cb.param0, cb.param1);

        (BalanceDelta addDelta,) = poolManager.modifyLiquidity(
            _poolKey, ModifyLiquidityParams(tickLower, tickUpper, int256(uint256(plan.liquidityDelta)), bytes32(0)), ""
        );

        uint256 amount0Used = (addDelta.amount0() < 0 ? uint256(uint128(-addDelta.amount0())) : 0) + plan.idleNeeded0;
        uint256 amount1Used = (addDelta.amount1() < 0 ? uint256(uint128(-addDelta.amount1())) : 0) + plan.idleNeeded1;

        if (amount0Used > cb.param0 || amount1Used > cb.param1 || amount0Used < cb.param2 || amount1Used < cb.param3) {
            revert SlippageExceeded();
        }

        _pullExactToken(token0, cb.actor, amount0Used);
        _pullExactToken(token1, cb.actor, amount1Used);

        _applyDelta(addDelta);

        activeLiquidity += plan.liquidityDelta;
        _mint(cb.receiver, plan.shares);

        return abi.encode(plan.shares, amount0Used, amount1Used);
    }

    function _handleWithdrawCallback(CallbackData memory cb) internal returns (bytes memory) {
        uint256 shares = cb.param0;
        uint256 supply = cb.param1;

        uint128 liquidityToRemove = uint128(Math.mulDiv(shares, activeLiquidity, supply));
        uint256 principal0;
        uint256 principal1;

        if (liquidityToRemove > 0) {
            (BalanceDelta callerDelta, BalanceDelta feesAccrued) = poolManager.modifyLiquidity(
                _poolKey,
                ModifyLiquidityParams(tickLower, tickUpper, -int256(uint256(liquidityToRemove)), bytes32(0)),
                ""
            );
            _applyDelta(callerDelta);
            activeLiquidity -= liquidityToRemove;

            int256 p0 = int256(callerDelta.amount0()) - int256(feesAccrued.amount0());
            int256 p1 = int256(callerDelta.amount1()) - int256(feesAccrued.amount1());
            principal0 = p0 > 0 ? uint256(p0) : 0;
            principal1 = p1 > 0 ? uint256(p1) : 0;
        }

        uint256 idlePool0 = token0.balanceOf(address(this)) - principal0;
        uint256 idlePool1 = token1.balanceOf(address(this)) - principal1;

        uint256 amount0Out = principal0 + Math.mulDiv(shares, idlePool0, supply);
        uint256 amount1Out = principal1 + Math.mulDiv(shares, idlePool1, supply);

        if (amount0Out < cb.param2 || amount1Out < cb.param3) revert SlippageExceeded();

        if (amount0Out > 0) token0.safeTransfer(cb.receiver, amount0Out);
        if (amount1Out > 0) token1.safeTransfer(cb.receiver, amount1Out);

        return abi.encode(amount0Out, amount1Out);
    }

    function _handleRebalanceCallback(int24 newTickLower, int24 newTickUpper) internal returns (bytes memory) {
        if (activeLiquidity > 0) {
            (BalanceDelta removeDelta,) = poolManager.modifyLiquidity(
                _poolKey,
                ModifyLiquidityParams(tickLower, tickUpper, -int256(uint256(activeLiquidity)), bytes32(0)),
                ""
            );
            _applyDelta(removeDelta);
            activeLiquidity = 0;
        }

        uint128 newLiq = _deployIdleIntoRange(newTickLower, newTickUpper);
        tickLower = newTickLower;
        tickUpper = newTickUpper;
        activeLiquidity = newLiq;

        return abi.encode(newLiq);
    }

    function _handleCompoundCallback() internal returns (bytes memory) {
        if (activeLiquidity > 0) {
            (BalanceDelta pokeDelta,) = poolManager.modifyLiquidity(
                _poolKey, ModifyLiquidityParams(tickLower, tickUpper, 0, bytes32(0)), ""
            );
            _applyDelta(pokeDelta);
        }

        uint128 addedLiq = _deployIdleIntoRange(tickLower, tickUpper);
        activeLiquidity += addedLiq;

        return abi.encode(addedLiq);
    }

    function _deployIdleIntoRange(int24 targetLower, int24 targetUpper) internal returns (uint128 addedLiq) {
        uint256 idle0 = token0.balanceOf(address(this));
        uint256 idle1 = token1.balanceOf(address(this));
        if (idle0 == 0 && idle1 == 0) return 0;

        (uint160 sqrtPriceX96,,,) = poolManager.getSlot0(poolId);
        uint160 sqrtLower = TickMath.getSqrtPriceAtTick(targetLower);
        uint160 sqrtUpper = TickMath.getSqrtPriceAtTick(targetUpper);

        addedLiq = LiquidityAmounts.getLiquidityForAmounts(sqrtPriceX96, sqrtLower, sqrtUpper, idle0, idle1);
        if (addedLiq == 0) return 0;

        (BalanceDelta addDelta,) = poolManager.modifyLiquidity(
            _poolKey, ModifyLiquidityParams(targetLower, targetUpper, int256(uint256(addedLiq)), bytes32(0)), ""
        );
        _applyDelta(addDelta);
    }

    function _applyDelta(BalanceDelta delta) internal {
        int128 d0 = delta.amount0();
        if (d0 < 0) {
            _settleToken(_poolKey.currency0, token0, uint256(uint128(-d0)));
        } else if (d0 > 0) {
            poolManager.take(_poolKey.currency0, address(this), uint256(uint128(d0)));
        }

        int128 d1 = delta.amount1();
        if (d1 < 0) {
            _settleToken(_poolKey.currency1, token1, uint256(uint128(-d1)));
        } else if (d1 > 0) {
            poolManager.take(_poolKey.currency1, address(this), uint256(uint128(d1)));
        }
    }

    function _settleToken(Currency currency, IERC20 token, uint256 amount) internal {
        if (amount == 0) return;
        poolManager.sync(currency);
        token.safeTransfer(address(poolManager), amount);
        poolManager.settle();
    }

    function _pullExactToken(IERC20 token, address from, uint256 amount) internal {
        if (amount == 0) return;
        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(from, address(this), amount);
        if (token.balanceOf(address(this)) - beforeBal != amount) {
            revert FeeOnTransferNotSupported();
        }
    }

    function _claimPendingHookFees() internal {
        if (curatorHook.claimableVaultFees(poolId, _poolKey.currency0) > 0) {
            curatorHook.claimVaultFees(poolId, _poolKey.currency0, address(this));
        }
        if (curatorHook.claimableVaultFees(poolId, _poolKey.currency1) > 0) {
            curatorHook.claimVaultFees(poolId, _poolKey.currency1, address(this));
        }
    }

    function _setCurator(address newCurator) internal {
        address oldCurator = curator;
        curator = newCurator;
        pendingCurator = address(0);

        (address registeredVault,,,,,,) = curatorHook.poolConfigs(poolId);
        if (registeredVault == address(this)) {
            curatorHook.setCurator(poolId, newCurator);
        }

        emit CuratorUpdated(oldCurator, newCurator);
    }

    function _validateTicks(int24 _tickLower, int24 _tickUpper) internal view {
        int24 spacing = _poolKey.tickSpacing;
        if (
            _tickLower >= _tickUpper || _tickLower < TickMath.minUsableTick(spacing)
                || _tickUpper > TickMath.maxUsableTick(spacing) || _tickLower % spacing != 0
                || _tickUpper % spacing != 0
        ) {
            revert InvalidTickRange();
        }
    }

    function _computeProportionalShares(
        uint256 amount0Desired,
        uint256 amount1Desired,
        uint256 total0,
        uint256 total1,
        uint256 supply
    ) internal pure returns (uint256) {
        if (total0 > 0 && total1 > 0) {
            uint256 s0 = Math.mulDiv(amount0Desired, supply, total0);
            uint256 s1 = Math.mulDiv(amount1Desired, supply, total1);
            return Math.min(s0, s1);
        }
        if (total0 > 0) {
            return Math.mulDiv(amount0Desired, supply, total0);
        }
        return Math.mulDiv(amount1Desired, supply, total1);
    }

    function _initialShares(uint256 amount0, uint256 amount1) internal pure returns (uint256) {
        (bool ok, uint256 product) = Math.tryMul(amount0, amount1);
        if (ok) {
            return Math.sqrt(product);
        }
        return Math.sqrt(amount0) * Math.sqrt(amount1);
    }

    function _getAmountsForPosition(
        uint160 sqrtPriceX96,
        int24 _tickLower,
        int24 _tickUpper,
        uint128 liquidity,
        bool roundUp
    ) internal pure returns (uint256 amount0, uint256 amount1) {
        uint160 sqrtLower = TickMath.getSqrtPriceAtTick(_tickLower);
        uint160 sqrtUpper = TickMath.getSqrtPriceAtTick(_tickUpper);

        if (sqrtPriceX96 <= sqrtLower) {
            amount0 = SqrtPriceMath.getAmount0Delta(sqrtLower, sqrtUpper, liquidity, roundUp);
        } else if (sqrtPriceX96 < sqrtUpper) {
            amount0 = SqrtPriceMath.getAmount0Delta(sqrtPriceX96, sqrtUpper, liquidity, roundUp);
            amount1 = SqrtPriceMath.getAmount1Delta(sqrtLower, sqrtPriceX96, liquidity, roundUp);
        } else {
            amount1 = SqrtPriceMath.getAmount1Delta(sqrtLower, sqrtUpper, liquidity, roundUp);
        }
    }
}
