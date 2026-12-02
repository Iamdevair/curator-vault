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
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";

import {EasyPosm} from "./utils/libraries/EasyPosm.sol";
import {BaseTest} from "./utils/BaseTest.sol";
import {CuratorHook} from "../src/CuratorHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";

contract FeeOnTransferMockERC20 is MockERC20 {
    constructor() MockERC20("Fee Token", "FEE", 18) {}

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        uint256 fee = amount / 100;
        super.transferFrom(from, address(0xdead), fee);
        return super.transferFrom(from, to, amount - fee);
    }
}

contract CuratorVaultTest is BaseTest {
    using EasyPosm for IPositionManager;
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;
    using StateLibrary for IPoolManager;

    uint16 constant HOOK_FEE_BPS = 20; // 0.20%
    uint16 constant CURATOR_SHARE_BPS = 5_000; // 50% curator / 50% vault

    address curator = makeAddr("curator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address publicLP = makeAddr("publicLP");
    address attacker = makeAddr("attacker");

    Currency currency0;
    Currency currency1;
    MockERC20 token0;
    MockERC20 token1;

    PoolKey poolKey;
    PoolId poolId;
    CuratorHook hook;
    CuratorVault vault;

    function setUp() public {
        deployArtifactsAndLabel();
        (currency0, currency1) = deployCurrencyPair();
        token0 = MockERC20(Currency.unwrap(currency0));
        token1 = MockERC20(Currency.unwrap(currency1));

        address hookFlags = address(
            uint160(
                Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG | Hooks.AFTER_SWAP_FLAG
                    | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
            ) ^ (0x5555 << 144)
        );
        bytes memory constructorArgs = abi.encode(poolManager, address(this));
        deployCodeTo("CuratorHook.sol:CuratorHook", constructorArgs, hookFlags);
        hook = CuratorHook(hookFlags);

        poolKey = PoolKey(currency0, currency1, 3000, 60, IHooks(hook));
        poolId = poolKey.toId();
        poolManager.initialize(poolKey, Constants.SQRT_PRICE_1_1);

        vault = new CuratorVault(poolManager, hook, poolKey, curator, address(this), "Curator Vault LP", "cvLP");
        hook.registerVault(poolKey, address(vault), curator, HOOK_FEE_BPS, CURATOR_SHARE_BPS);

        _fundAndApprove(alice, 1_000 ether);
        _fundAndApprove(bob, 1_000 ether);
        _fundAndApprove(publicLP, 1_000 ether);
        _fundAndApprove(attacker, 1_000 ether);
    }

    function _fundAndApprove(address user, uint256 amount) internal {
        token0.mint(user, amount);
        token1.mint(user, amount);

        vm.startPrank(user);
        token0.approve(address(vault), type(uint256).max);
        token1.approve(address(vault), type(uint256).max);
        token0.approve(address(permit2), type(uint256).max);
        token1.approve(address(permit2), type(uint256).max);
        token0.approve(address(swapRouter), type(uint256).max);
        token1.approve(address(swapRouter), type(uint256).max);
        permit2.approve(address(token0), address(positionManager), type(uint160).max, type(uint48).max);
        permit2.approve(address(token1), address(positionManager), type(uint160).max, type(uint48).max);
        vm.stopPrank();
    }

    function _seedPublicLP(int24 tickLower, int24 tickUpper, uint128 liquidity) internal returns (uint256 tokenId) {
        (uint256 amount0Expected, uint256 amount1Expected) = LiquidityAmounts.getAmountsForLiquidity(
            Constants.SQRT_PRICE_1_1,
            TickMath.getSqrtPriceAtTick(tickLower),
            TickMath.getSqrtPriceAtTick(tickUpper),
            liquidity
        );

        vm.startPrank(publicLP);
        (tokenId,) = positionManager.mint(
            poolKey,
            tickLower,
            tickUpper,
            liquidity,
            amount0Expected + 10,
            amount1Expected + 10,
            publicLP,
            block.timestamp + 1,
            Constants.ZERO_BYTES
        );
        vm.stopPrank();
    }

    function test_PublicLPsAllowedAlongsideVault() public {
        uint256 tokenId = _seedPublicLP(-600, 600, 100 ether);

        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, 0, 0, alice);

        vm.prank(curator);
        vault.initializePosition(-600, 600);

        assertGt(vault.activeLiquidity(), 0);

        // Public LP can still decrease/remove liquidity freely without curator interference.
        vm.startPrank(publicLP);
        positionManager.decreaseLiquidity(tokenId, 50 ether, 0, 0, publicLP, block.timestamp + 1, Constants.ZERO_BYTES);
        vm.stopPrank();
    }

    function test_InRangeSwapCollectsAndSplitsPerformanceFee() public {
        _seedPublicLP(-1200, 1200, 200 ether);

        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, 0, 0, alice);

        vm.prank(curator);
        vault.initializePosition(-600, 600);

        assertTrue(hook.isVaultInRange(poolId));

        uint256 amountIn = 5 ether;
        BalanceDelta swapDelta = swapRouter.swapExactTokensForTokens({
            amountIn: amountIn,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        assertEq(int256(swapDelta.amount0()), -int256(amountIn));
        uint256 curatorFee = hook.claimableCuratorFees(poolId, currency1);
        uint256 vaultFee = hook.claimableVaultFees(poolId, currency1);

        assertGt(curatorFee, 0);
        assertGt(vaultFee, 0);
        assertApproxEqAbs(curatorFee, vaultFee, 1);

        uint256 curatorBefore = token1.balanceOf(curator);
        vm.prank(curator);
        uint256 claimed = hook.claimCuratorFees(poolId, currency1, curator);
        assertEq(claimed, curatorFee);
        assertEq(token1.balanceOf(curator) - curatorBefore, curatorFee);
        assertEq(hook.claimableCuratorFees(poolId, currency1), 0);
    }

    function test_OutOfRangeVaultAccruesZeroCuratorFeeUntilRebalance() public {
        _seedPublicLP(-6000, 6000, 500 ether);

        vm.prank(alice);
        vault.deposit(50 ether, 50 ether, 0, 0, alice);

        // Place vault position strictly above current tick (out-of-range at tick 0).
        vm.prank(curator);
        vault.initializePosition(120, 600);

        assertFalse(hook.isVaultInRange(poolId));

        swapRouter.swapExactTokensForTokens({
            amountIn: 2 ether,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        assertEq(hook.claimableCuratorFees(poolId, currency1), 0);
        assertEq(hook.claimableVaultFees(poolId, currency1), 0);

        // Curator rebalances back around current tick.
        (, int24 currentTick,,) = poolManager.getSlot0(poolId);
        int24 newLower = ((currentTick / 60) - 10) * 60;
        int24 newUpper = ((currentTick / 60) + 10) * 60;

        vm.prank(curator);
        vault.rebalance(newLower, newUpper);

        assertTrue(hook.isVaultInRange(poolId));

        swapRouter.swapExactTokensForTokens({
            amountIn: 2 ether,
            amountOutMin: 0,
            zeroForOne: false,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        assertGt(hook.claimableCuratorFees(poolId, currency0), 0);
    }

    function test_MultiDepositorAndCuratorOfflineEscapeHatch() public {
        _seedPublicLP(-1200, 1200, 200 ether);

        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(100 ether, 100 ether, 0, 0, alice);

        vm.prank(curator);
        vault.initializePosition(-600, 600);

        // Second depositor joins while position is active.
        vm.prank(bob);
        (uint256 bobShares,,) = vault.deposit(50 ether, 50 ether, 0, 0, bob);
        assertGt(bobShares, 0);

        // Generate swap fees for the vault.
        swapRouter.swapExactTokensForTokens({
            amountIn: 5 ether,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        // Curator disappears completely: Alice and Bob can still withdraw pro-rata without curator action.
        uint256 aliceBal0Before = token0.balanceOf(alice);
        uint256 aliceBal1Before = token1.balanceOf(alice);
        vm.prank(alice);
        (uint256 a0, uint256 a1) = vault.withdraw(aliceShares, 0, 0, alice);

        assertGt(a0, 0);
        assertGt(a1, 0);
        assertEq(token0.balanceOf(alice) - aliceBal0Before, a0);
        assertEq(token1.balanceOf(alice) - aliceBal1Before, a1);

        vm.prank(bob);
        (uint256 b0, uint256 b1) = vault.withdraw(bobShares, 0, 0, bob);
        assertGt(b0, 0);
        assertGt(b1, 0);
    }

    function test_CompoundPullsHookAndLPFees() public {
        _seedPublicLP(-1200, 1200, 200 ether);

        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, 0, 0, alice);

        vm.prank(curator);
        uint128 initialLiq = vault.initializePosition(-600, 600);

        swapRouter.swapExactTokensForTokens({
            amountIn: 10 ether,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });
        swapRouter.swapExactTokensForTokens({
            amountIn: 10 ether,
            amountOutMin: 0,
            zeroForOne: false,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        vm.prank(curator);
        uint128 addedLiq = vault.compound();
        assertGt(addedLiq, 0);
        assertEq(vault.activeLiquidity(), initialLiq + addedLiq);
        assertEq(hook.claimableVaultFees(poolId, currency0), 0);
        assertEq(hook.claimableVaultFees(poolId, currency1), 0);
    }

    function test_AccessControlAndBounds() public {
        vm.prank(alice);
        vault.deposit(10 ether, 10 ether, 0, 0, alice);

        vm.prank(attacker);
        vm.expectRevert(CuratorVault.NotCurator.selector);
        vault.initializePosition(-600, 600);

        vm.prank(attacker);
        vm.expectRevert(CuratorVault.NotCurator.selector);
        vault.rebalance(-600, 600);

        vm.prank(attacker);
        vm.expectRevert(CuratorVault.NotCurator.selector);
        vault.compound();

        vm.prank(attacker);
        vm.expectRevert(CuratorHook.Unauthorized.selector);
        hook.claimCuratorFees(poolId, currency0, attacker);

        vm.expectRevert(CuratorHook.FeeTooHigh.selector);
        hook.setFeeConfig(poolId, 101, 5_000);
    }

    function test_InflationAttackProtection() public {
        // First depositor's MINIMUM_LIQUIDITY is permanently burned to DEAD_ADDRESS.
        vm.prank(attacker);
        (uint256 attackerShares,,) = vault.deposit(2_000, 2_000, 0, 0, attacker);
        assertEq(attackerShares, 1_000);
        assertEq(vault.balanceOf(vault.DEAD_ADDRESS()), 1_000);

        // Attacker donates large amounts directly to the vault.
        vm.startPrank(attacker);
        token0.transfer(address(vault), 100 ether);
        token1.transfer(address(vault), 100 ether);
        vm.stopPrank();

        // Legitimate depositor must still receive non-zero proportional shares (or revert cleanly on tiny dust).
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(100 ether, 100 ether, 0, 0, alice);
        assertGt(aliceShares, 0);

        vm.prank(alice);
        (uint256 out0, uint256 out1) = vault.withdraw(aliceShares, 0, 0, alice);
        assertGe(out0, 99 ether);
        assertGe(out1, 99 ether);
    }

    function test_RejectsFeeOnTransferTokens() public {
        FeeOnTransferMockERC20 feeToken = new FeeOnTransferMockERC20();
        MockERC20 otherToken = new MockERC20("Other", "OTH", 18);

        (Currency c0, Currency c1) = address(feeToken) < address(otherToken)
            ? (Currency.wrap(address(feeToken)), Currency.wrap(address(otherToken)))
            : (Currency.wrap(address(otherToken)), Currency.wrap(address(feeToken)));

        PoolKey memory feeKey = PoolKey(c0, c1, 3000, 60, IHooks(hook));
        poolManager.initialize(feeKey, Constants.SQRT_PRICE_1_1);
        CuratorVault feeVault =
            new CuratorVault(poolManager, hook, feeKey, curator, address(this), "Fee Vault", "fV");

        feeToken.mint(alice, 100 ether);
        otherToken.mint(alice, 100 ether);

        vm.startPrank(alice);
        feeToken.approve(address(feeVault), type(uint256).max);
        otherToken.approve(address(feeVault), type(uint256).max);
        vm.expectRevert(CuratorVault.FeeOnTransferNotSupported.selector);
        feeVault.deposit(10 ether, 10 ether, 0, 0, alice);
        vm.stopPrank();
    }

    function testFuzz_DepositAndWithdraw(uint96 amount0Raw, uint96 amount1Raw, uint96 swapAmountRaw) public {
        uint256 amount0 = bound(uint256(amount0Raw), 1 ether, 200 ether);
        uint256 amount1 = bound(uint256(amount1Raw), 1 ether, 200 ether);
        uint256 swapAmount = bound(uint256(swapAmountRaw), 0.01 ether, 5 ether);

        _seedPublicLP(-2400, 2400, 500 ether);

        vm.prank(alice);
        (uint256 shares,,) = vault.deposit(amount0, amount1, 0, 0, alice);
        assertGt(shares, 0);

        vm.prank(curator);
        vault.initializePosition(-600, 600);

        swapRouter.swapExactTokensForTokens({
            amountIn: swapAmount,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        vm.prank(alice);
        (uint256 out0, uint256 out1) = vault.withdraw(shares, 0, 0, alice);
        assertGt(out0 + out1, 0);
    }

    function testFuzz_FeeConfigAndSplit(uint16 feeBpsRaw, uint16 shareBpsRaw) public {
        uint16 feeBps = uint16(bound(uint256(feeBpsRaw), 0, hook.MAX_HOOK_FEE_BPS()));
        uint16 shareBps = uint16(bound(uint256(shareBpsRaw), 0, hook.BPS_DENOMINATOR()));

        _seedPublicLP(-1200, 1200, 200 ether);
        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, 0, 0, alice);
        vm.prank(curator);
        vault.initializePosition(-600, 600);

        hook.setFeeConfig(poolId, feeBps, shareBps);

        swapRouter.swapExactTokensForTokens({
            amountIn: 5 ether,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });

        uint256 curatorFee = hook.claimableCuratorFees(poolId, currency1);
        uint256 vaultFee = hook.claimableVaultFees(poolId, currency1);
        uint256 totalFee = curatorFee + vaultFee;

        assertEq(poolManager.balanceOf(address(hook), currency1.toId()), totalFee);
        if (feeBps == 0) {
            assertEq(totalFee, 0);
        } else {
            assertGt(totalFee, 0);
            if (shareBps == 0) assertEq(curatorFee, 0);
            if (shareBps == hook.BPS_DENOMINATOR()) assertEq(vaultFee, 0);
        }
    }

    function test_CuratorTransferAndOverrideSyncsHook() public {
        address newCurator = makeAddr("newCurator");
        address emergencyCurator = makeAddr("emergencyCurator");

        vm.prank(attacker);
        vm.expectRevert(CuratorVault.NotCurator.selector);
        vault.proposeCurator(newCurator);

        vm.prank(curator);
        vm.expectRevert(CuratorVault.ZeroAddress.selector);
        vault.proposeCurator(address(0));

        vm.prank(curator);
        vault.proposeCurator(newCurator);
        assertEq(vault.pendingCurator(), newCurator);

        vm.prank(attacker);
        vm.expectRevert(CuratorVault.NotPendingCurator.selector);
        vault.acceptCurator();

        vm.prank(newCurator);
        vault.acceptCurator();
        assertEq(vault.curator(), newCurator);
        assertEq(vault.pendingCurator(), address(0));
        (, address hookCurator,,,,,) = hook.poolConfigs(poolId);
        assertEq(hookCurator, newCurator);

        // Emergency owner override replaces unresponsive curator and syncs hook.
        vm.prank(attacker);
        vm.expectRevert();
        vault.overrideCurator(emergencyCurator);

        vm.expectRevert(CuratorVault.ZeroAddress.selector);
        vault.overrideCurator(address(0));

        vault.overrideCurator(emergencyCurator);
        assertEq(vault.curator(), emergencyCurator);
        (, hookCurator,,,,,) = hook.poolConfigs(poolId);
        assertEq(hookCurator, emergencyCurator);
    }

    function test_IdleOnlyDepositWithdrawAndRebalanceFromZero() public {
        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(40 ether, 40 ether, 0, 0, alice);

        // Second deposit while activeLiquidity == 0 (all funds idle).
        vm.prank(bob);
        (uint256 bobShares,,) = vault.deposit(20 ether, 20 ether, 0, 0, bob);
        assertGt(bobShares, 0);

        (uint256 total0, uint256 total1) = vault.totalAssets();
        assertEq(total0, 60 ether);
        assertEq(total1, 60 ether);

        // Withdraw before any position is initialized (activeLiquidity == 0).
        vm.prank(bob);
        (uint256 out0, uint256 out1) = vault.withdraw(bobShares, 0, 0, bob);
        assertApproxEqAbs(out0, 20 ether, 10);
        assertApproxEqAbs(out1, 20 ether, 10);

        // Rebalance works even before initializePosition (from 0 liquidity).
        vm.prank(curator);
        uint128 newLiq = vault.rebalance(-600, 600);
        assertGt(newLiq, 0);
        assertEq(vault.activeLiquidity(), newLiq);

        // initializePosition reverts once position already exists.
        vm.prank(curator);
        vm.expectRevert(CuratorVault.PositionAlreadyInitialized.selector);
        vault.initializePosition(-600, 600);

        // Alice exits completely.
        vm.prank(alice);
        (uint256 a0, uint256 a1) = vault.withdraw(aliceShares, 0, 0, alice);
        assertGt(a0, 0);
        assertGt(a1, 0);
    }

    function test_SingleSidedOutOfRangeTotalAssetsDepositAndWithdraw() public {
        _seedPublicLP(-6000, 6000, 300 ether);

        vm.prank(alice);
        (uint256 aliceShares,,) = vault.deposit(50 ether, 50 ether, 0, 0, alice);

        // Position strictly above tick 0 => sqrtPriceX96 <= sqrtLower (all token0).
        vm.prank(curator);
        vault.initializePosition(120, 600);

        (uint256 t0Above, uint256 t1Above) = vault.totalAssets();
        assertGt(t0Above, 0);
        assertEq(t1Above, token1.balanceOf(address(vault)));

        // Deposit works when position is single-sided token0 (+ idle token1).
        vm.prank(bob);
        (uint256 bobShares,,) = vault.deposit(50 ether, 50 ether, 0, 0, bob);
        assertGt(bobShares, 0);

        // Rebalance below tick 0 => sqrtPriceX96 >= sqrtUpper (all token1).
        vm.prank(curator);
        vault.rebalance(-600, -120);

        (uint256 t0Below, uint256 t1Below) = vault.totalAssets();
        assertEq(t0Below, token0.balanceOf(address(vault)));
        assertGt(t1Below, 0);

        vm.prank(bob);
        (uint256 out0, uint256 out1) = vault.withdraw(bobShares, 0, 0, bob);
        assertGt(out0 + out1, 0);

        vm.prank(alice);
        (uint256 a0, uint256 a1) = vault.withdraw(aliceShares, 0, 0, alice);
        assertGt(a0 + a1, 0);
    }

    function test_ExactOutputSwapFeeAndHookGuards() public {
        _seedPublicLP(-1200, 1200, 200 ether);
        vm.prank(alice);
        vault.deposit(100 ether, 100 ether, 0, 0, alice);
        vm.prank(curator);
        vault.initializePosition(-600, 600);

        // Exact-output swap (amountSpecified > 0): hook collects fee on unspecified input currency0.
        swapRouter.swapTokensForExactTokens({
            amountOut: 2 ether,
            amountInMax: 10 ether,
            zeroForOne: true,
            poolKey: poolKey,
            hookData: Constants.ZERO_BYTES,
            receiver: address(this),
            deadline: block.timestamp + 1
        });
        assertGt(hook.claimableCuratorFees(poolId, currency0), 0);

        // Claiming zero fees returns 0 without reverting.
        vm.prank(curator);
        assertEq(hook.claimCuratorFees(poolId, currency1, curator), 0);

        // Hook guards & reverts.
        vm.prank(curator);
        vm.expectRevert(CuratorHook.ZeroAddress.selector);
        hook.claimCuratorFees(poolId, currency0, address(0));

        vm.prank(address(vault));
        vm.expectRevert(CuratorHook.ZeroAddress.selector);
        hook.claimVaultFees(poolId, currency0, address(0));

        vm.prank(attacker);
        vm.expectRevert(CuratorHook.Unauthorized.selector);
        hook.claimVaultFees(poolId, currency0, attacker);

        vm.prank(attacker);
        vm.expectRevert(CuratorHook.Unauthorized.selector);
        hook.setCurator(poolId, attacker);

        vm.expectRevert(CuratorHook.ZeroAddress.selector);
        hook.setCurator(poolId, address(0));

        vm.expectRevert(CuratorHook.VaultAlreadyRegistered.selector);
        hook.registerVault(poolKey, address(vault), curator, 10, 5_000);

        vm.expectRevert(CuratorHook.InvalidShareBps.selector);
        hook.setFeeConfig(poolId, 10, 10_001);

        PoolKey memory unknownKey = PoolKey(currency0, currency1, 500, 10, IHooks(hook));
        PoolId unknownId = unknownKey.toId();
        vm.expectRevert(CuratorHook.VaultNotRegistered.selector);
        hook.setFeeConfig(unknownId, 10, 5_000);

        vm.expectRevert(CuratorHook.VaultNotRegistered.selector);
        hook.setCurator(unknownId, curator);

        vm.expectRevert();
        hook.unlockCallback("");
    }

    function test_VaultValidationAndSlippageGuards() public {
        // Constructor validation
        vm.expectRevert(CuratorVault.ZeroAddress.selector);
        new CuratorVault(IPoolManager(address(0)), hook, poolKey, curator, address(this), "A", "A");

        PoolKey memory nativeKey = PoolKey(CurrencyLibrary.ADDRESS_ZERO, currency1, 3000, 60, IHooks(hook));
        vm.expectRevert(CuratorVault.NativeCurrencyNotSupported.selector);
        new CuratorVault(poolManager, hook, nativeKey, curator, address(this), "A", "A");

        PoolKey memory badHookKey = PoolKey(currency0, currency1, 3000, 60, IHooks(address(0)));
        vm.expectRevert(CuratorVault.InvalidPoolKey.selector);
        new CuratorVault(poolManager, hook, badHookKey, curator, address(this), "A", "A");

        // poolKey getter
        assertEq(address(vault.poolKey().hooks), address(hook));

        // unlockCallback direct caller guard
        vm.expectRevert(CuratorVault.NotPoolManager.selector);
        vault.unlockCallback("");

        // Deposit validation
        vm.expectRevert(CuratorVault.ZeroAddress.selector);
        vault.deposit(1 ether, 1 ether, 0, 0, address(0));

        vm.prank(alice);
        vm.expectRevert(CuratorVault.ZeroAmount.selector);
        vault.deposit(0, 0, 0, 0, alice);

        vm.prank(alice);
        vm.expectRevert(CuratorVault.InsufficientInitialLiquidity.selector);
        vault.deposit(500, 500, 0, 0, alice);

        vm.prank(alice);
        vm.expectRevert(CuratorVault.SlippageExceeded.selector);
        vault.deposit(10 ether, 10 ether, 11 ether, 0, alice);

        vm.prank(alice);
        (uint256 shares,,) = vault.deposit(50 ether, 50 ether, 0, 0, alice);

        // Tick validation
        vm.startPrank(curator);
        vm.expectRevert(CuratorVault.InvalidTickRange.selector);
        vault.initializePosition(600, -600);
        vm.expectRevert(CuratorVault.InvalidTickRange.selector);
        vault.initializePosition(-601, 600);
        vault.initializePosition(-600, 600);
        vm.stopPrank();

        // Withdraw validation
        vm.prank(alice);
        vm.expectRevert(CuratorVault.ZeroAddress.selector);
        vault.withdraw(shares, 0, 0, address(0));

        vm.prank(alice);
        vm.expectRevert(CuratorVault.ZeroShares.selector);
        vault.withdraw(0, 0, 0, alice);

        vm.prank(bob);
        vm.expectRevert(CuratorVault.InsufficientShares.selector);
        vault.withdraw(1, 0, 0, bob);

        vm.prank(alice);
        vm.expectRevert(CuratorVault.SlippageExceeded.selector);
        vault.withdraw(shares, 1_000 ether, 0, alice);
    }
}
