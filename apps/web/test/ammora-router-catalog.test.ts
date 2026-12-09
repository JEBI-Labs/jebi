import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOfferedCurves } from '../../../contracts/scripts/lib/ammora-live';

const now = Date.parse('2026-12-09T12:00:00Z');
const curve = { curve: '0x1111111111111111111111111111111111111111', label: 'Example', createdBlock: 41 };
const catalog = { source: 'live', refreshedAt: '2026-12-09T11:45:00Z', curves: [curve] };

function fixture(body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body)));
  return fetchOfferedCurves('https://jebi.example', now);
}

afterEach(() => vi.unstubAllGlobals());

describe('live Ammora router audit input', () => {
  it('accepts a fresh live catalog', async () => {
    await expect(fixture(catalog)).resolves.toEqual({ curves: [curve] });
  });

  it.each(['2026-12-09T11:14:59Z', '2026-12-09T12:02:00Z', null])('rejects an unusable timestamp %s', async (refreshedAt) => {
    await expect(fixture({ ...catalog, refreshedAt })).resolves.toMatchObject({ curves: [], note: expect.stringContaining('timestamp') });
  });

  it('does not treat a static catalog as up to date', async () => {
    await expect(fixture({ ...catalog, source: 'static' })).resolves.toMatchObject({ curves: [], note: expect.stringContaining('not available') });
  });

  it('fails the audit when an entry is malformed', async () => {
    await expect(fixture({ ...catalog, curves: [curve, { ...curve, createdBlock: -1 }] })).resolves.toMatchObject({ curves: [], note: expect.stringContaining('invalid curves') });
  });
});
