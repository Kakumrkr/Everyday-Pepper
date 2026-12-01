import { Module } from '@nestjs/common';
import { FeedController } from './feed.controller.js';
import { FeedService } from './feed.service.js';
import { ProofController, ProofService } from './proof.controller.js';
import { ReportsController, ReportsService } from './reports.controller.js';

/** The operator feed, the proof of value (S55) and Reports (S73). Needs `AuthModule` (global) and `ConnectionsModule`. */
@Module({
  controllers: [FeedController, ProofController, ReportsController],
  providers: [FeedService, ProofService, ReportsService],
})
export class FeedModule {}
