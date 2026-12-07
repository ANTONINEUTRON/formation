import { Module } from '@nestjs/common';
import { MatchdayAssetsService } from './assets.service.js';
import { coingeckoProvider, COINGECKO } from './coingecko/coingecko.provider.js';
import { MatchdayPricesService } from './prices.service.js';
import { MatchdayReportController } from './report.controller.js';
import { MatchdayReportService } from './report.service.js';

/**
 * Matchday (Long Tail hackathon, built from 2026-12-01): the Matchday Report,
 * a wallet's day or week told as a football match against a CoinGecko-priced
 * opponent, plus the CoinGecko asset and price recorders behind it.
 */
@Module({
  controllers: [MatchdayReportController],
  providers: [coingeckoProvider, MatchdayAssetsService, MatchdayPricesService, MatchdayReportService],
  exports: [COINGECKO, MatchdayAssetsService, MatchdayPricesService],
})
export class MatchdayModule {}
