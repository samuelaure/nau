import { Controller, Get, Post, Body, Query, UseGuards, BadRequestException } from '@nestjs/common';
import { IsString, IsOptional, IsNotEmpty, IsBoolean, IsArray } from 'class-validator';
import { AgendaService } from './agenda.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AccessTokenPayload } from '@samuelaure/nau-types';

/**
 * The Gregorian scales an agenda can be drawn at.
 *
 * Named for the scale rather than for the rhythm — 'day' rather than 'daily' —
 * because a scale is a division of time, not a frequency. The two vocabularies
 * used to coexist, one on each side of the wire, and translating between them
 * was pure ceremony.
 */
const SCALES = ['day', 'week', 'month', 'quarter', 'year'] as const;

export class SetCompletionDto {
  @IsString()
  @IsNotEmpty()
  blockId!: string;

  @IsString()
  @IsNotEmpty()
  occurrenceAt!: string;

  @IsBoolean()
  @IsOptional()
  done?: boolean;
}

export class ReorderDto {
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsArray()
  @IsString({ each: true })
  blockIds!: string[];
}

@Controller('agenda')
@UseGuards(JwtAuthGuard)
export class AgendaController {
  constructor(private readonly agenda: AgendaService) {}

  /**
   * One period, or a span of them.
   *
   * `from`/`to` answers the view that lists a run of periods at once, which is
   * how home works — asking period by period would be one request per day on
   * screen. `period` still matters there: it says at what granularity carry-over
   * should match, since an action deferred to a month belongs in the month view
   * and not in today's list.
   */
  @Get()
  async forPeriod(
    @CurrentUser() user: AccessTokenPayload,
    @Query('date') date: string,
    @Query('scale') scale: string = 'day',
    @Query('workspaceId') workspaceId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    /**
     * Passed through, not validated against a fixed list: `SCALES` above is
     * Gregorian-only because Gregorian is the only system implemented today
     * (tmp/blueprint-time.md §9-10) — writing a multi-system whitelist here
     * would be validating against systems that don't exist yet. An unknown
     * system already fails safe further down: `SystemRegistry.find` returns
     * `null` and `OccurrencesService.inView` returns `[]` rather than
     * throwing (nau#64's own change). Accepted now, ahead of a second
     * system actually landing, so the client doesn't need a second round
     * trip through this controller once one does.
     */
    @Query('system') system?: string,
    /**
     * Samuel, 2026-09-11: rolled-up sub-period items (a day's action inside
     * a week view, a daily habit inside a month view) should be hidden by
     * default, behind an explicit opt-in — see `OccurrencesService.ViewQuery`'s
     * own comment on why the default flipped rather than staying
     * opt-out. Query strings arrive as text; only the literal `'true'` turns
     * it on, so an absent, empty, or malformed value all safely mean "off".
     */
    @Query('includeSubPeriods') includeSubPeriods?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    if (!SCALES.includes(scale as (typeof SCALES)[number])) {
      throw new BadRequestException(`scale must be one of ${SCALES.join(', ')}`);
    }
    const includeSub = includeSubPeriods === 'true';

    if (from && to) {
      return this.agenda.forRange({
        userId: user.sub,
        workspaceId: ws,
        from,
        to,
        scale,
        system,
        includeSubPeriods: includeSub,
      });
    }

    return this.agenda.forPeriod({
      userId: user.sub,
      workspaceId: ws,
      scale,
      system,
      date: date || new Date().toISOString(),
      includeSubPeriods: includeSub,
    });
  }

  /** What has no period at all. See AgendaService.nextActions. */
  @Get('next')
  async nextActions(
    @CurrentUser() user: AccessTokenPayload,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    return this.agenda.nextActions({ userId: user.sub, workspaceId: ws });
  }

  @Post('complete')
  async setCompletion(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: SetCompletionDto,
  ) {
    if (!body.blockId || !body.occurrenceAt) {
      throw new BadRequestException('blockId and occurrenceAt are required');
    }
    return this.agenda.setCompletion({
      userId: user.sub,
      blockId: body.blockId,
      occurrenceAt: body.occurrenceAt,
      done: body.done !== false,
    });
  }

  @Post('reorder')
  async reorder(
    @CurrentUser() user: AccessTokenPayload,
    @Body() body: ReorderDto,
  ) {
    const ws = body.workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    if (!Array.isArray(body.blockIds) || body.blockIds.length === 0) {
      throw new BadRequestException('blockIds must be a non-empty array');
    }
    return this.agenda.reorder({ userId: user.sub, workspaceId: ws, blockIds: body.blockIds });
  }
}
