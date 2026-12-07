import { Module } from '@nestjs/common';
import { MatchdayAssetsService } from './assets.service.js';
import { coingeckoProvider, COINGECKO } from './coingecko/coingecko.provider.js';
import { MatchdayPlayController } from './play.controller.js';
import { MatchdayPlayService } from './play.service.js';
import { MatchdayPricesService } from './prices.service.js';
import { MatchdayReportService } from './report.service.js';

/**
 * Matchday leagues (Long Tail hackathon, built from 2026-12-01): head-to-head
 * matches each US session, scored against a CoinGecko-priced market.
 */
@Module({
  controllers: [MatchdayPlayController],
  providers: [coingeckoProvider, MatchdayAssetsService, MatchdayPricesService, MatchdayPlayService, MatchdayReportService],
  exports: [COINGECKO, MatchdayAssetsService, MatchdayPricesService],
})
export class MatchdayModule {}
