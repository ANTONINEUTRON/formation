import 'package:flutter/material.dart';
import 'package:formation/core/theme/theme.dart';
import 'package:formation/features/matchday_report/ui/matchday_report_page.dart';

/// Matchday Report (Long Tail hackathon, from 2026-12-01): a wallet's day or
/// week told as a football match, priced by CoinGecko, with a 3D highlights
/// clip. The report is a screen in the app ([MatchdayReportPage]); the clip
/// runs in the browser and is embedded from the backend's report page.
///
/// Off unless the build sets `--dart-define=MATCHDAY_REPORT_URL=...` (the test
/// instance's `/matchday/report`), so production builds show nothing.
abstract final class MatchdayReport {
  static const String url = String.fromEnvironment('MATCHDAY_REPORT_URL');

  static bool get isEnabled => url.isNotEmpty;

  /// The highlights clip alone, for embedding.
  static Uri clipUri(String wallet, {String? name, required String window, required String opponent}) =>
      Uri.parse(url).replace(
        queryParameters: {
          'wallet': wallet,
          if (name != null && name.isNotEmpty) 'name': name,
          'window': window,
          'vs': opponent,
          'clip': '1',
        },
      );
}

/// The entry point to a wallet's Matchday Report. Renders nothing when the
/// feature is off or there is no wallet.
class MatchdayReportCard extends StatelessWidget {
  const MatchdayReportCard({
    required this.wallet,
    this.name,
    this.subtitle = 'Your wallet’s day, told as a football match',
    super.key,
  });

  final String? wallet;
  final String? name;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    final wallet = this.wallet;
    if (!MatchdayReport.isEnabled || wallet == null || wallet.isEmpty) {
      return const SizedBox.shrink();
    }
    final text = Theme.of(context).textTheme;
    return Material(
      color: AppColors.surfaceElevated,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => MatchdayReportPage.open(context, wallet, name: name),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AppColors.border),
          ),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: AppColors.primary.withValues(alpha: 0.15),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(Icons.sports_soccer, color: AppColors.primary, size: 22),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Matchday Report',
                      style: text.titleSmall?.copyWith(
                        color: AppColors.textPrimary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '$subtitle · highlights clip',
                      style: text.bodySmall?.copyWith(color: AppColors.textSecondary),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Data by CoinGecko',
                      style: text.labelSmall?.copyWith(color: AppColors.textMuted),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right, color: AppColors.textMuted),
            ],
          ),
        ),
      ),
    );
  }
}
