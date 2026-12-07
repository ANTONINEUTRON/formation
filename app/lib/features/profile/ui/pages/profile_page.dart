import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'package:formation/core/extensions/context_extensions.dart';
import 'package:formation/core/route/app_route.dart';
import 'package:formation/core/theme/theme.dart';
import 'package:formation/core/widgets/loading_indicator.dart';
import 'package:formation/features/feedback/ui/feedback_sheet.dart';
import 'package:formation/features/matchday_report/matchday_report_card.dart';
import 'package:formation/features/notifications/ui/widgets/push_settings_sheet.dart';
import 'package:formation/features/profile/ui/cubits/profile_cubit.dart';
import 'package:formation/features/profile/ui/cubits/profile_state.dart';
import 'package:formation/features/profile/ui/widgets/action_tile.dart';
import 'package:formation/features/profile/ui/widgets/edit_profile_sheet.dart';
import 'package:formation/features/profile/ui/widgets/profile_card.dart';
import 'package:formation/features/profile/ui/widgets/record_summary.dart';
import 'package:formation/features/profile/ui/widgets/section_header.dart';
import 'package:formation/features/profile/ui/widgets/token_balance.dart';
import 'package:formation/features/shared/data/formation_repository.dart';
import 'package:formation/features/shared/domain/load_status.dart';
import 'package:formation/features/wallet/ui/cubits/wallet_cubit.dart';
import 'package:formation/features/wallet/ui/cubits/wallet_state.dart';
import 'package:formation/features/wallet/ui/widgets/connect_wallet_view.dart';
import 'package:formation/features/wallet/ui/widgets/connected_wallet_view.dart';
import 'package:formation/features/wallet/ui/widgets/fund_wallet_sheet.dart';
import 'package:formation/gen/assets.gen.dart';

/// Profile: record across sports, wallet and balances.
/// Opened from the avatar in the sport pages' app bar.
@RoutePage()
class ProfilePage extends StatelessWidget {
  const ProfilePage({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (context) => ProfileCubit(repository: context.read<FormationRepository>())..load(),
      child: Scaffold(
        backgroundColor: AppColors.background,
        appBar: AppBar(title: const Text('Profile')),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
          children: [
            BlocBuilder<ProfileCubit, ProfileState>(
              buildWhen: (a, b) => a.profile != b.profile,
              builder: (context, state) => ProfileCard(
                walletAddress:
                    context.select<WalletCubit, String>((c) => c.state.walletAddress ?? ''),
                profile: state.profile,
                // Always offered. Hiding it while the profile is still loading
                // or briefly unreachable reads as "this app cannot do that",
                // when the truth is "not yet" — so the control stays and says
                // which it is.
                onEdit: () async {
                  final profile = state.profile;
                  if (profile == null) {
                    context.showErrorToast(
                      message: 'Your profile is still loading. Pull down to retry.',
                    );
                    return;
                  }
                  final cubit = context.read<ProfileCubit>();
                  final updated = await EditProfileSheet.show(
                    context,
                    profile: profile,
                    repository: context.read<FormationRepository>(),
                  );
                  if (updated != null) cubit.setProfile(updated);
                },
              ),
            ),
            const SizedBox(height: 24),

            BlocBuilder<ProfileCubit, ProfileState>(
              builder: (context, state) {
                if (state.status != LoadStatus.success) {
                  return SizedBox(
                    height: 120,
                    child: state.status == LoadStatus.failure
                        ? Center(child: Text(state.error ?? 'Could not load record'))
                        : const LoadingIndicator(),
                  );
                }
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SectionHeader(title: 'Record'),
                    const SizedBox(height: 12),
                    RecordSummary(records: state.records),
                  ],
                );
              },
            ),
            const SizedBox(height: 24),

            // Wallet section
            SectionHeader(title: 'Wallet'),
            const SizedBox(height: 12),
            BlocBuilder<WalletCubit, WalletState>(
              builder: (context, walletState) {
                if (walletState.isConnected) {
                  final wallet = ConnectedWalletView(
                    walletAddress: walletState.walletAddress!,
                    formattedAddress: context.read<WalletCubit>().formattedAddress,
                    isLoading: walletState.isLoading,
                    onDisconnect: () => context.read<WalletCubit>().disconnectWallet(),
                    onRefresh: () => context.read<WalletCubit>().fetchBalances(),
                  );
                  if (!MatchdayReport.isEnabled) return wallet;
                  return Column(
                    children: [
                      wallet,
                      const SizedBox(height: 12),
                      MatchdayReportCard(
                        wallet: walletState.walletAddress,
                        name: context.read<ProfileCubit>().state.profile?.username,
                      ),
                    ],
                  );
                }
                return ConnectWalletView(
                  isLoading: walletState.isLoading,
                  error: walletState.error,
                  wallets: walletState.wallets,
                  onConnect: (name) =>
                      context.read<WalletCubit>().connectWallet(walletName: name),
                );
              },
            ),
            const SizedBox(height: 24),

            // Token balances
            SectionHeader(title: 'Balances'),
            const SizedBox(height: 12),
            BlocBuilder<WalletCubit, WalletState>(
              builder: (context, walletState) {
                String bal(String currency, int decimals) {
                  if (walletState.isLoadingBalances) return '…';
                  final b = walletState.balances.where((b) => b.currency == currency).firstOrNull;
                  if (b == null) return '--';
                  return b.amount.toStringAsFixed(decimals);
                }

                return Column(
                  children: [
                    TokenBalance(
                      symbol: 'SOL',
                      name: 'Solana',
                      balance: bal('SOL', 4),
                      assetImage: Assets.icons.solana,
                      color: const Color(0xFF9945FF),
                    ),
                    const SizedBox(height: 8),
                    TokenBalance(
                      symbol: 'USDC',
                      name: 'USD Coin',
                      balance: bal('USDC', 2),
                      assetImage: Assets.icons.usdc,
                      color: const Color(0xFF2775CA),
                    ),
                    const SizedBox(height: 8),
                    TokenBalance(
                      symbol: 'SKR',
                      name: 'Seeker',
                      balance: bal('SKR', 2),
                      assetImage: Assets.icons.seeker,
                      color: AppColors.primary,
                    ),
                  ],
                );
              },
            ),
            const SizedBox(height: 24),

            SectionHeader(title: 'Account'),
            const SizedBox(height: 12),
            ActionTile(
              icon: Icons.account_balance_wallet_outlined,
              title: 'Add money to your wallet',
              onTap: () => FundWalletSheet.show(context),
            ),
            // Transaction history is hidden until it reads real on-chain data.
            ActionTile(
              icon: Icons.menu_book_outlined,
              title: 'How to play',
              onTap: () => context.router.push(HowToPlayRoute()),
            ),
            ActionTile(
              icon: Icons.notifications_active_outlined,
              title: 'Push notifications',
              onTap: () => PushSettingsSheet.show(context),
            ),
            ActionTile(
              icon: Icons.feedback_outlined,
              title: 'Send feedback',
              onTap: () => FeedbackSheet.show(
                context,
                repository: context.read<FormationRepository>(),
                replyEmail: context.read<ProfileCubit>().state.profile?.email,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
