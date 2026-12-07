import { readFile } from 'node:fs/promises';
import { BadRequestException, Controller, Get, Header, Inject, NotFoundException, Param, Query } from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import { CONFIG } from '../core/config.js';
import type { AppConfig } from '../core/config.js';
import { MatchdayPlayService } from './play.service.js';
import { MatchdayReportService, OPPONENTS, type Opponent, type ReportWindow } from './report.service.js';

const PAGE = new URL('../../public/matchday-play.html', import.meta.url);
const REPORT_PAGE = new URL('../../public/matchday-report.html', import.meta.url);
const GAME = new URL('../../public/matchday-game.js', import.meta.url);
/** three.js r170 (MIT), served by us so the game never waits on a CDN. */
const THREE_JS = new URL('../../public/vendor/three.module.min.js', import.meta.url);

/**
 * The browser-safe engine modules the page imports, by URL path under
 * /matchday. They only import each other (server imports are type-only).
 */
const MODULES: Record<string, URL> = {
  'config.js': new URL('./config.js', import.meta.url),
  'engine/moments.js': new URL('./engine/moments.js', import.meta.url),
  'engine/match.js': new URL('./engine/match.js', import.meta.url),
  'engine/market.js': new URL('./engine/market.js', import.meta.url),
  'engine/stats.js': new URL('./engine/stats.js', import.meta.url),
};

function checkWallet(wallet: string): string {
  try {
    return new PublicKey(wallet).toBase58();
  } catch {
    throw new BadRequestException('Not a Solana address');
  }
}

/**
 * The play-when-you-want prototype. Test instance only: every route is a 404
 * unless MATCHDAY_ENABLED is set.
 */
@Controller('matchday')
export class MatchdayPlayController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly play: MatchdayPlayService,
    private readonly reports: MatchdayReportService,
  ) {}

  private gate() {
    if (!this.config.matchdayEnabled) throw new NotFoundException();
  }

  @Get('play')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-cache')
  async page(): Promise<string> {
    this.gate();
    return readFile(PAGE, 'utf8');
  }

  @Get('game.js')
  @Header('content-type', 'text/javascript; charset=utf-8')
  @Header('cache-control', 'no-cache')
  async gameModule() {
    this.gate();
    return readFile(GAME, 'utf8');
  }

  @Get('vendor/three.js')
  @Header('content-type', 'text/javascript; charset=utf-8')
  @Header('cache-control', 'public, max-age=604800, immutable')
  async three() {
    this.gate();
    return readFile(THREE_JS, 'utf8');
  }

  @Get('config.js')
  @Header('content-type', 'text/javascript; charset=utf-8')
  async config_() {
    this.gate();
    return readFile(MODULES['config.js'], 'utf8');
  }

  @Get('engine/:file')
  @Header('content-type', 'text/javascript; charset=utf-8')
  async engine(@Param('file') file: string) {
    this.gate();
    const url = MODULES[`engine/${file}`];
    if (!url) throw new NotFoundException();
    return readFile(url, 'utf8');
  }

  @Get('pool')
  async pool() {
    this.gate();
    return this.play.getPool();
  }

  @Get('demo-managers')
  async demoManagers() {
    this.gate();
    return this.play.demoManagers();
  }

  @Get('report')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-cache')
  async reportPage(): Promise<string> {
    this.gate();
    return readFile(REPORT_PAGE, 'utf8');
  }

  /** A wallet's Matchday Report: ?window=1d|7d&vs=market|sol|btc|eth. */
  @Get('report/:wallet')
  async report(@Param('wallet') wallet: string, @Query('window') window = '1d', @Query('vs') vs = 'market') {
    this.gate();
    const address = checkWallet(wallet);
    if (window !== '1d' && window !== '7d') throw new BadRequestException('window must be 1d or 7d');
    if (!(vs in OPPONENTS)) throw new BadRequestException(`vs must be one of ${Object.keys(OPPONENTS).join(', ')}`);
    try {
      return await this.reports.report(address, window as ReportWindow, vs as Opponent);
    } catch (e) {
      if (e instanceof Error && /No priced tokens|No price history|None of these holdings|Not enough price history/.test(e.message)) {
        throw new BadRequestException(e.message);
      }
      throw e;
    }
  }

  @Get('league/:wallet')
  async league(@Param('wallet') wallet: string, @Query('name') name?: string) {
    this.gate();
    const address = checkWallet(wallet);
    return this.play.league(address, (name ?? '').trim().slice(0, 24) || `${address.slice(0, 4)}…${address.slice(-4)}`);
  }
}
