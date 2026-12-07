import 'package:flutter/material.dart';
import 'package:formation/core/theme/theme.dart';
import 'package:formation/core/utils/format.dart';
import 'package:formation/core/widgets/empty_state.dart';
import 'package:formation/core/widgets/stat_pill.dart';
import 'package:formation/features/matchday_report/data/matchday_report_api.dart';
import 'package:formation/features/matchday_report/domain/report_words.dart';
import 'package:formation/features/matchday_report/domain/wallet_report.dart';
import 'package:formation/features/matchday_report/matchday_report_card.dart';
import 'package:formation/features/matchday_report/ui/widgets/highlights_view.dart';
import 'package:url_launcher/url_launcher.dart';

/// Matchday Report: a wallet's day or week told as a football match against
/// an opponent the player picks, from CoinGecko prices, with a 3D
/// highlights clip.
class MatchdayReportPage extends StatefulWidget {
  const MatchdayReportPage({required this.wallet, this.name, this.api, super.key});

  final String wallet;

  /// The team's name on the scoreboard: the Manager's username.
  final String? name;
  final MatchdayReportApi? api;

  static Future<void> open(BuildContext context, String wallet, {String? name}) =>
      Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (_) => MatchdayReportPage(wallet: wallet, name: name)),
      );

  @override
  State<MatchdayReportPage> createState() => _MatchdayReportPageState();
}

class _MatchdayReportPageState extends State<MatchdayReportPage> {
  late final MatchdayReportApi _api = widget.api ?? MatchdayReportApi();
  var _window = ReportWindow.day;
  var _opponent = ReportOpponent.market;
  WalletReport? _report;
  String? _error;
  var _loading = true;
  var _request = 0;

  String get _teamName =>
      (widget.name?.isNotEmpty ?? false) ? widget.name! : shortAddress(widget.wallet);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final report = await _api.report(widget.wallet, window: _window, opponent: _opponent);
      if (!mounted || id != _request) return;
      setState(() {
        _report = report;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || id != _request) return;
      setState(() {
        _error = e is MatchdayReportException ? e.message : 'The report is unavailable right now.';
        _loading = false;
      });
    }
  }

  void _watch(WalletReport d) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => _HighlightsPage(
          url: MatchdayReport.clipUri(
            widget.wallet,
            name: _teamName,
            window: _window.apiValue,
            opponent: _opponent.apiValue,
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final report = _report;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(title: const Text('Matchday Report')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
          children: [
            _Controls(
              window: _window,
              opponent: _opponent,
              enabled: !_loading,
              onWindow: (w) {
                setState(() => _window = w);
                _load();
              },
              onOpponent: (o) {
                setState(() => _opponent = o);
                _load();
              },
            ),
            const SizedBox(height: 16),
            if (_loading)
              const _Loading()
            else if (_error != null)
              EmptyState(
                icon: Icons.sports_soccer,
                message: _error!,
                actionLabel: 'Try again',
                onAction: _load,
              )
            else if (report != null)
              ..._body(report),
          ],
        ),
      ),
    );
  }

  List<Widget> _body(WalletReport d) {
    return [
      Text(
        '${_when(d)} · Full time',
        style: const TextStyle(fontSize: 12, color: AppColors.textMuted),
      ),
      const SizedBox(height: 4),
      Text(
        headline(d),
        style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800),
      ),
      const SizedBox(height: 12),
      _Scoreboard(report: d, teamName: _teamName, onWatch: () => _watch(d)),
      const SizedBox(height: 24),
      const _Label('Goals'),
      _Card(
        child: d.events.isEmpty
            ? const Text(
                'A goalless game: neither side pulled clearly ahead.',
                style: TextStyle(color: AppColors.textSecondary),
              )
            : Column(children: [for (final ev in d.events) _GoalRow(event: ev, report: d)]),
      ),
      const SizedBox(height: 24),
      const _Label('Who was ahead'),
      _Card(child: _Momentum(report: d)),
      const SizedBox(height: 16),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          StatPill(label: 'Your tokens', value: pct(d.teamReturn), color: _tone(d.teamReturn)),
          StatPill(label: d.opponentName, value: pct(d.benchReturn), color: _tone(d.benchReturn)),
          StatPill(
            label: 'Value',
            value: '${usd(d.valueEnd)} (${d.valueEnd >= d.valueStart ? '+' : '−'}'
                '${usd((d.valueEnd - d.valueStart).abs())})',
            color: _tone(d.valueEnd - d.valueStart),
          ),
          StatPill(label: 'Time ahead', value: '${(d.possession * 100).round()}%'),
        ],
      ),
      if (d.motm != null) ...[
        const SizedBox(height: 24),
        const _Label('Player of the match'),
        _Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  _TokenIcon(symbol: d.motm!.symbol, image: d.imageFor(d.motm!.mint), size: 32),
                  const SizedBox(width: 10),
                  Text(d.motm!.symbol, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                  const Spacer(),
                  Text(
                    pct(d.motm!.ret),
                    style: AppTextStyles.mono(fontSize: 16, fontWeight: FontWeight.w700, color: _tone(d.motm!.ret)),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(motmLine(d.motm!, d), style: const TextStyle(fontSize: 13, color: AppColors.textSecondary)),
              if (d.offThePace != null) ...[
                const SizedBox(height: 10),
                Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(text: 'Off the pace: ', style: TextStyle(fontWeight: FontWeight.w700)),
                      TextSpan(
                        text: '${d.offThePace!.symbol} ${moved(d.offThePace!.ret)}.',
                        style: const TextStyle(color: AppColors.textSecondary),
                      ),
                    ],
                  ),
                  style: const TextStyle(fontSize: 13),
                ),
              ],
            ],
          ),
        ),
      ],
      const SizedBox(height: 24),
      const _Label('Team sheet'),
      _Card(child: _TeamSheet(report: d)),
      if (d.leagues.isNotEmpty) ...[
        const SizedBox(height: 24),
        const _Label('Around the leagues · 24h'),
        _Card(
          child: Column(
            children: [
              for (final l in d.leagues)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 5),
                  child: Row(
                    children: [
                      Expanded(child: Text(l.name, style: const TextStyle(fontSize: 13))),
                      Text(
                        pct(l.change24h),
                        style: AppTextStyles.mono(fontSize: 13, fontWeight: FontWeight.w600, color: _tone(l.change24h)),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
      const SizedBox(height: 20),
      Text(
        'The replay assumes you held today’s balances for the whole ${d.window.noun}. '
        'Token prices come from their largest Solana pool. Not financial advice.',
        style: const TextStyle(fontSize: 11, color: AppColors.textMuted),
      ),
      const SizedBox(height: 8),
      const _Attribution(),
    ];
  }

  String _when(WalletReport d) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    String day(DateTime t) => '${t.day} ${months[t.month - 1]}';
    return d.window == ReportWindow.day
        ? '${days[d.to.weekday - 1]} ${day(d.to)} · last 24 hours'
        : '${day(d.from)} – ${day(d.to)}';
  }
}

Color _tone(double x) => x >= 0 ? AppColors.success : AppColors.error;

class _Controls extends StatelessWidget {
  const _Controls({
    required this.window,
    required this.opponent,
    required this.enabled,
    required this.onWindow,
    required this.onOpponent,
  });

  final ReportWindow window;
  final ReportOpponent opponent;
  final bool enabled;
  final ValueChanged<ReportWindow> onWindow;
  final ValueChanged<ReportOpponent> onOpponent;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: double.infinity,
          child: SegmentedButton<ReportWindow>(
            showSelectedIcon: false,
            segments: [
              for (final w in ReportWindow.values) ButtonSegment(value: w, label: Text(w.label)),
            ],
            selected: {window},
            onSelectionChanged: enabled ? (s) => onWindow(s.first) : null,
          ),
        ),
        const SizedBox(height: 12),
        const Text('Play against', style: TextStyle(fontSize: 12, color: AppColors.textMuted)),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final o in ReportOpponent.values)
              ChoiceChip(
                label: Text(o.label),
                selected: o == opponent,
                onSelected: enabled ? (_) => onOpponent(o) : null,
              ),
          ],
        ),
      ],
    );
  }
}

class _Loading extends StatelessWidget {
  const _Loading();

  @override
  Widget build(BuildContext context) {
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 48),
      child: Column(
        children: [
          CircularProgressIndicator(strokeWidth: 2),
          SizedBox(height: 16),
          Text(
            'Reading the wallet and replaying the prices…',
            textAlign: TextAlign.center,
            style: TextStyle(color: AppColors.textSecondary),
          ),
        ],
      ),
    );
  }
}

class _Scoreboard extends StatelessWidget {
  const _Scoreboard({required this.report, required this.teamName, required this.onWatch});

  final WalletReport report;
  final String teamName;
  final VoidCallback onWatch;

  @override
  Widget build(BuildContext context) {
    final d = report;
    final (home, away) = d.score;
    final resultColor = switch (d.result) {
      MatchResult.win => AppColors.success,
      MatchResult.loss => AppColors.error,
      MatchResult.draw => AppColors.textSecondary,
    };
    Widget side(String name) => Expanded(
          child: Text(
            name,
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        );
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              side(teamName),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Text(
                  '$home–$away',
                  style: AppTextStyles.mono(fontSize: 40, fontWeight: FontWeight.w800),
                ),
              ),
              side(d.opponentName),
            ],
          ),
          const SizedBox(height: 6),
          Center(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
              decoration: BoxDecoration(
                color: resultColor.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                d.result.name.toUpperCase(),
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: resultColor, letterSpacing: 1),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Text(summary(d), style: const TextStyle(fontSize: 14)),
          const SizedBox(height: 8),
          Text.rich(
            TextSpan(
              children: [
                const TextSpan(text: 'Why: ', style: TextStyle(fontWeight: FontWeight.w700)),
                TextSpan(text: why(d), style: const TextStyle(color: AppColors.textSecondary)),
              ],
            ),
            style: const TextStyle(fontSize: 13),
          ),
          if (MatchdayReport.isEnabled) ...[
            const SizedBox(height: 14),
            FilledButton.icon(
              onPressed: onWatch,
              icon: const Icon(Icons.play_arrow_rounded),
              label: const Text('Watch the highlights'),
            ),
          ],
        ],
      ),
    );
  }
}

class _GoalRow extends StatelessWidget {
  const _GoalRow({required this.event, required this.report});

  final ReportEvent event;
  final WalletReport report;

  @override
  Widget build(BuildContext context) {
    final color = event.ours ? AppColors.success : AppColors.error;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 44,
            child: Text(
              event.minuteLabel,
              style: AppTextStyles.mono(fontSize: 13, fontWeight: FontWeight.w700, color: color),
            ),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(text: goalTitle(event, report)),
                      if (event.stoppage)
                        const TextSpan(
                          text: '  at the whistle',
                          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w400, color: AppColors.textMuted),
                        ),
                    ],
                  ),
                  style: TextStyle(fontWeight: FontWeight.w800, color: color),
                ),
                const SizedBox(height: 2),
                Text(
                  goalLine(event, report),
                  style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
                ),
              ],
            ),
          ),
          Text(
            '${event.score.$1}–${event.score.$2}',
            style: AppTextStyles.mono(fontSize: 12, color: AppColors.textMuted),
          ),
        ],
      ),
    );
  }
}

/// The wallet's lead over the opponent through the window: lime above the
/// line when the wallet was ahead, red below when it was behind.
class _Momentum extends StatelessWidget {
  const _Momentum({required this.report});

  final WalletReport report;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(height: 96, child: CustomPaint(painter: _MomentumPainter(report.lead))),
        const SizedBox(height: 8),
        Row(
          children: [
            const Text('Kick-off', style: TextStyle(fontSize: 11, color: AppColors.textMuted)),
            const Spacer(),
            Text(
              'Above: you ahead · Below: ${report.opponentInText} ahead',
              style: const TextStyle(fontSize: 11, color: AppColors.textMuted),
            ),
            const Spacer(),
            const Text('Full time', style: TextStyle(fontSize: 11, color: AppColors.textMuted)),
          ],
        ),
      ],
    );
  }
}

class _MomentumPainter extends CustomPainter {
  _MomentumPainter(this.lead);

  final List<double> lead;

  @override
  void paint(Canvas canvas, Size size) {
    final mid = size.height / 2;
    canvas.drawLine(
      Offset(0, mid),
      Offset(size.width, mid),
      Paint()
        ..color = AppColors.border
        ..strokeWidth = 1,
    );
    if (lead.length < 2) return;
    final step = (lead.length / 60).ceil().clamp(1, lead.length);
    final points = [for (var i = 0; i < lead.length; i += step) lead[i]];
    final maxLead = points.fold<double>(1e-9, (m, x) => x.abs() > m ? x.abs() : m);
    final w = size.width / points.length;
    for (var i = 0; i < points.length; i++) {
      final x = points[i];
      final h = (x.abs() / maxLead * (mid - 2)).clamp(1.5, mid - 2);
      final rect = x >= 0
          ? Rect.fromLTWH(i * w + 1, mid - h, w - 2, h)
          : Rect.fromLTWH(i * w + 1, mid, w - 2, h);
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect, const Radius.circular(1.5)),
        Paint()..color = x >= 0 ? AppColors.primary : AppColors.error,
      );
    }
  }

  @override
  bool shouldRepaint(_MomentumPainter old) => old.lead != lead;
}

class _TeamSheet extends StatelessWidget {
  const _TeamSheet({required this.report});

  final WalletReport report;

  @override
  Widget build(BuildContext context) {
    final d = report;
    const head = TextStyle(fontSize: 11, color: AppColors.textMuted, fontWeight: FontWeight.w600);
    Widget num(String text, {Color color = AppColors.textPrimary}) => SizedBox(
          width: 64,
          child: Text(text, textAlign: TextAlign.right, style: AppTextStyles.mono(fontSize: 12, color: color)),
        );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Expanded(child: Text('Token', style: head)),
            const SizedBox(width: 64, child: Text('Value', textAlign: TextAlign.right, style: head)),
            SizedBox(
              width: 64,
              child: Text(d.window == ReportWindow.day ? '24h' : '7d', textAlign: TextAlign.right, style: head),
            ),
            const SizedBox(width: 64, child: Text('vs opp.', textAlign: TextAlign.right, style: head)),
            const SizedBox(width: 28, child: Text('⚽', textAlign: TextAlign.right, style: head)),
          ],
        ),
        const SizedBox(height: 4),
        for (final p in d.players)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              children: [
                _TokenIcon(symbol: p.symbol, image: d.imageFor(p.mint)),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    p.symbol,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                ),
                num(usd(p.usdEnd)),
                num(pct(p.ret), color: _tone(p.ret)),
                num(pct(p.excess), color: _tone(p.excess)),
                SizedBox(
                  width: 28,
                  child: Text(
                    p.goals > 0 ? '${p.goals}' : '',
                    textAlign: TextAlign.right,
                    style: AppTextStyles.mono(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.primary),
                  ),
                ),
              ],
            ),
          ),
        if (d.others.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            'Also held: ${d.others.map((o) => '${o.symbol} (${usd(o.usd)}${o.noHistory ? ', no price history' : ''})').join(', ')}. '
            'The eleven largest holdings play.',
            style: const TextStyle(fontSize: 11, color: AppColors.textMuted),
          ),
        ],
      ],
    );
  }
}

class _TokenIcon extends StatelessWidget {
  const _TokenIcon({required this.symbol, this.image, this.size = 22});

  final String symbol;
  final String? image;
  final double size;

  @override
  Widget build(BuildContext context) {
    final fallback = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: const BoxDecoration(color: AppColors.surfaceElevated, shape: BoxShape.circle),
      child: Text(
        symbol.isEmpty ? '?' : symbol[0],
        style: TextStyle(fontSize: size * 0.45, fontWeight: FontWeight.w700, color: AppColors.textSecondary),
      ),
    );
    final url = image;
    if (url == null || url.isEmpty || url.contains('missing')) return fallback;
    return ClipOval(
      child: Image.network(
        url,
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) => fallback,
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.border),
      ),
      child: child,
    );
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        text,
        style: Theme.of(context).textTheme.titleSmall?.copyWith(
              color: AppColors.textSecondary,
              fontWeight: FontWeight.w600,
              letterSpacing: 0.5,
            ),
      ),
    );
  }
}

class _Attribution extends StatelessWidget {
  const _Attribution();

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => launchUrl(Uri.parse('https://www.coingecko.com/en/api'), mode: LaunchMode.externalApplication),
      child: const Padding(
        padding: EdgeInsets.symmetric(vertical: 4),
        child: Text.rich(
          TextSpan(
            children: [
              TextSpan(text: 'Prices and market data by '),
              TextSpan(
                text: 'CoinGecko API',
                style: TextStyle(color: AppColors.primary, decoration: TextDecoration.underline),
              ),
              TextSpan(text: ' · Wallet read from Solana'),
            ],
          ),
          style: TextStyle(fontSize: 11, color: AppColors.textMuted),
        ),
      ),
    );
  }
}

/// The 3D highlights clip, full screen.
class _HighlightsPage extends StatelessWidget {
  const _HighlightsPage({required this.url});

  final Uri url;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        title: const Text('Highlights'),
      ),
      body: HighlightsView(url: url),
    );
  }
}
