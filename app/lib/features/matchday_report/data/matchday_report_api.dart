import 'dart:convert';

import 'package:formation/core/constants/app_constants.dart';
import 'package:formation/features/matchday_report/domain/wallet_report.dart';
import 'package:http/http.dart' as http;

/// Reads a wallet's Matchday Report from the backend. Public data: the
/// report needs only a wallet address, so no sign-in.
class MatchdayReportApi {
  MatchdayReportApi({http.Client? client, String? baseUrl})
      : _http = client ?? http.Client(),
        _baseUrl = baseUrl ?? AppConstants.apiUrl;

  final http.Client _http;
  final String _baseUrl;

  Future<WalletReport> report(
    String wallet, {
    ReportWindow window = ReportWindow.day,
    ReportOpponent opponent = ReportOpponent.market,
  }) async {
    final uri = Uri.parse('$_baseUrl/matchday/report/${Uri.encodeComponent(wallet)}').replace(
      queryParameters: {'window': window.apiValue, 'vs': opponent.apiValue},
    );
    final http.Response response;
    try {
      // Reading a wallet and a week of candles can take a while on a cold cache.
      response = await _http.get(uri).timeout(const Duration(seconds: 60));
    } catch (_) {
      throw const MatchdayReportException('Could not reach Formation. Check your connection and try again.');
    }
    final body = response.body.isEmpty ? null : jsonDecode(response.body);
    if (response.statusCode >= 400) {
      final message = body is Map<String, dynamic> ? body['message'] : null;
      throw MatchdayReportException(
        message is String && message.isNotEmpty ? _plain(message) : 'The report is unavailable right now.',
      );
    }
    return WalletReport.fromJson(body as Map<String, dynamic>);
  }

  /// The server's known refusals, in words for someone new to crypto.
  static String _plain(String message) {
    if (message.startsWith('No priced tokens')) {
      return 'This wallet has no tokens we can price yet. Add some SOL or a Solana token and try again.';
    }
    if (message.startsWith('None of these holdings') || message.startsWith('Not enough price history')) {
      return 'Not enough price history for this wallet’s tokens in that window.';
    }
    return message;
  }
}

class MatchdayReportException implements Exception {
  const MatchdayReportException(this.message);
  final String message;

  @override
  String toString() => message;
}
