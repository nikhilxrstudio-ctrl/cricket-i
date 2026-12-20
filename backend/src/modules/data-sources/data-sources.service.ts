import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { PrismaService } from '../../prisma/prisma.service';

const execFileAsync = promisify(execFile);

@Injectable()
export class DataSourcesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const sources = await this.prisma.dataSource.findMany({
      orderBy: { id: 'asc' },
      include: {
        _count: { select: { matches: true, players: true, competitions: true } },
        importJobs: {
          take: 1,
          orderBy: { startedAt: 'desc' },
        },
      },
    });

    const enriched = await Promise.all(
      sources.map(async (s) => {
        const [dateRange, deliveryCount] = await this.prisma.$transaction([
          this.prisma.match.aggregate({
            where: { sourceId: s.id },
            _min: { matchDate: true },
            _max: { matchDate: true },
          }),
          this.prisma.matchDelivery.count({
            where: { match: { sourceId: s.id } },
          }),
        ]);

        return {
          ...s,
          totalDeliveries: deliveryCount,
          availableDateRange: {
            min: dateRange._min.matchDate,
            max: dateRange._max.matchDate,
          },
        };
      }),
    );

    return enriched;
  }

  private resolveReportPath(filename: string): string | null {
    const candidates = [
      path.resolve(process.cwd(), 'data/reports', filename),
      path.resolve(process.cwd(), '../data/reports', filename),
      path.resolve(__dirname, '../../../../data/reports', filename),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  async getLiveAgentState() {
    const statePath = this.resolveReportPath('live_agent_state.json');
    const searchStatePath = this.resolveReportPath('google_live_search_agent_state.json');
    const registryPath = this.resolveReportPath('discovered_sources_registry.json');
    const discoveryRegPath = this.resolveReportPath('cricket_source_discovery_register.json');
    const playerEnrichPath = this.resolveReportPath('player_profile_enrichment_report.json');
    const state = statePath ? JSON.parse(fs.readFileSync(statePath, 'utf-8')) : null;
    const searchAgentState = searchStatePath ? JSON.parse(fs.readFileSync(searchStatePath, 'utf-8')) : null;
    const registry = registryPath ? JSON.parse(fs.readFileSync(registryPath, 'utf-8')) : null;
    const discoveryRegister = discoveryRegPath ? JSON.parse(fs.readFileSync(discoveryRegPath, 'utf-8')) : null;
    const playerProfileEnrichment = playerEnrichPath ? JSON.parse(fs.readFileSync(playerEnrichPath, 'utf-8')) : null;
    const recentRuns = await this.prisma.pythonJobRun.findMany({
      where: { jobName: { in: ['cricket_live_intelligence_agent', 'google_live_cricket_search_agent', 'enrich_players_wikidata', 'enrich_all_players_identity'] } },
      orderBy: { startedAt: 'desc' },
      take: 10,
    });
    const discoveredSources = registry?.sources ? Object.values(registry.sources) : [];
    return {
      available: Boolean(state || searchAgentState || discoveryRegister),
      state,
      searchAgentState,
      discoveredSourcesCount: discoveredSources.length,
      discoveredSources: discoveredSources.slice(0, 20),
      sourceDiscoveryRegister: discoveryRegister?.sources ?? [],
      playerProfileEnrichment,
      recentRuns,
    };
  }

  async triggerLiveAgentRun() {
    const scriptCandidates = [
      path.resolve(process.cwd(), 'data-pipeline/live_agent/cricket_live_intelligence_agent.py'),
      path.resolve(process.cwd(), '../data-pipeline/live_agent/cricket_live_intelligence_agent.py'),
    ];
    const scriptPath = scriptCandidates.find((p) => fs.existsSync(p));
    if (!scriptPath) {
      return { ok: false, error: 'cricket_live_intelligence_agent.py not found' };
    }
    try {
      const { stdout } = await execFileAsync('python', [scriptPath], { timeout: 120000 });
      const parsed = JSON.parse(stdout);
      return { ok: true, output: `Monitored ${parsed.monitoredTotal} matches, updated ${parsed.matchesUpdated}`, summary: parsed };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }
}
