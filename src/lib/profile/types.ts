// Minimal placeholder type for the onboarding profile. To be replaced later.
export type UserProfile = {
  version: 1;
  status?: string;
  sleep?: { wake?: string; bed?: string };
  jobs?: Array<{
    name: string;
    mode: "in_person" | "remote" | "hybrid";
    days: string[];
    start: string;
    end: string;
    commuteMin?: number;
  }>;
};
