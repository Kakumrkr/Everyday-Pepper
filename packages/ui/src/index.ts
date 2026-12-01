export * from './brand.js';
export * from './class-names.js';
export * from './tokens.js';
export { Icon, type IconName } from './icons.js';
export { Logo, Mark } from './logo.js';
export {
  ChangeCard,
  StatusPill,
  type ChangeCardProps,
  type ChangeStatus,
} from './cards/change-card.js';
export { BookingCard, ClientChoice, DayCard, PlanCard, SlotPicker } from './cards/choices.js';
export { ReplanCard, ReplanItem, ReplanRow, replanLines } from './cards/replan-card.js';
export { QuietCard, QuietRow, quietLines, quietRhythm } from './cards/quiet-card.js';
export { ChatNotice, FallbackNotice, WhyContent, type RenderLink } from './cards/why.js';
export { Remembered, type MemoryChange, type RememberedProps } from './cards/remembered.js';
export * from './cards/labels.js';
export {
  FeedSuggestions,
  type FeedAction,
  type FeedChange,
  type FeedSuggestionsProps,
} from './feed/feed-suggestions.js';
export {
  briefingLines,
  FEED_KIND_NOUN,
  feedLine,
  formatDuration,
  type FeedLine,
} from './feed/feed-lines.js';
export {
  boardOf,
  groupLine,
  groupRowLine,
  namesList,
  type BoardCard,
  type BoardItem,
} from './feed/board.js';
export {
  ActivityLog,
  activityLine,
  dayHeading,
  localDay,
  type ActivityLogProps,
  type ActivityPage,
} from './activity/activity-log.js';
export {
  ClientTextCards,
  ClientTextReplyBox,
  type ClientTextCardsProps,
  type ClientTextItem,
  type ClientTextReplyBoxProps,
  type ClientTextReplyResult,
  type ClientTextUndoResult,
} from './feed/client-texts.js';
export { DailyBriefing, type DailyBriefingProps } from './feed/daily-briefing.js';
export {
  EveningWrap,
  eveningLines,
  WeekProof,
  weekHasProof,
  weekLines,
  type EveningWrapProps,
  type WeekProofProps,
} from './feed/proof.js';
export { Reports, type ReportsProps } from './reports/reports.js';
export {
  confirmAskWords,
  percentOf,
  percentWords,
  REPORT_COUNTED,
  reportHasNumbers,
  reportTrend,
  type ReportTrend,
} from './reports/report-words.js';
export { DraftEditor, type DraftEditorProps, type DraftWords } from './cards/draft-editor.js';
export { MailingAddress, type MailingAddressProps } from './feed/mailing-address.js';
export { ReviewLink, type ReviewLinkProps } from './feed/review-link.js';
// The kit (S40, DESIGN.md §4).
export {
  Button,
  buttonStyle,
  FOCUS_RING,
  IconButton,
  type ButtonProps,
  type IconButtonProps,
  type KitButtonSize,
  type KitButtonVariant,
} from './kit/button.js';
export {
  Checkbox,
  fieldStyle,
  Input,
  Select,
  Switch,
  Textarea,
  type CheckboxProps,
  type InputProps,
  type SelectOption,
  type SelectProps,
  type SwitchProps,
  type TextareaProps,
} from './kit/fields.js';
export {
  Avatar,
  Badge,
  formatMoney,
  initialsOf,
  MoneyChip,
  Skeleton,
  type BadgeTone,
} from './kit/marks.js';
export {
  BottomTabBar,
  BriefingBlock,
  Card,
  chipStyle,
  DetailTable,
  EmptyState,
  List,
  ListRow,
  NavBadge,
  Receipt,
  Stat,
  Trend,
  type TrendTone,
  StepBar,
  StickyActionBar,
  TimeChip,
  type EmptyAction,
  type KitLink,
  type ListRowProps,
  type TabItem,
} from './kit/blocks.js';
export {
  Dialog,
  Segmented,
  Sheet,
  SheetFooter,
  Tabs,
  Toast,
  ToastProvider,
  type SegmentOption,
  type TabPanel,
} from './kit/overlays.js';
export {
  ACTION_NOUN,
  durationWords,
  offerLine,
  PRESET_HELP,
  PRESET_LABEL,
  standingRules,
  trackLine,
  type StandingRule,
} from './autonomy/trust-words.js';
