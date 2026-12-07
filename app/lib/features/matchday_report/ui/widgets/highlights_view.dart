/// The 3D highlights clip, which runs in the browser (three.js), embedded in
/// the app: an iframe on web, a WebView on Android.
///
/// The conditional export keeps `package:web` out of the Android build and
/// `webview_flutter` out of the web one. Both files define [HighlightsView].
library;

export 'package:formation/features/matchday_report/ui/widgets/highlights_view_io.dart'
    if (dart.library.js_interop) 'package:formation/features/matchday_report/ui/widgets/highlights_view_web.dart';
