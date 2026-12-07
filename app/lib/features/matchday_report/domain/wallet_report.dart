/// A wallet's Matchday Report, as `GET /matchday/report/:wallet` returns it.
/// Every number shown on the report screen comes from here.
library;

enum ReportWindow {
  day('1d', 'Today', 'today', 'day'),
  week('7d', 'This week', 'this week', 'week');

  const ReportWindow(this.apiValue, this.label, this.period, this.noun);
  final String apiValue;
  final String label;

  /// "today" / "this week", for sentences.
  final String period;

  /// "day" / "week".
  final String noun;
}

enum ReportOpponent {
  market('market', 'The crypto market'),
  sol('sol', 'Solana (SOL)'),
  btc('btc', 'Bitcoin (BTC)'),
  eth('eth', 'Ethereum (ETH)');

  const ReportOpponent(this.apiValue, this.label);
  final String apiValue;
  final String label;
}

enum MatchResult { win, draw, loss }

double _d(Object? v) => (v as num?)?.toDouble() ?? 0;

class ReportPlayer {
  const ReportPlayer({
    required this.mint,
    required this.symbol,
    required this.usdStart,
    required this.usdEnd,
    required this.weight,
    required this.ret,
    required this.excess,
    required this.goals,
  });

  factory ReportPlayer.fromJson(Map<String, dynamic> j) => ReportPlayer(
        mint: j['mint'] as String,
        symbol: j['symbol'] as String,
        usdStart: _d(j['usdStart']),
        usdEnd: _d(j['usdEnd']),
        weight: _d(j['weight']),
        ret: _d(j['ret']),
        excess: _d(j['excess']),
        goals: (j['goals'] as num?)?.toInt() ?? 0,
      );

  final String mint;
  final String symbol;
  final double usdStart;
  final double usdEnd;

  /// Share of the wallet at kick-off (0–1).
  final double weight;

  /// Return over the window, and over the opponent's (fractions).
  final double ret;
  final double excess;
  final int goals;
}

class ReportEvent {
  const ReportEvent({
    required this.minute,
    required this.ours,
    required this.symbol,
    required this.playerMove,
    required this.benchMove,
    required this.stoppage,
    required this.score,
  });

  factory ReportEvent.fromJson(Map<String, dynamic> j) => ReportEvent(
        minute: (j['minute'] as num).toInt(),
        ours: j['side'] == 'us',
        symbol: j['symbol'] as String,
        playerMove: _d(j['playerMove']),
        benchMove: _d(j['benchMove']),
        stoppage: j['stoppage'] as bool? ?? false,
        score: _score(j['score']),
      );

  final int minute;
  final bool ours;
  final String symbol;
  final double playerMove;
  final double benchMove;
  final bool stoppage;
  final (int, int) score;

  String get minuteLabel => stoppage ? "90+'" : "$minute'";
}

(int, int) _score(Object? v) {
  final l = (v as List).cast<num>();
  return (l[0].toInt(), l[1].toInt());
}

class TeamToken {
  const TeamToken({required this.mint, required this.symbol, required this.name, this.image});

  factory TeamToken.fromJson(Map<String, dynamic> j) => TeamToken(
        mint: j['mint'] as String,
        symbol: j['symbol'] as String,
        name: j['name'] as String? ?? '',
        image: j['image'] as String?,
      );

  final String mint;
  final String symbol;
  final String name;
  final String? image;
}

class OtherHolding {
  const OtherHolding({required this.symbol, required this.usd, required this.noHistory});

  factory OtherHolding.fromJson(Map<String, dynamic> j) => OtherHolding(
        symbol: j['symbol'] as String,
        usd: _d(j['usd']),
        noHistory: j['reason'] == 'no_history',
      );

  final String symbol;
  final double usd;
  final bool noHistory;
}

class LeagueMove {
  const LeagueMove({required this.name, required this.change24h});

  factory LeagueMove.fromJson(Map<String, dynamic> j) =>
      LeagueMove(name: j['name'] as String, change24h: _d(j['change24h']) / 100);

  final String name;

  /// 24h market cap change, as a fraction.
  final double change24h;
}

class WalletReport {
  const WalletReport({
    required this.wallet,
    required this.window,
    required this.opponentId,
    required this.opponentName,
    required this.from,
    required this.to,
    required this.score,
    required this.result,
    required this.events,
    required this.teamReturn,
    required this.benchReturn,
    required this.possession,
    required this.valueStart,
    required this.valueEnd,
    required this.players,
    required this.motm,
    required this.offThePace,
    required this.lead,
    required this.team,
    required this.others,
    required this.leagues,
  });

  factory WalletReport.fromJson(Map<String, dynamic> j) {
    final r = j['report'] as Map<String, dynamic>;
    final opponent = j['opponent'] as Map<String, dynamic>;
    ReportPlayer? player(Object? v) => v == null ? null : ReportPlayer.fromJson(v as Map<String, dynamic>);
    List<T> list<T>(Object? v, T Function(Map<String, dynamic>) f) =>
        ((v as List?) ?? const []).map((e) => f(e as Map<String, dynamic>)).toList();
    return WalletReport(
      wallet: j['wallet'] as String,
      window: j['window'] == '7d' ? ReportWindow.week : ReportWindow.day,
      opponentId: opponent['id'] as String,
      opponentName: opponent['name'] as String,
      from: DateTime.parse(j['from'] as String).toLocal(),
      to: DateTime.parse(j['to'] as String).toLocal(),
      score: _score(r['score']),
      result: switch (r['result']) {
        'win' => MatchResult.win,
        'loss' => MatchResult.loss,
        _ => MatchResult.draw,
      },
      events: list(r['events'], ReportEvent.fromJson),
      teamReturn: _d(r['teamReturn']),
      benchReturn: _d(r['benchReturn']),
      possession: _d(r['possession']),
      valueStart: _d(r['valueStart']),
      valueEnd: _d(r['valueEnd']),
      players: list(r['players'], ReportPlayer.fromJson),
      motm: player(r['motm']),
      offThePace: player(r['offThePace']),
      lead: ((r['lead'] as List?) ?? const []).map(_d).toList(),
      team: list(j['team'], TeamToken.fromJson),
      others: list(j['others'], OtherHolding.fromJson),
      leagues: list(j['leagues'], LeagueMove.fromJson),
    );
  }

  final String wallet;
  final ReportWindow window;
  final String opponentId;
  final String opponentName;
  final DateTime from;
  final DateTime to;
  final (int, int) score;
  final MatchResult result;
  final List<ReportEvent> events;
  final double teamReturn;
  final double benchReturn;
  final double possession;
  final double valueStart;
  final double valueEnd;
  final List<ReportPlayer> players;
  final ReportPlayer? motm;
  final ReportPlayer? offThePace;

  /// The wallet's lead over the opponent through the window (fractions).
  final List<double> lead;
  final List<TeamToken> team;
  final List<OtherHolding> others;
  final List<LeagueMove> leagues;

  String? imageFor(String mint) => team.where((t) => t.mint == mint).firstOrNull?.image;

  /// "the market" in sentences; a coin keeps its name.
  String get opponentInText => opponentId == 'market' ? 'the market' : opponentName;
}
