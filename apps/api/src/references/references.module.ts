import { Module } from '@nestjs/common';
import { ReferencesService } from './references.service';
import { ReviewAggregateService } from './review-aggregate.service';
import { ReferencesController } from './references.controller';
import { EventsModule } from '../core/substrate/events/events.module';
import { TimeModule } from '../time/time.module';

/**
 * `ScopedPrismaService` and `SubstrateService` come from `CoreModule`, which
 * is `@Global()` — nothing to import here for either. This relation reaches
 * the substrate through the scope and the registry, never through a service
 * outside itself, same discipline `JournalModule` follows post-nau#92.
 *
 * `EventsModule`/`TimeModule` are for `ReviewAggregateService` — the
 * `(References)·(Actions)` review-aggregate relation (nau#120). Neither is
 * `ActionsModule`: `boundaries.spec.ts`'s "no domain module imports a
 * sibling domain module" rule forbids that, so `ReviewAggregateService`
 * reconstructs its `actions.item` write directly via `SubstrateService` +
 * the published `@nau/actions` package instead — see that service's own
 * file comment.
 */
@Module({
  imports: [EventsModule, TimeModule],
  controllers: [ReferencesController],
  providers: [ReferencesService, ReviewAggregateService],
  exports: [ReferencesService, ReviewAggregateService],
})
export class ReferencesModule {}
