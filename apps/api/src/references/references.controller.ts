import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { IsString, IsOptional, IsArray, IsISO8601 } from 'class-validator';
import { ReferencesService } from './references.service';
import { ReviewAggregateService } from './review-aggregate.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AccessTokenPayload } from '@samuelaure/nau-types';
import type { Attachment } from '@nau/references';

/**
 * References' own decision, per `ReviewAggregateSpec`
 * (`packages/actions/src/relations/references/contract.ts`) — the
 * blueprint's worked example (`tmp/references-blueprint.md` §3.1): a daily
 * background recurrence, re-evaluated once a day, so the aggregate's own
 * overdue check stays current without a person ever configuring it.
 */
const REVIEW_AGGREGATE_SPEC = { text: 'Revisar referencias', recurrence: 'FREQ=DAILY' };

export class CreateNoteBody {
  @IsString()
  @IsOptional()
  title?: string | null;

  @IsString()
  @IsOptional()
  content?: string;

  @IsArray()
  @IsOptional()
  attachments?: Attachment[];

  @IsString()
  @IsOptional()
  parentId?: string | null;

  @IsString()
  @IsOptional()
  workspaceId?: string;
}

export class UpdateNoteBody {
  @IsString()
  @IsOptional()
  title?: string | null;

  @IsString()
  @IsOptional()
  content?: string;

  @IsArray()
  @IsOptional()
  attachments?: Attachment[];
}

export class ElevateNoteBody {
  @IsISO8601()
  anchor!: string;

  @IsString()
  @IsOptional()
  recurrence?: string | null;
}

@Controller('references/notes')
@UseGuards(JwtAuthGuard)
export class ReferencesController {
  constructor(
    private readonly references: ReferencesService,
    private readonly reviewAggregate: ReviewAggregateService,
  ) {}

  @Post()
  async create(@CurrentUser() user: AccessTokenPayload, @Body() body: CreateNoteBody) {
    const ws = body.workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');

    return this.references.createNote({
      userId: user.sub,
      workspaceId: ws,
      title: body.title,
      content: body.content,
      attachments: body.attachments,
      parentId: body.parentId,
      source: 'app',
    });
  }

  @Get()
  async list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('workspaceId') workspaceId?: string,
    @Query('parentId') parentId?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');

    return this.references.listNotes(user.sub, ws, {
      parentId,
      take: parseTake(take),
      skip: parseSkip(skip),
    });
  }

  /**
   * Whether "Revisar referencias" should be alive right now — and, if so,
   * lazily creates it (per the contract's "open question 1": on the first
   * simple active note that needs it, never an explicit setup step). A
   * caller (Actions' own agenda tab, eventually) polls this rather than
   * assuming the aggregate item already exists — it may not, the very first
   * time a workspace has an overdue note at all.
   *
   * Routed under `references/notes` alongside everything else in this
   * controller (not a new top-level path) — this endpoint is still
   * References' own question to answer, per the module split the contract
   * already settled; only the write it triggers reaches into the
   * cross-module relation service.
   *
   * Declared BEFORE `:id` below — Nest matches routes in declaration order,
   * and `review-aggregate` would otherwise be swallowed by `:id` (`id ===
   * 'review-aggregate'`), a real bug caught before it shipped by checking
   * Nest's own matching order rather than assuming route specificity wins.
   */
  @Get('review-aggregate')
  async getReviewAggregate(@CurrentUser() user: AccessTokenPayload, @Query('workspaceId') workspaceId?: string) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');

    const pending = await this.references.hasPendingReviewAggregate(user.sub, ws);
    if (!pending) return { pending: false, blockId: null };

    const block = await this.reviewAggregate.ensureAggregate(user.sub, ws, REVIEW_AGGREGATE_SPEC);
    return { pending: true, blockId: block.id };
  }

  /**
   * The 'explicit' completion path (`ReviewAggregateCompletionCause`) —
   * marks "Revisar referencias" done by hand while some notes may remain
   * overdue, per `review-intent.ts`'s own invariant: never marks any note
   * itself as reviewed, only the aggregate's own completion event. Same
   * declaration-order reasoning as `review-aggregate` above — must precede
   * `:id`.
   */
  @Post('review-aggregate/complete')
  async completeReviewAggregate(@CurrentUser() user: AccessTokenPayload, @Query('workspaceId') workspaceId?: string) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    return this.reviewAggregate.complete(user.sub, ws);
  }

  @Get(':id')
  async get(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    return this.references.getNote(user.sub, ws, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() body: UpdateNoteBody,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    return this.references.updateNote(user.sub, ws, id, body);
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    await this.references.deleteNote(user.sub, ws, id);
    return { success: true };
  }

  /**
   * Elevates this note's review — gives it its own visible row in Actions.
   * `anchor`/`recurrence` are the note's OWN review plan going forward (a
   * punctual OR recurring review, independent of elevation itself) —
   * mirrors `UpsertPlanningInput`'s own shape (`PATCH /time/planning`)
   * rather than inventing a second planning vocabulary for this one case.
   */
  @Post(':id/elevate')
  async elevate(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Body() body: ElevateNoteBody,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    return this.reviewAggregate.elevateNote(user.sub, ws, id, {
      anchor: new Date(body.anchor),
      recurrence: body.recurrence,
    });
  }

  /**
   * De-elevates this note — see `ReviewAggregateService.unelevateNote`'s own
   * comment for what deliberately does NOT happen here (the satellite
   * `actions.item` is left in place, and this does not give the note a
   * direct `Planning` on its own — a separate `PATCH /time/planning` call
   * does that, if the caller wants the note to stay active).
   */
  @Delete(':id/elevate')
  async unelevate(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const ws = workspaceId ?? user.workspaceId;
    if (!ws) throw new BadRequestException('workspaceId is required');
    return this.reviewAggregate.unelevateNote(user.sub, ws, id);
  }
}

/**
 * Rejects an unparseable page size rather than letting it reach Prisma as
 * `NaN` — same discipline `journal-read.controller.ts`'s `parseLimit`
 * applies to its own `limit` param (nau#113). A bad `take` falling through
 * as `undefined` would return the unbounded default, which reads as a
 * working query rather than a rejected one.
 */
function parseTake(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
    throw new BadRequestException('`take` must be an integer between 1 and 500');
  }
  return parsed;
}

/** Same reasoning as `parseTake`, for the offset rather than the page size. */
function parseSkip(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new BadRequestException('`skip` must be a non-negative integer');
  }
  return parsed;
}
