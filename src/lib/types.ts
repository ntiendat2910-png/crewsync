export interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  main_role: string | null;
}

export interface CrewMember {
  id: string;
  owner_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  main_role: string | null;
  notes: string | null;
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
  worker_name: string | null;
  role: string | null;
  quantity: number;
  unit_price: number;
  total_wage: number;
  payment_status: PaymentStatus | string;
  notes: string | null;
  email_sent_at?: string | null;
}

export interface JobWithAssignments extends Job {
  assignments: Assignment[];
}

/** Normalized row from the `get_my_assigned_jobs()` RPC (no revenue fields). */
export interface AssignedJob {
  key: string;
  jobId: string;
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

export interface MutualBalance {
  iOweThem: number;
  theyOweMe: number;
  netBalance: number;
}

export interface AvailabilityResult {
  isBusy: boolean;
  conflictCount: number;
}
