import { z } from 'zod';
import { CancellationFeesSchema } from './cancellation-policy.js';
import { DepositAudienceSchema, DepositRefundHoursSchema } from './deposits.js';
import { MailingAddressSchema } from './drafts.js';
import { normalizePhone } from './clients.js';
import { PermissionSchema } from './permissions.js';
import {
  BrandColorSchema,
  LocaleSchema,
  MembershipRoleSchema,
  TenantIdSchema,
  TemplateIdSchema,
  TenantSlugSchema,
  TimeZoneSchema,
  UserIdSchema,
} from './tenancy.js';
import { UtcDateTimeSchema } from './time.js';

// The signed-in user's account and businesses: bodies of the api's `/v1/me` and `/v1/tenant`
// endpoints (ADR-0012). Sign-up, sign-in and second factor go through Better Auth's own
// `/api/auth/*` endpoints.

/** Error body of the api's own endpoints: a stable code for the UI and a human message. */
export const ApiErrorCodeSchema = z.enum([
  'unauthenticated',
  'no_active_tenant',
  'not_a_member',
  'mfa_required',
  'forbidden_origin',
  'slug_taken',
  'validation_failed',
  'forbidden',
  'member_not_found',
  'last_owner',
  'business_limit_reached',
  'invite_invalid',
  'invite_wrong_account',
  'invite_not_found',
  'invite_limit_reached',
  'already_a_member',
  'service_not_found',
  'service_name_taken',
  'staff_member_not_found',
  'staff_member_link_taken',
  'time_off_not_found',
  'client_not_found',
  'client_email_taken',
  'client_has_upcoming_visits',
  'client_merge_overlap',
  'booking_not_found',
  'slot_unavailable',
  'booking_not_changeable',
  'booking_moved',
  'booking_not_started',
  'idempotency_key_reused',
  'waitlist_entry_not_found',
  'waitlist_entry_not_changeable',
  'waitlist_expired',
  'waitlist_times_free',
  'waitlist_day_too_far',
  // Support (S59, PCR-010).
  'support_thread_not_found',
  'support_limit_reached',
  'support_not_ratable',
  'saved_reply_not_found',
  'saved_replies_full',
  // Email, part 2 (S59.3.2).
  'held_email_not_found',
  // Screenshots on a request (S59.2.3).
  'screenshot_not_found',
  'screenshot_rejected',
  'screenshot_too_large',
  'screenshots_not_attachable',
  'screenshots_unavailable',
  'screenshot_limit_reached',
  // The inbound email webhook (S59.3, ADR-0063).
  'webhook_signature_invalid',
  // Payments (S65, ADR-0067): off in this deployment; Stripe won't work with the business;
  // the dashboard before onboarding is done; Stripe didn't answer (try again).
  'payments_off',
  'payments_rejected',
  'payments_not_onboarded',
  'payments_unavailable',
  'deposit_rule_mismatch',
  'payment_required',
  'payment_not_needed',
  'deposits_unavailable',
  'webhook_not_found',
  // Google Calendar (S70, ADR-0069): off here; no staff member to connect for; Google's answer
  // can't finish the connect; free/busy not granted; nothing connected; Google didn't answer.
  'calendar_off',
  'calendar_not_linked',
  'calendar_connect_invalid',
  'calendar_scope_missing',
  'calendar_not_connected',
  'calendar_unavailable',
  // Waitlist offers (S37, ADR-0041).
  'waitlist_offer_not_found',
  'waitlist_offer_used',
  'waitlist_offer_taken',
  'waitlist_offer_expired',
  // To-dos (ADR-0026).
  'task_not_found',
  'task_assignee_not_member',
  'push_unavailable',
  // The operator feed (ADR-0039).
  'feed_item_not_found',
  // Rebooking emails (S36, ADR-0040).
  'draft_refused',
  'nudge_not_sendable',
  'review_request_not_sendable',
  'unsubscribe_link_invalid',
  // The public booking page (ADR-0022).
  'booking_page_not_found',
  'booking_request_not_found',
  'booking_request_expired',
  'booking_request_used',
  'wrong_code',
  'too_many_requests',
  'email_unavailable',
  'temporarily_unavailable',
  // Chat with the AI (ADR-0030).
  'conversation_not_found',
  'turn_in_progress',
  // The AI's proposals and actions (ADR-0031).
  'proposal_not_found',
  'proposal_not_pending',
  'action_not_found',
  'undo_window_closed',
  'undo_refused',
  // What Pepper remembers (ADR-0034, ADR-0038).
  'memory_fact_not_found',
  'memory_subject_not_found',
  'memory_episode_not_found',
  'memory_limit_reached',
  'memory_paused',
  // Booking page photos (S47.2, ADR-0048).
  'photo_not_found',
  'photo_rejected',
  'photo_too_large',
  'gallery_full',
  // Client imports (S48, ADR-0049).
  'import_not_found',
  'import_rejected',
  'import_too_large',
  'import_not_staged',
  'import_not_ready',
  'import_not_undoable',
  'import_mapping_invalid',
  'storage_unavailable',
  // Deleting a business or an account (S51.2, ADR-0054).
  'deletion_name_mismatch',
  'wrong_password',
  'account_owns_business',
  'account_being_deleted',
  // A member's own number and cards by text (S63, ADR-0066).
  'phone_not_textable',
  'phone_opted_out',
  'phone_check_expired',
  'phone_check_locked',
  'phone_check_wrong_code',
  'phone_not_checked',
  // A member's reply to a client's text (S80, ADR-0072).
  'texts_off',
  'client_not_textable',
  'reply_too_long',
  'reply_not_found',
  // The card's answer is gone: a newer text came in (S82a, ADR-0074).
  'answer_changed',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorSchema = z.object({
  code: ApiErrorCodeSchema,
  message: z.string(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** One business the user belongs to. */
export const UserBusinessSchema = z.object({
  tenantId: TenantIdSchema,
  name: z.string(),
  slug: TenantSlugSchema,
  role: MembershipRoleSchema,
});
export type UserBusiness = z.infer<typeof UserBusinessSchema>;

/** `GET /v1/me`: who is signed in, which business is active, and which they can switch to. */
export const MeResponseSchema = z.object({
  user: z.object({
    id: UserIdSchema,
    name: z.string(),
    email: z.email(),
    twoFactorEnabled: z.boolean(),
  }),
  activeTenantId: TenantIdSchema.nullable(),
  businesses: z.array(UserBusinessSchema),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

/**
 * `PUT /v1/me/active-tenant`: choose one of the user's own businesses for this session. The id
 * is checked against the user's memberships before it is stored in the session; requests take
 * their tenant from the session, never from this body.
 */
export const SetActiveTenantRequestSchema = z.object({ tenantId: TenantIdSchema }).strict();
export type SetActiveTenantRequest = z.infer<typeof SetActiveTenantRequestSchema>;

/**
 * The business's phone as its clients call it (S47): spaces, dashes, dots and brackets are
 * dropped, ten US digits get +1, and the result is the international form (`+15551234567`).
 */
export const BusinessPhoneSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'Enter a phone number such as (555) 123-4567'));
export type BusinessPhone = z.infer<typeof BusinessPhoneSchema>;

/**
 * Where clients find the business, as the booking page shows it (S47, D-3): the mailing
 * address's rules, kept apart from it (a barber working from home may not show that one).
 */
export const PublicAddressSchema = MailingAddressSchema;

/** The most a cancellation policy may say (characters). */
export const CANCELLATION_POLICY_MAX = 600;

/** The cancellation policy in the business's words, shown on the booking page (S47). */
export const CancellationPolicySchema = z
  .string()
  .transform((value) =>
    value
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line !== '')
      .join('\n'),
  )
  .pipe(
    z
      .string()
      .min(1, 'Write the policy, or leave it empty')
      .max(CANCELLATION_POLICY_MAX, `At most ${String(CANCELLATION_POLICY_MAX)} characters`)
      .refine((value) => value.split('\n').length <= 8, 'At most 8 lines'),
  );

/** What clients see about the business besides its menu (S47); `null`: not shown. */
export const BusinessProfileSchema = z.object({
  phone: BusinessPhoneSchema.nullable(),
  publicAddress: PublicAddressSchema.nullable(),
  cancellationPolicy: CancellationPolicySchema.nullable(),
});
export type BusinessProfile = z.infer<typeof BusinessProfileSchema>;

/** A business as its members see it. */
export const BusinessSchema = z
  .object({
    id: TenantIdSchema,
    name: z.string(),
    slug: TenantSlugSchema,
    timeZone: TimeZoneSchema,
    locale: LocaleSchema,
    /** The industry template it started from; `null`: none (platform defaults). */
    templateId: TemplateIdSchema.nullable(),
    /** The booking page's color (PCR-001); `null`: Pepper's neutral default. */
    brandColor: BrandColorSchema.nullable(),
    /** Hours before the start a client may cancel and get a deposit back (S66, AC-X-112). */
    depositRefundHours: DepositRefundHoursSchema,
    /** Who pays the services' deposits (S67, AC-X-125). */
    depositAudience: DepositAudienceSchema,
    /** The cancellation policy's costs (S67.2, AC-X-130); `null`: no policy. */
    cancellationFees: CancellationFeesSchema.nullable(),
  })
  .extend(BusinessProfileSchema.shape);
export type Business = z.infer<typeof BusinessSchema>;

/**
 * `PUT /v1/tenant/booking-page`: the booking page's settings (owners and managers). A field
 * left out stays as it is (S47 added the profile next to the color); at least one is needed.
 */
export const BookingPageSettingsSchema = z
  .object({
    brandColor: BrandColorSchema.nullable(),
    depositRefundHours: DepositRefundHoursSchema,
    depositAudience: DepositAudienceSchema,
    cancellationFees: CancellationFeesSchema.nullable(),
  })
  .extend(BusinessProfileSchema.shape)
  .partial()
  .strict()
  .refine((settings) => Object.keys(settings).length > 0, 'Nothing to change');
export type BookingPageSettings = z.infer<typeof BookingPageSettingsSchema>;

/**
 * `GET /v1/tenant`: the session's active business, the user's role in it, and what that role
 * may do (the permission matrix in core), so the UI shows only what the api will allow.
 */
export const CurrentBusinessResponseSchema = z.object({
  business: BusinessSchema,
  role: MembershipRoleSchema,
  permissions: z.array(PermissionSchema),
});
export type CurrentBusinessResponse = z.infer<typeof CurrentBusinessResponseSchema>;

/** A member of the active business, as the team page lists them. */
export const MemberSchema = z.object({
  userId: UserIdSchema,
  name: z.string(),
  email: z.email(),
  role: MembershipRoleSchema,
  joinedAt: UtcDateTimeSchema,
});
export type Member = z.infer<typeof MemberSchema>;

/** `GET /v1/members`: everyone in the active business, longest-standing first. */
export const MembersResponseSchema = z.object({ members: z.array(MemberSchema) });
export type MembersResponse = z.infer<typeof MembersResponseSchema>;

/** `PATCH /v1/members/:userId`: give a member another role. */
export const ChangeMemberRoleRequestSchema = z.object({ role: MembershipRoleSchema }).strict();
export type ChangeMemberRoleRequest = z.infer<typeof ChangeMemberRoleRequestSchema>;
