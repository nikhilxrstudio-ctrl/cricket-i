import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ValidationDedupService } from './validation-dedup.service';

export interface ParsedRssItem {
  title: string;
  link: string;
  description: string;
  pubDate: string | null;
  guid: string | null;
}

@Injectable()
export class RssConnectorService {
  private readonly logger = new Logger(RssConnectorService.name);
  private readonly rssUrl = 'https://feeds.bbci.co.uk/sport/cricket/rss.xml';

  constructor(
    private readonly prisma: PrismaService,
    private readonly dedup: ValidationDedupService,
  ) {}

  private decodeXmlEntities(text: string): string {
    return text
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/<[^>]+>/g, '')
      .trim();
  }

  private extractTag(block: string, tag: string): string {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    return m ? this.decodeXmlEntities(m[1]) : '';
  }

  parseRssXml(xml: string): ParsedRssItem[] {
    const items: ParsedRssItem[] = [];
    const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
    for (const block of itemMatches.slice(0, 40)) {
      const title = this.extractTag(block, 'title');
      const link = this.extractTag(block, 'link');
      if (!title || !link) continue;
      items.push({
        title,
        link,
        description: this.extractTag(block, 'description'),
        pubDate: this.extractTag(block, 'pubDate') || null,
        guid: this.extractTag(block, 'guid') || null,
      });
    }
    return items;
  }

  async collectLiveRssFeed(): Promise<{
    httpStatus: number | null;
    itemsParsed: number;
    inserted: number;
    duplicatesPrevented: number;
    conflictsDetected: number;
    error: string | null;
  }> {
    const source = await this.prisma.ciSource.findUnique({ where: { code: 'bbc_sport_cricket_rss' } });
    if (!source || !source.enabled) {
      return {
        httpStatus: null,
        itemsParsed: 0,
        inserted: 0,
        duplicatesPrevented: 0,
        conflictsDetected: 0,
        error: source ? 'SOURCE_DISABLED' : 'SOURCE_NOT_FOUND',
      };
    }

    try {
      const res = await fetch(this.rssUrl, {
        headers: { 'User-Agent': 'CricketIntelligenceBot/1.0 (+local-dev-research)' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        const msg = `HTTP_${res.status}`;
        await this.prisma.ciSource.update({
          where: { id: source.id },
          data: { lastErrorAt: new Date(), lastErrorMessage: msg, reliabilityStatus: 'DEGRADED' },
        });
        return { httpStatus: res.status, itemsParsed: 0, inserted: 0, duplicatesPrevented: 0, conflictsDetected: 0, error: msg };
      }

      const xml = await res.text();
      const items = this.parseRssXml(xml);
      let inserted = 0;
      let dups = 0;
      let conflicts = 0;

      for (const it of items) {
        const parsedDate = it.pubDate && !Number.isNaN(Date.parse(it.pubDate)) ? new Date(it.pubDate).toISOString() : undefined;
        const r = await this.dedup.ingestWithDedupAndConflictCheck({
          sourceId: source.id,
          canonicalKey: `news:${it.link.split('?')[0].toLowerCase()}`,
          entityType: 'NEWS',
          externalId: it.guid ?? it.link,
          sourceUrl: it.link,
          publishedAt: parsedDate,
          payload: {
            title: it.title,
            summary: it.description.slice(0, 500),
            publisher: 'BBC Sport Cricket',
            licenceNote: 'RSS headline/metadata attribution only — full article NOT stored.',
          },
          aiAssisted: false,
          confidenceScore: 0.75,
        });
        if (r.outcome === 'INSERTED') inserted += 1;
        else if (r.outcome === 'DUPLICATE_PREVENTED') dups += 1;
        else if (r.outcome === 'CONFLICT_DETECTED') conflicts += 1;
      }

      await this.prisma.ciSource.update({
        where: { id: source.id },
        data: { lastSuccessAt: new Date(), lastErrorMessage: null, reliabilityStatus: 'SINGLE_SOURCE' },
      });

      this.logger.log(`RSS collection OK: parsed=${items.length}, new=${inserted}, dups=${dups}, conflicts=${conflicts}`);
      return {
        httpStatus: res.status,
        itemsParsed: items.length,
        inserted,
        duplicatesPrevented: dups,
        conflictsDetected: conflicts,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'RSS_FETCH_FAILED';
      await this.prisma.ciSource.update({
        where: { id: source.id },
        data: { lastErrorAt: new Date(), lastErrorMessage: msg.slice(0, 250) },
      });
      this.logger.warn(`RSS collection failed: ${msg}`);
      return { httpStatus: null, itemsParsed: 0, inserted: 0, duplicatesPrevented: 0, conflictsDetected: 0, error: msg };
    }
  }
}
