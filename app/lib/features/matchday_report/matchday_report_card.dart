import 'package:flutter/material.dart';
import 'package:formation/core/theme/theme.dart';
import 'package:url_launcher/url_launcher.dart';

/// Matchday Report (Long Tail hackathon, from 2026-12-01): a wallet's day or
/// week told as a football match, priced by CoinGecko, with a 3D highlights
/// clip. The report is a web page served by the backend; the app links to it.
///
/// Off unless the build sets `--dart-define=MATCHDAY_REPORT_URL=...` (the test
/// instance's `/matchday/report`), so production builds show nothing.
abstract final class MatchdayReport {
  static const String url = String.fromEnvironment('MATCHDAY_REPORT_URL');

  static bool get isEnabled => url.isNotEmpty;

  static Uri uriFor(String wallet, {String? name}) => Uri.parse(url).replace(
        queryParameters: {
          'wallet': wallet,
          if (name != null && name.isNotEmpty) 'name': name,
        },
      );

  static Future<void> open(String wallet, {String? name}) =>
      launchUrl(uriFor(wallet, name: name), mode: LaunchMode.externalApplication);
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
        onTap: () => MatchdayReport.open(wallet, name: name),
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
              const Icon(Icons.open_in_new, color: AppColors.textMuted, size: 18),
            ],
          ),
        ),
      ),
    );
  }
}
