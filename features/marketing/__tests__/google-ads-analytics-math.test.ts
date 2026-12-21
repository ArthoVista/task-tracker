import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeKpiSummary,
  computePreviousPeriod,
  computeDeltaPct,
  computeMonthEndSpendProjection,
  csvEscape,
  buildCampaignPerformanceCsv,
  buildDateWiseMetricsCsv,
} from '../lib/google-ads/analytics-math';
import type { MarketingCampaignDTO } from '../types';

describe('Google Ads Analytics Math', () => {
  it('computes accurate KPI summary for normal values', () => {
    const kpi = computeKpiSummary({
      spendPaise: 144230,
      impressions: 1200,
      clicks: 60,
      conversions: 5,
    });
    assert.equal(kpi.spendPaise, 144230);
    assert.equal(kpi.impressions, 1200);
    assert.equal(kpi.clicks, 60);
    assert.equal(kpi.conversions, 5);
    assert.equal(kpi.ctrPct, 5);
    assert.equal(kpi.avgCpcPaise, 2404);
    assert.ok(Math.abs(kpi.conversionRatePct - (5 / 60) * 100) < 0.0001);
    assert.equal(kpi.costPerConversionPaise, 28846);
  });

  it('handles zero denominators safely without NaN or Infinity', () => {
    const kpi = computeKpiSummary({
      spendPaise: 50000,
      impressions: 0,
      clicks: 0,
      conversions: 0,
    });
    assert.equal(kpi.ctrPct, 0);
    assert.equal(kpi.avgCpcPaise, 0);
    assert.equal(kpi.conversionRatePct, 0);
    assert.equal(kpi.costPerConversionPaise, 0);
  });

  it('computes exact previous equivalent period', () => {
    const prev = computePreviousPeriod('2026-12-10', '2026-12-16');
    assert.deepEqual(prev, {
      from: '2026-12-03',
      to: '2026-12-09',
      days: 7,
    });

    const singleDay = computePreviousPeriod('2026-12-16', '2026-12-16');
    assert.deepEqual(singleDay, {
      from: '2026-12-15',
      to: '2026-12-15',
      days: 1,
    });
  });

  it('returns null for invalid previous period ranges', () => {
    assert.equal(computePreviousPeriod('2026-12-20', '2026-12-10'), null);
    assert.equal(computePreviousPeriod('invalid', '2026-12-10'), null);
  });

  it('computes percentage deltas and returns null on zero or invalid baseline', () => {
    assert.equal(computeDeltaPct(150, 100), 50);
    assert.equal(computeDeltaPct(75, 100), -25);
    assert.equal(computeDeltaPct(100, 0), null);
    assert.equal(computeDeltaPct(100, -10), null);
    assert.equal(computeDeltaPct(100, Number.NaN), null);
  });

  it('computes month-end spend projection strictly from recorded daily average', () => {
    const proj = computeMonthEndSpendProjection({
      actualSpendPaise: 100000,
      recordedDays: 10,
      referenceDate: new Date('2026-12-21T00:00:00Z'),
    });
    assert.equal(proj.daysInMonth, 31);
    assert.equal(proj.dailyAvgPaise, 10000);
    assert.equal(proj.projectedMonthEndPaise, 310000);

    const emptyProj = computeMonthEndSpendProjection({
      actualSpendPaise: 0,
      recordedDays: 0,
      referenceDate: new Date('2026-02-10T00:00:00Z'),
    });
    assert.equal(emptyProj.daysInMonth, 28);
    assert.equal(emptyProj.dailyAvgPaise, 0);
    assert.equal(emptyProj.projectedMonthEndPaise, 0);
  });

  it('escapes CSV values and neutralizes formula injection', () => {
    assert.equal(csvEscape('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
    assert.equal(csvEscape('+cmd|calc'), `"'+cmd|calc"`);
    assert.equal(csvEscape('-123'), `"'-123"`);
    assert.equal(csvEscape('@user'), `"'@user"`);
    assert.equal(csvEscape('Hello "World"'), `"Hello ""World"""`);
  });

  it('builds campaign performance and date-wise CSV exports', () => {
    const sampleCampaign = {
      id: 'cmp_1',
      code: 'CMP-1',
      externalCampaignId: '123456',
      name: '=Injected Campaign',
      status: 'ACTIVE',
      currency: 'INR',
      impressions: 1000,
      clicks: 50,
      actualSpendPaise: 125000,
      conversionsCount: 5,
    } as MarketingCampaignDTO;

    const campaignCsv = buildCampaignPerformanceCsv([sampleCampaign]);
    const lines = campaignCsv.split('\r\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].includes('"Conv Rate (%)"'));
    assert.ok(lines[0].includes('"Cost/Conv (INR)"'));
    assert.ok(lines[1].startsWith(`"'=Injected Campaign"`));
    assert.ok(lines[1].includes('"5.00"'));
    assert.ok(lines[1].includes('"25.00"'));
    assert.ok(lines[1].includes('"1250.00"'));
    assert.ok(lines[1].includes('"10.00"'));
    assert.ok(lines[1].includes('"250.00"'));

    const dailyCsv = buildDateWiseMetricsCsv([
      {
        date: '2026-12-16',
        impressions: 500,
        clicks: 25,
        spendPaise: 50000,
        conversions: 2,
      },
    ]);
    const dailyLines = dailyCsv.split('\r\n');
    assert.equal(dailyLines.length, 2);
    assert.ok(dailyLines[0].includes('"Date"'));
    assert.ok(dailyLines[1].includes('"2026-12-16"'));
    assert.ok(dailyLines[1].includes('"500.00"'));
    assert.ok(dailyLines[1].includes('"250.00"'));
  });
});
