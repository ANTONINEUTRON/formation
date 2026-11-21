import { describe, expect, it } from 'vitest';
import { pickSeedWallets } from './seed-candidates.js';
import type { Filters, HoldingRow, WalletPortfolio } from './seed-candidates.js';

const filters: Filters = {
  minUsd: 10,
  maxUsd: 300,
  minStocks: 2,
  maxStocks: 6,
  minHoldingUsd: 5,
  maxOverlap: 0.6,
};

const holding = (
  symbol: string,
  valueUsd: number,
  issuer: HoldingRow['issuer'] = 'xstocks',
): HoldingRow => ({ mint: `${issuer}-${symbol}`, symbol, issuer, valueUsd });

const wallet = (name: string, ...holdings: HoldingRow[]): WalletPortfolio => ({
  wallet: name,
  holdings,
});

describe('pickSeedWallets', () => {
  it('keeps a small portfolio holding both issuers', () => {
    const [picked] = pickSeedWallets(
      [wallet('a', holding('AAPLx', 60), holding('AAPL', 40, 'backpack'))],
      filters,
    );
    expect(picked?.wallet).toBe('a');
    expect(picked?.totalUsd).toBeCloseTo(100);
  });

  it('needs a holding from each issuer', () => {
    const onlyXStocks = pickSeedWallets(
      [wallet('a', holding('AAPLx', 60), holding('MSFTx', 40))],
      filters,
    );
    const onlyBackpack = pickSeedWallets(
      [wallet('b', holding('AAPL', 60, 'backpack'), holding('MSFT', 40, 'backpack'))],
      filters,
    );
    expect(onlyXStocks).toEqual([]);
    expect(onlyBackpack).toEqual([]);
  });

  it('ignores dust instead of counting it as a stock', () => {
    // Two stocks carry weight, one is a sprinkle: it is not part of the basket.
    const [picked] = pickSeedWallets(
      [wallet('a', holding('AAPLx', 60), holding('AAPL', 40, 'backpack'), holding('TSLAx', 1))],
      filters,
    );
    expect(picked?.holdings.map((h) => h.symbol)).toEqual(['AAPLx', 'AAPL']);

    // The Backpack stock is the dust here, so the wallet no longer has both.
    expect(
      pickSeedWallets(
        [wallet('b', holding('AAPLx', 60), holding('MSFTx', 40), holding('AAPL', 1, 'backpack'))],
        filters,
      ),
    ).toEqual([]);
  });

  it('counts a position of exactly the minimum', () => {
    const [picked] = pickSeedWallets(
      [wallet('a', holding('AAPLx', 20), holding('AAPL', 5, 'backpack'))],
      filters,
    );
    expect(picked?.totalUsd).toBeCloseTo(25);
  });

  it('rejects the sprinkling of a farm wallet', () => {
    const farm = wallet(
      'farm',
      holding('AAPLx', 6),
      holding('TSLAx', 5),
      holding('GMEx', 5),
      holding('AAPL', 5, 'backpack'),
      holding('NVDA', 5, 'backpack'),
      holding('AMZN', 5, 'backpack'),
      holding('META', 5, 'backpack'),
    );
    expect(pickSeedWallets([farm], filters)).toEqual([]);
  });

  it('keeps the bottom of the band and drops what is too rich', () => {
    const atFloor = wallet('a', holding('AAPLx', 5), holding('AAPL', 5, 'backpack'));
    const tooRich = wallet('b', holding('AAPLx', 290), holding('AAPL', 40, 'backpack'));
    expect(pickSeedWallets([atFloor, tooRich], filters).map((p) => p.wallet)).toEqual(['a']);
  });

  it('keeps one wallet per portfolio, so a farm cluster cannot fill the ladder', () => {
    const picked = pickSeedWallets(
      [
        wallet('s1', holding('AAPLx', 40), holding('AAPL', 40, 'backpack'), holding('NVDAx', 20)),
        wallet('s2', holding('AAPLx', 35), holding('AAPL', 35, 'backpack'), holding('NVDAx', 15)),
        wallet('s3', holding('MSFTx', 50), holding('MSFT', 50, 'backpack'), holding('SPYx', 20)),
      ],
      filters,
    );
    expect(picked.map((p) => p.wallet)).toEqual(['s3', 's1']);
  });

  it('orders by size, then by the simpler basket, then by address', () => {
    const picked = pickSeedWallets(
      [
        wallet('b', holding('GMEx', 30), holding('GME', 30, 'backpack')),
        wallet('a', holding('MSFTx', 30), holding('MSFT', 30, 'backpack')),
        wallet('c', holding('AAPLx', 30), holding('AAPL', 30, 'backpack'), holding('TSLAx', 30)),
      ],
      filters,
    );
    // c is bigger; a and b tie on size and stock count, so the address decides.
    expect(picked.map((p) => p.wallet)).toEqual(['c', 'a', 'b']);
  });

  it('counts a wallet once even if it appears twice', () => {
    const portfolio = wallet('a', holding('AAPLx', 30), holding('AAPL', 30, 'backpack'));
    expect(pickSeedWallets([portfolio, portfolio], filters)).toHaveLength(1);
  });
});
