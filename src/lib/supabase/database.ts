import type {
  CompleteAnalysisPayload,
  CreditGrantRow,
  CreditUseRow,
  DeletedAccountRow,
  GrantKind,
  HighlightRow,
  JobRow,
  MatchEventRow,
  MatchRow,
  ProfileRow,
  RateLimitRow,
  ShareLinkRow,
  StripeEventRow,
  SubscriptionRow,
  Usage,
} from "@/lib/contracts";

/** `Required` columns have no database default and must be inserted. */
type Table<Row, Required extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};

/** Schema type for the Supabase clients. Keep in step with `supabase/migrations`. */
export type Database = {
  public: {
    Tables: {
      profiles: Table<ProfileRow, "id">;
      subscriptions: Table<
        SubscriptionRow,
        "user_id" | "stripe_subscription_id" | "plan" | "status"
      >;
      credit_grants: Table<
        CreditGrantRow,
        "user_id" | "kind" | "amount" | "remaining" | "source_ref"
      >;
      credit_uses: Table<CreditUseRow, "user_id" | "kind">;
      stripe_events: Table<StripeEventRow, "id" | "type">;
      matches: Table<MatchRow, "user_id" | "source_type" | "window_end">;
      match_events: Table<
        MatchEventRow,
        "match_id" | "set_number" | "rally_number" | "seq" | "t" | "team" | "action" | "result"
      >;
      jobs: Table<JobRow, "match_id" | "user_id" | "kind">;
      highlights: Table<HighlightRow, "match_id" | "user_id" | "title" | "clips">;
      share_links: Table<ShareLinkRow, "match_id" | "user_id" | "token_hash">;
      rate_limits: Table<RateLimitRow, "key" | "window_start">;
      deleted_accounts: Table<DeletedAccountRow, "id">;
    };
    Views: { [name in never]: never };
    Functions: {
      grant_credits: {
        Args: {
          p_user: string;
          p_kind: GrantKind;
          p_amount: number;
          p_expires: string | null;
          p_source_ref: string;
        };
        Returns: boolean;
      };
      revoke_grant: { Args: { p_source_ref: string }; Returns: number };
      reserve_match: { Args: { p_user: string; p_match: string }; Returns: string };
      record_progress: {
        Args: { p_job: string; p_stage: string; p_progress: number };
        Returns: boolean;
      };
      fail_job: { Args: { p_job: string; p_code: string; p_message: string }; Returns: boolean };
      complete_analysis: {
        Args: { p_job: string; p_payload: CompleteAnalysisPayload };
        Returns: boolean;
      };
      complete_highlight: {
        Args: { p_job: string; p_output_key: string; p_usage: Usage; p_cost: number | null };
        Returns: boolean;
      };
      hit_rate_limit: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number };
        Returns: boolean;
      };
    };
    Enums: { [name in never]: never };
    CompositeTypes: { [name in never]: never };
  };
};
