import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;

/// Web: the clip page in an iframe. It's our own page, so it keeps its origin
/// (it records the clip and may share or download it).
class HighlightsView extends StatefulWidget {
  const HighlightsView({required this.url, super.key});

  final Uri url;

  @override
  State<HighlightsView> createState() => _HighlightsViewState();
}

class _HighlightsViewState extends State<HighlightsView> {
  static var _next = 0;
  late final String _viewType = 'matchday-highlights-${_next++}';

  @override
  void initState() {
    super.initState();
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (int _) {
      return web.HTMLIFrameElement()
        ..src = widget.url.toString()
        ..allow = 'web-share; fullscreen; autoplay'
        ..style.border = '0'
        ..style.width = '100%'
        ..style.height = '100%'
        ..style.backgroundColor = '#000';
    });
  }

  @override
  Widget build(BuildContext context) => HtmlElementView(viewType: _viewType);
}
