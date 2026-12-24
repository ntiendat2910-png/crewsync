export interface ImportAssignmentDraft {
  worker_name: string;
  worker_email: string | null;
  role: string | null;
  quantity: number;
  unit_price: number | null;
  notes: string | null;
  warning?: string | null;
}

export interface ImportJobDraft {
  title: string;
  job_date: string;
  end_date: string | null;
  time_range: string | null;
  area_code: string | null;
  package_code: string | null;
  location: string;
  maps_url: string | null;
  total_price: number | null;
  deposit: number | null;
  other_expenses: number | null;
  status: string | null;
  notes: string | null;
  assignments: ImportAssignmentDraft[];
  warnings: string[];
  auto_filled: string[];
}

export type ImportParseMethod = "gemini" | "heuristic";

export interface ImportParseResponse {
  jobs: ImportJobDraft[];
  method: ImportParseMethod;
  warnings: string[];
}
