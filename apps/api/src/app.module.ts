import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_PIPE } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { CoreModule } from './core/core.module';
import { JournalKindsModule } from './journal/journal-kinds.module';
import { ReferencesKindsModule } from './references/references-kinds.module';
import { ActionsKindsModule } from './actions/actions-kinds.module';
import { BlocksModule } from './blocks/blocks.module';
import { HealthModule } from './health/health.module';
import { GraphModule } from './core/substrate/graph/graph.module';
import { EventsModule } from './core/substrate/events/events.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { SyncModule } from './sync/sync.module';
import { MediaModule } from './core/storage/media.module';
import { JournalModule } from './journal/journal.module';
import { ReferencesModule } from './references/references.module';
import { GtdModule } from './gtd/gtd.module';
import { AgendaModule } from './actions/agenda.module';
import { ActionsModule } from './actions/actions.module';
import { TimeModule } from './time/time.module';
import { AuthModule } from './auth/auth.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { BrandsModule } from './brands/brands.module';
import { ProjectsModule } from './projects/projects.module';
import { SocialProfilesModule } from './social-profiles/social-profiles.module';
import { PromptsModule } from './prompts/prompts.module';
import { UsageModule } from './core/observability/usage.module';
import { TagsModule } from './core/substrate/tags/tags.module';
// Nest's cron scheduler. The alias it once needed is gone: the module that
// clashed with this name is now TimeModule, which is what it was always about.
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { CapturesModule } from './captures/captures.module';

@Module({
  imports: [
    CapturesModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [`.env.${process.env.NODE_ENV ?? 'development'}.local`, `.env.${process.env.NODE_ENV ?? 'development'}`, '.env.local', '.env'],
    }),
    ScheduleModule.forRoot(),
    // Global in-process pub/sub — the mechanism `AgendaService` uses to
    // announce "an occurrence was completed" without importing (or being
    // imported by) `references/`'s `ReviewAggregateService`, which listens
    // for it. Chosen over a cron for the aggregate's own auto-completion
    // (see `ReviewAggregateService`'s own file comment on why a scheduled
    // poll was considered and rejected 2026-09-16: real latency, wasted
    // ticks against unchanged workspaces) and over a hand-rolled callback
    // registry (this IS the framework's own idiomatic answer to "notify an
    // unknown, possibly-absent listener without a direct dependency" — no
    // reason to reinvent it for one case). `isGlobal: true` so any module
    // can inject `EventEmitter2` without importing this module itself,
    // same convenience `ConfigModule.forRoot({isGlobal: true})` already
    // gives every module for config.
    EventEmitterModule.forRoot(),
    ThrottlerModule.forRoot([
      { name: 'short', ttl: 1000, limit: 20 },
      { name: 'medium', ttl: 60_000, limit: 200 },
    ]),
    PrismaModule,
    CoreModule,
    JournalKindsModule,
    ReferencesKindsModule,
    ActionsKindsModule,
    BlocksModule,
    HealthModule,
    GraphModule,
    TimeModule,
    EventsModule,
    IntegrationsModule,
    SyncModule,
    MediaModule,
    JournalModule,
    ReferencesModule,
    GtdModule,
    AgendaModule,
    ActionsModule,
    AuthModule,
    WorkspacesModule,
    BrandsModule,
    ProjectsModule,
    SocialProfilesModule,
    PromptsModule,
    UsageModule,
    TagsModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      // Strict deliberately. Registered bare, an unknown field in a payload was
      // accepted and ignored, so a client sending the wrong shape got a 2xx and
      // no indication anything was wrong — which is how client and server drift
      // apart without either side noticing.
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
