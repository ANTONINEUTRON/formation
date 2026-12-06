import { Module } from '@nestjs/common';
import { MatchdayAssetsService } from './assets.service.js';
import { coingeckoProvider, COINGECKO } from './coingecko/coingecko.provider.js';
import { MatchdayPricesService } from './prices.service.js';

/**
 * Matchday leagues (Long Tail hackathon, built from 2026-12-01): head-to-head
 * matches each US session, scored against a CoinGecko-priced market.
 */
@Module({
  providers: [coingeckoProvider, MatchdayAssetsService, MatchdayPricesService],
  exports: [COINGECKO, MatchdayAssetsService, MatchdayPricesService],
})
export class MatchdayModule {}
