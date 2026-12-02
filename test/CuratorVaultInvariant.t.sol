// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {CurrencyLibrary, Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";

import {EasyPosm} from "./utils/libraries/EasyPosm.sol";
import {BaseTest} from "./utils/BaseTest.sol";
import {IUniswapV4Router04} from "hookmate/interfaces/router/IUniswapV4Router04.sol";
import {CuratorHook} from "../src/CuratorHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";

contract CuratorVaultHandler is Test {
    using EasyPosm for IPositionManager;
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPoolManager public immutable poolManager;
    IPositionManager public immutable positionManager;
    IUniswapV4Router04 public immutable swapRouter;
    CuratorHook public immutable hook;
    CuratorVault public immutable vault;
    PoolKey internal _poolKey;
    PoolId public immutable poolId;
    MockERC20 public immutable token0;
    MockERC20 public immutable token1;

    address public immutable curator;
    address[] public actors;
    uint256[] public publicLpTokenIds;

    constructor(
        IPoolManager _poolManager,
        IPositionManager _positionManager,
        IUniswapV4Router04 _swapRouter,
        CuratorHook _hook,
        CuratorVault _vault,
        PoolKey memory key,
        address _curator,
        address[] memory _actors
    ) {
        poolManager = _poolManager;
        positionManager = _positionManager;
        swapRouter = _swapRouter;
        hook = _hook;
        vault = _vault;
        _poolKey = key;
        poolId = key.toId();
        token0 = MockERC20(Currency.unwrap(key.currency0));
        token1 = MockERC20(Currency.unwrap(key.currency1));
        curator = _curator;
        actors = _actors;
    }

    function deposit(uint256 actorSeed, uint96 amount0Raw, uint96 amount1Raw) external {
        address actor = actors[actorSeed % actors.length];
        uint256 amount0 = bound(uint256(amount0Raw), 1 ether, 50 ether);
        uint256 amount1 = bound(uint256(amount1Raw), 1 ether, 50 ether);

        token0.mint(actor, amount0);
        token1.mint(actor, amount1);

        vm.prank(actor);
        try vault.deposit(amount0, amount1, 0, 0, actor) {} catch {}
    }

    function withdraw(uint256 actorSeed, uint16 fractionBps) external {
        address actor = actors[actorSeed % actors.length];
        uint256 bal = vault.balanceOf(actor);
        if (bal == 0) return;

        uint256 bps = bound(uint256(fractionBps), 1, 10_000);
        uint256 shares = (bal * bps) / 10_000;
        if (shares == 0) shares = bal;

        vm.prank(actor);
        vault.withdraw(shares, 0, 0, actor);
    }

    function swap(bool zeroForOne, uint96 amountInRaw) external {
        uint256 amountIn = bound(uint256(amountInRaw), 0.01 ether, 5 ether);
        MockERC20 inToken = zeroForOne ? token0 : token1;
        inToken.mint(address(this), amountIn);
        inToken.approve(address(swapRouter), amountIn);

        swapRouter.swapExactTokensForTokens({
            amountIn: amountIn,
            amountOutMin: 0,
            zeroForOne: zeroForOne,
            poolKey: _poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });
    }

    function rebalance(int8 stepOffsetRaw) external {
        if (vault.totalSupply() == 0) return;
        (, int24 currentTick,,) = poolManager.getSlot0(poolId);
        int24 spacing = _poolKey.tickSpacing;
        int24 aligned = (currentTick / spacing) * spacing;
        int24 offset = int24(int256(bound(int256(stepOffsetRaw), -5, 5))) * spacing;
        int24 lower = aligned - 10 * spacing + offset;
        int24 upper = aligned + 10 * spacing + offset;

        if (lower < TickMath.minUsableTick(spacing) || upper > TickMath.maxUsableTick(spacing) || lower >= upper) {
            return;
        }

        vm.prank(curator);
        vault.rebalance(lower, upper);
    }

    function compound() external {
        if (vault.activeLiquidity() == 0) return;
        vm.prank(curator);
        vault.compound();
    }

    function claimCuratorFees() external {
        vm.startPrank(curator);
        hook.claimCuratorFees(poolId, _poolKey.currency0, curator);
        hook.claimCuratorFees(poolId, _poolKey.currency1, curator);
        vm.stopPrank();
    }

    function sumUserBalances() external view returns (uint256 sum) {
        for (uint256 i = 0; i < actors.length; i++) {
            sum += vault.balanceOf(actors[i]);
        }
    }
}

contract CuratorVaultInvariantTest is BaseTest {
    using EasyPosm for IPositionManager;
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    address curator = makeAddr("curator");
    address[] actors;

    Currency currency0;
    Currency currency1;
    MockERC20 token0;
    MockERC20 token1;
    PoolKey poolKey;
    PoolId poolId;
    CuratorHook hook;
    CuratorVault vault;
    CuratorVaultHandler handler;

    function setUp() public {
        deployArtifactsAndLabel();
        (currency0, currency1) = deployCurrencyPair();
        token0 = MockERC20(Currency.unwrap(currency0));
        token1 = MockERC20(Currency.unwrap(currency1));

        address hookFlags = address(
            uint160(
                Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG | Hooks.AFTER_SWAP_FLAG
                    | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
            ) ^ (0x6666 << 144)
        );
        deployCodeTo("CuratorHook.sol:CuratorHook", abi.encode(poolManager, address(this)), hookFlags);
        hook = CuratorHook(hookFlags);

        poolKey = PoolKey(currency0, currency1, 3000, 60, IHooks(hook));
        poolId = poolKey.toId();
        poolManager.initialize(poolKey, Constants.SQRT_PRICE_1_1);

        // Seed wide public LP liquidity so swaps never starve when vault empties.
        (uint256 a0, uint256 a1) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(-6000),
            TickMath.getSqrtPriceAtTick(6000),
            500 ether
        );
        positionManager.mint(
            poolKey, -6000, 6000, 500 ether, a0 + 10, a1 + 10, address(this), block.timestamp + 1, Constants.ZERO_BYTES
        );

        vault = new CuratorVault(poolManager, hook, poolKey, curator, address(this), "Curator Vault LP", "cvLP");
        hook.registerVault(poolKey, address(vault), curator, 25, 5_000);

        actors.push(makeAddr("alice"));
        actors.push(makeAddr("bob"));
        actors.push(makeAddr("charlie"));

        for (uint256 i = 0; i < actors.length; i++) {
            vm.startPrank(actors[i]);
            token0.approve(address(vault), type(uint256).max);
            token1.approve(address(vault), type(uint256).max);
            vm.stopPrank();
        }

        // Seed initial vault deposit + active position so invariant runs start in an active state.
        token0.mint(actors[0], 50 ether);
        token1.mint(actors[0], 50 ether);
        vm.prank(actors[0]);
        vault.deposit(50 ether, 50 ether, 0, 0, actors[0]);
        vm.prank(curator);
        vault.initializePosition(-600, 600);

        handler = new CuratorVaultHandler(
            poolManager, positionManager, swapRouter, hook, vault, poolKey, curator, actors
        );

        bytes4[] memory selectors = new bytes4[](6);
        selectors[0] = CuratorVaultHandler.deposit.selector;
        selectors[1] = CuratorVaultHandler.withdraw.selector;
        selectors[2] = CuratorVaultHandler.swap.selector;
        selectors[3] = CuratorVaultHandler.rebalance.selector;
        selectors[4] = CuratorVaultHandler.compound.selector;
        selectors[5] = CuratorVaultHandler.claimCuratorFees.selector;

        targetContract(address(handler));
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function invariant_TotalSupplyEqualsSumOfBalances() public view {
        assertEq(vault.totalSupply(), vault.balanceOf(vault.DEAD_ADDRESS()) + handler.sumUserBalances());
    }

    function invariant_HookPositionSyncedWithVault() public view {
        (,,,, int24 hookLower, int24 hookUpper, uint128 hookLiq) = hook.poolConfigs(poolId);
        uint128 vaultLiq = vault.activeLiquidity();
        assertEq(hookLiq, vaultLiq);
        if (vaultLiq > 0) {
            assertEq(hookLower, vault.tickLower());
            assertEq(hookUpper, vault.tickUpper());
        }
    }

    function invariant_HookERC6909ExactBacking() public view {
        uint256 claims0 = poolManager.balanceOf(address(hook), currency0.toId());
        uint256 claims1 = poolManager.balanceOf(address(hook), currency1.toId());

        assertEq(claims0, hook.claimableCuratorFees(poolId, currency0) + hook.claimableVaultFees(poolId, currency0));
        assertEq(claims1, hook.claimableCuratorFees(poolId, currency1) + hook.claimableVaultFees(poolId, currency1));
    }

    function invariant_SolvencyAndFeeCap() public view {
        (,, uint16 feeBps, uint16 shareBps,,,) = hook.poolConfigs(poolId);
        assertLe(feeBps, hook.MAX_HOOK_FEE_BPS());
        assertLe(shareBps, hook.BPS_DENOMINATOR());

        (uint256 total0, uint256 total1) = vault.totalAssets();
        assertGe(total0, token0.balanceOf(address(vault)));
        assertGe(total1, token1.balanceOf(address(vault)));
    }
}
