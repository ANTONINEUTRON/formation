import 'package:formation/features/matchday_report/domain/wallet_report.dart';

/// The report in words. Every number comes from the report, so the words
/// can't invent; these match the highlights clip's captions.

String pct(double x, {int decimals = 1}) =>
    '${x >= 0 ? '+' : '−'}${(x.abs() * 100).toStringAsFixed(decimals)}%';

String usd(double x) {
  final digits = x < 100 ? 2 : 0;
  final s = x.toStringAsFixed(digits);
  final parts = s.split('.');
  final whole = parts[0].replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  return '\$$whole${parts.length > 1 ? '.${parts[1]}' : ''}';
}

String moved(double x) {
  if (x.abs() < 0.0005) return 'held level';
  final size = pct(x).substring(1);
  return x > 0 ? 'rose $size' : 'fell $size';
}

String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

String headline(WalletReport d) {
  final opp = d.opponentInText;
  final (a, b) = d.score;
  return switch (d.result) {
    MatchResult.win => 'Your wallet beat $opp $a–$b',
    MatchResult.loss => '${_cap(opp)} beat your wallet $b–$a',
    MatchResult.draw => 'Your wallet drew $a–$b with $opp',
  };
}

String summary(WalletReport d) =>
    'Your tokens ${moved(d.teamReturn)} ${d.window.period} while ${d.opponentInText} '
    '${moved(d.benchReturn)}. You were ahead for ${(d.possession * 100).round()}% of the ${d.window.noun}.';

const _stables = {
  'USDC', 'USDT', 'PYUSD', 'USDS', 'USDG', 'DAI', 'FDUSD', 'USDE', 'EURC', 'USD1', 'USDY', //
};

/// One plain-English reason for the result.
String why(WalletReport d) {
  final opp = d.opponentInText;
  final stable = d.players
      .where((p) => _stables.contains(p.symbol.toUpperCase()))
      .fold<double>(0, (s, p) => s + p.weight);
  if (stable >= 0.5 && d.benchReturn.abs() > 0.01) {
    return '${(stable * 100).round()}% of your wallet is in stablecoins, which hold their value. '
        'That keeps you safe when $opp falls, but means you don’t keep up when it rises.';
  }
  final top = d.players.firstOrNull;
  if (top != null && top.weight >= 0.5) {
    return '${top.symbol} is ${(top.weight * 100).round()}% of your wallet, so your result mostly '
        'follows it: ${top.symbol} ${moved(top.ret)} ${d.window.period}.';
  }
  final best = d.motm;
  if (best != null && best.excess > 0) {
    return '${best.symbol} did the most work: it ${moved(best.ret)}, '
        '${pct(best.excess).substring(1)} better than $opp.';
  }
  return 'None of your tokens kept up with $opp ${d.window.period}.';
}

String goalTitle(ReportEvent ev, WalletReport d) =>
    ev.ours ? 'GOAL! ${ev.symbol}' : '${d.opponentName.toUpperCase()} SCORE';

String goalLine(ReportEvent ev, WalletReport d) => ev.ours
    ? '${ev.symbol} ${moved(ev.playerMove)} while ${d.opponentInText} ${moved(ev.benchMove)}.'
    : '${_cap(d.opponentInText)} ${moved(ev.benchMove)} while your ${ev.symbol} ${moved(ev.playerMove)}.';

String motmLine(ReportPlayer p, WalletReport d) =>
    '${p.symbol} ${moved(p.ret)}, ${pct(p.excess).substring(1)} ${p.excess >= 0 ? 'better' : 'worse'} '
    'than ${d.opponentInText}${p.goals > 0 ? ', and scored ${p.goals}' : ''}.';
