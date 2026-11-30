import {
  acknowledgeSetupReview,
  addTimeOff,
  countBookedVisitsIn,
  createService,
  createStaffMember,
  getBookingRules,
  getRuleDefaults,
  getSetupReview,
  getWorkingHours,
  listServices,
  listStaff,
  listTimeOff,
  removeTimeOff,
  replaceBookingRules,
  replaceWorkingHours,
  updateService,
  updateStaffMember,
} from '@pepper/appointments';
import type {
  BookingRulesInput,
  BookingRulesResponse,
  Service,
  ServiceId,
  ServiceInput,
  SetupReview,
  StaffMember,
  StaffMemberId,
  StaffMemberInput,
  TimeOff,
  TimeOffCreated,
  TimeOffId,
  TimeOffInput,
  TimeOffQuery,
  WeeklyHours,
  WeeklyHoursInput,
} from '@pepper/contracts';
import { proposeDayReplanIn } from '@pepper/ai';
import { systemClock, type Actor, type TenantContext } from '@pepper/core';
import type { Database } from '@pepper/db';
import { currentRequestContext, DATABASE } from '@pepper/runtime';
import { templateRuleDefaults } from '@pepper/templates';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ChatService } from '../chat/chat.service.js';

/**
 * The appointments module's services for a request: binds the database, the request id (for
 * the audit log) and the industry templates' rule defaults (ADR-0018). Domain errors pass
 * through; the controller answers them.
 */
@Injectable()
export class AppointmentsService {
  private readonly db: Database;

  private readonly logger = new Logger(AppointmentsService.name);

  constructor(
    @Inject(DATABASE) database: { db: Database },
    // S83: a time off over booked visits proposes the day re-planner's cards.
    @Optional() private readonly chat?: ChatService,
  ) {
    this.db = database.db;
  }

  setup(tenant: TenantContext): Promise<SetupReview> {
    return getSetupReview(this.db, actorOf(tenant));
  }

  reviewSetup(tenant: TenantContext): Promise<SetupReview> {
    return acknowledgeSetupReview(this.db, actorOf(tenant));
  }

  services(tenant: TenantContext): Promise<Service[]> {
    return listServices(this.db, actorOf(tenant));
  }

  createService(tenant: TenantContext, input: ServiceInput): Promise<Service> {
    return createService(this.db, actorOf(tenant), input);
  }

  updateService(tenant: TenantContext, id: ServiceId, input: ServiceInput): Promise<Service> {
    return updateService(this.db, actorOf(tenant), id, input);
  }

  staff(tenant: TenantContext): Promise<StaffMember[]> {
    return listStaff(this.db, actorOf(tenant));
  }

  createStaffMember(tenant: TenantContext, input: StaffMemberInput): Promise<StaffMember> {
    return createStaffMember(this.db, actorOf(tenant), input);
  }

  updateStaffMember(
    tenant: TenantContext,
    id: StaffMemberId,
    input: StaffMemberInput,
  ): Promise<StaffMember> {
    return updateStaffMember(this.db, actorOf(tenant), id, input);
  }

  hours(tenant: TenantContext, id: StaffMemberId): Promise<WeeklyHours> {
    return getWorkingHours(this.db, actorOf(tenant), id);
  }

  replaceHours(
    tenant: TenantContext,
    id: StaffMemberId,
    input: WeeklyHoursInput,
  ): Promise<WeeklyHours> {
    return replaceWorkingHours(this.db, actorOf(tenant), id, input);
  }

  timeOff(tenant: TenantContext, id: StaffMemberId, query: TimeOffQuery): Promise<TimeOff[]> {
    return listTimeOff(this.db, actorOf(tenant), id, query);
  }

  /**
   * Adds the time off and, in its transaction, counts the booked visits it covers and proposes
   * the day re-planner's cards for today's and tomorrow's (S83, AC-X-256, AC-X-259). A card that
   * can't be made never stops the time off.
   */
  async addTimeOff(
    tenant: TenantContext,
    id: StaffMemberId,
    input: TimeOffInput,
  ): Promise<TimeOffCreated> {
    // The re-plan is extra: a failure in it is logged, never a reason to lose the time off.
    const unexpected = (error: unknown) => {
      // Its name only: an error's message can hold a client's details.
      this.logger.error(`Re-plan not made: ${error instanceof Error ? error.name : 'unknown'}`);
    };
    const deps = await this.chat?.toolDeps(tenant).catch((error: unknown) => {
      unexpected(error);
      return undefined;
    });
    const clock = deps?.clock ?? systemClock;
    let visitsBooked = 0;
    let replanned = 0;
    const entry = await addTimeOff(this.db, actorOf(tenant), id, input, {
      onAdded: async (tx, added) => {
        try {
          // In a savepoint: whatever fails rolls back only the re-plan.
          await tx.transaction(async (savepoint) => {
            visitsBooked = await countBookedVisitsIn(savepoint, added, clock.now());
            if (visitsBooked === 0 || deps === undefined) return;
            const result = await proposeDayReplanIn(savepoint, deps, added, {
              templateRuleDefaults,
              onUnexpected: unexpected,
            });
            replanned = result.cards;
          });
        } catch (error) {
          replanned = 0;
          unexpected(error);
        }
      },
    });
    return { ...entry, visitsBooked, replanned };
  }

  removeTimeOff(tenant: TenantContext, id: StaffMemberId, timeOffId: TimeOffId): Promise<void> {
    return removeTimeOff(this.db, actorOf(tenant), id, timeOffId);
  }

  async rules(tenant: TenantContext): Promise<BookingRulesResponse> {
    const actor = actorOf(tenant);
    const [{ rules }, defaults] = await Promise.all([
      getBookingRules(this.db, actor),
      getRuleDefaults(this.db, actor, { templateRuleDefaults }),
    ]);
    return { rules, defaults };
  }

  async replaceRules(
    tenant: TenantContext,
    input: BookingRulesInput,
  ): Promise<BookingRulesResponse> {
    const actor = actorOf(tenant);
    const { rules } = await replaceBookingRules(this.db, actor, input);
    return { rules, defaults: await getRuleDefaults(this.db, actor, { templateRuleDefaults }) };
  }
}

function actorOf(context: TenantContext): Actor {
  return { context, requestId: currentRequestContext()?.requestId };
}
