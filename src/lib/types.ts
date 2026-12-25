export type ScheduleVisibility = "contacts_only" | "everyone" | "private";
export type AvailabilityAccessStatus = "allowed" | "unlinked" | "private" | "contacts_only";

export interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  phone_normalized: string | null;
  main_role: string | null;
  working_area: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  schedule_visibility: ScheduleVisibility;
}

export interface CrewMember {
  id: string;
  owner_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  phone_normalized: string | null;
  main_role: string | null;
  main_roles: string[];
  working_area: string | null;
  notes: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  linked_profile?: LinkedProfileInfo | null;
}

export interface LinkedProfileInfo {
  linked: boolean;
  phone_normalized: string;
  full_name: string | null;
  main_role: string | null;
  working_area: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  updated_at: string | null;
}

export interface CrewPaymentInfo {
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
}

export type PriceCategory = "package" | "service" | "expense_norm";

export interface PriceItem {
  id: string;
  owner_id: string;
  category: PriceCategory | string;
  code: string | null;
  name: string;
  description: string | null;
  price: number;
  crew_cost: number;
  gift_cost: number;
  gas_cost: number;
  food_cost: number;
  unit: string | null;
}

export type JobPaymentStatus = "unpaid" | "deposited" | "paid";

export const JOB_PAYMENT_LABELS: Record<JobPaymentStatus, string> = {
  unpaid: "Chưa trả tiền",
  deposited: "Đã cọc",
  paid: "Đã trả đủ",
};

export const JOB_PAYMENT_ORDER: JobPaymentStatus[] = ["unpaid", "deposited", "paid"];

export type AssignmentResponseStatus = "pending" | "accepted" | "declined";

export const RESPONSE_LABELS: Record<AssignmentResponseStatus, string> = {
  pending: "Chờ nhận",
  accepted: "Đã nhận",
  declined: "Đã từ chối",
};

export interface Job {
  id: string;
  owner_id: string;
  job_date: string;
  end_date: string | null;
  time_range: string | null;
  area_code: string | null;
  package_code: string | null;
  title: string;
  location: string | null;
  maps_url: string | null;
  total_price: number;
  deposit: number;
  other_expenses: number;
  commission_amount: number;
  payment_status: JobPaymentStatus;
  status: string | null;
  notes: string | null;
  calendar_event_id: string | null;
  source?: string | null;
  needs_details?: boolean;
}

export type PaymentStatus = "Chưa trả" | "Đã trả";

export const PAYMENT_UNPAID: PaymentStatus = "Chưa trả";
export const PAYMENT_PAID: PaymentStatus = "Đã trả";

export interface Assignment {
  id: string;
  job_id: string;
  owner_id: string;
  worker_id: string | null;
  worker_email: string | null;
  worker_phone: string | null;
  worker_phone_normalized: string | null;
  worker_name: string | null;
  role: string | null;
  quantity: number;
  unit_price: number;
  total_wage: number;
  payment_status: PaymentStatus | string;
  notes: string | null;
  email_sent_at?: string | null;
  response_status: AssignmentResponseStatus;
  decline_reason: string | null;
  hidden_by_crew: boolean;
}

export interface JobWithAssignments extends Job {
  assignments: Assignment[];
}

/** Normalized row from the `get_my_assigned_jobs()` RPC (no revenue fields). */
export interface AssignedJob {
  key: string;
  jobId: string;
  assignmentId: string | null;
  title: string;
  jobDate: string | null;
  endDate: string | null;
  timeRange: string | null;
  location: string | null;
  mapsUrl: string | null;
  areaCode: string | null;
  jobStatus: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  role: string | null;
  quantity: number;
  unitPrice: number;
  totalWage: number;
  paymentStatus: string;
  notes: string | null;
  jobNotes: string | null;
}

export interface CalendarAssignedJob extends AssignedJob {
  responseStatus: AssignmentResponseStatus;
  hiddenByCrew: boolean;
  declineReason: string | null;
}

/** Row from `get_my_assignment_responses()` — phản hồi của chính AE cho từng phân công. */
export interface AssignmentResponse {
  assignment_id: string;
  job_id: string;
  response_status: AssignmentResponseStatus;
  decline_reason: string | null;
  hidden_by_crew: boolean;
}

export interface AppNotification {
  id: string;
  recipient_id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  type: string;
  title: string;
  body: string | null;
  job_id: string | null;
  assignment_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface MutualBalance {
  iOweThem: number;
  theyOweMe: number;
  netBalance: number;
}

export interface AvailabilityResult {
  linked: boolean;
  isBusy: boolean;
  targetDate: string;
  busySlots: string[];
  canView: boolean;
  accessStatus: AvailabilityAccessStatus;
}
