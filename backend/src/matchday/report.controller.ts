import { readFile } from 'node:fs/promises';
import { BadRequestException, Controller, Get, Header, Inject, NotFoundException, Param, Query } from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import { CONFIG } from '../core/config.js';
import type { AppConfig } from '../core/config.js';
import { MatchdayReportService, OPPONENTS, type Opponent, type ReportWindow } from './report.service.js';

const REPORT_PAGE = new URL('../../public/matchday-report.html', import.meta.url);
const GAME = new URL('../../public/matchday-game.js', import.meta.url);
/** three.js r170 (MIT), served by us so the clip never waits on a CDN. */
const THREE_JS = new URL('../../public/vendor/three.module.min.js', import.meta.url);

function checkWallet(wallet: string): string {
  try {
    return new PublicKey(wallet).toBase58();
  } catch {
    throw new BadRequestException('Not a Solana address');
  }
}

/**
 * The Matchday Report: the page, its 3D clip module and the report API. Test
 * instance only: every route is a 404 unless MATCHDAY_ENABLED is set.
 */
@Controller('matchday')
export class MatchdayReportController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly reports: MatchdayReportService,
  ) {}

  private gate() {
    if (!this.config.matchdayEnabled) throw new NotFoundException();
  }

  @Get('report')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-cache')
  async reportPage(): Promise<string> {
    this.gate();
    return readFile(REPORT_PAGE, 'utf8');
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

  /** Sample wallets for the page: Formation's seed managers. */
  @Get('demo-managers')
  async demoManagers() {
    this.gate();
    return this.reports.demoManagers();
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
}
