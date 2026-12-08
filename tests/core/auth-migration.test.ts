import { copyFileSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";

const SRC = resolve(process.cwd(), "src/lib/db/migrations");
const NOW = "2026-01-01T00:00:00.000Z";
const TWO_FA = ["totp_credentials", "recovery_codes", "trusted_devices"];

describe("auth-0001-drop-2fa migration", () => {
  it("AC-1.4 drops the three 2FA tables and keeps every other table's rows", () => {
    // Stage 1: every migration except auth-0001, with rows in all tables.
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    for (const f of readdirSync(SRC)) {
      if (f.endsWith(".sql") && !f.startsWith("auth-0001")) copyFileSync(join(SRC, f), join(dir, f));
    }
    const db = openDb(":memory:");
    migrate(db, dir);
    const run = (sql: string, ...p: unknown[]) => db.prepare(sql).run(...p);
    // Parents first (foreign keys are ON).
    run("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES('u','g','a@b.c','A','p',?,?)", NOW, NOW);
    run("INSERT INTO user_settings(id,user_id,created_at,updated_at) VALUES('r1','u',?,?)", NOW, NOW);
    run("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,created_at,updated_at) VALUES('r2','u','h',?,?,?)", NOW, NOW, NOW);
    run("INSERT INTO totp_credentials(id,user_id,secret_enc,created_at,updated_at) VALUES('r3','u','s',?,?)", NOW, NOW);
    run("INSERT INTO recovery_codes(id,user_id,code_hash,created_at,updated_at) VALUES('r4','u','c',?,?)", NOW, NOW);
    run("INSERT INTO trusted_devices(id,user_id,token_hash,expires_at,created_at,updated_at) VALUES('r5','u','h',?,?,?)", NOW, NOW, NOW);
    run("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('r6','u','google','x',?,?)", NOW, NOW);
    run("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,created_at,updated_at) VALUES('r10','u','r6','cal','Cal',?,?)", NOW, NOW);
    run("INSERT INTO events(id,user_id,source,external_id,calendar_id,title,\"start\",\"end\",created_at,updated_at) VALUES('r7','u','google','x','r10','t',?,?,?,?)", NOW, NOW, NOW, NOW);
    run("INSERT INTO email_items(id,user_id,linked_account_id,message_id,subject,created_at,updated_at) VALUES('r11','u','r6','m1','s',?,?)", NOW, NOW);
    run("INSERT INTO goals(id,user_id,kind,title,created_at,updated_at) VALUES('r8','u','gym','t',?,?)", NOW, NOW);
    run("INSERT INTO planned_sessions(id,user_id,goal_id,title,\"start\",\"end\",created_at,updated_at) VALUES('r12','u','r8','t',?,?,?,?)", NOW, NOW, NOW, NOW);
    run("INSERT INTO todos(id,user_id,session_id,goal_id,title,created_at,updated_at) VALUES('r9','u','r12','r8','t',?,?)", NOW, NOW);
    run("INSERT INTO streaks(id,user_id,goal_id,\"current\",best,created_at,updated_at) VALUES('r13','u','r8',1,2,?,?)", NOW, NOW);
    run("INSERT INTO memories(id,user_id,kind,content,created_at,updated_at) VALUES('r14','u','preference','c',?,?)", NOW, NOW);
    run("INSERT INTO agent_runs(id,user_id,kind,\"trigger\",status,started_at,created_at,updated_at) VALUES('r15','u','sync','manual','ok',?,?,?)", NOW, NOW, NOW);
    run("INSERT INTO planner_state(id,user_id,created_at,updated_at) VALUES('r16','u',?,?)", NOW, NOW);
    run("INSERT INTO assistant_messages(id,user_id,role,content,created_at) VALUES('r17','u','user','hi',?)", NOW);
    run("INSERT INTO assistant_usage(id,user_id,model,created_at) VALUES('r18','u','m',?)", NOW);
    run("INSERT INTO academic_periods(id,user_id,linked_account_id,kind,title,\"start\",\"end\",created_at,updated_at) VALUES('r19','u','r6','term','t',?,?,?,?)", NOW, NOW, NOW, NOW);
    run("INSERT INTO event_triage(user_id,event_id,class,content_hash,updated_at) VALUES('u','r7','essential','h',?)", NOW);
    run("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,created_at) VALUES('r20','u','event','event','r7','p',?)", NOW);
    run("INSERT INTO wizard_progress(user_id,current_step,status,steps_done) VALUES('u',5,'completed','[1,2,3,4,5]')");
    run("INSERT INTO essential_rules(id,user_id,match_kind,match_value,essential) VALUES('r29','u','title','t',1)");
    run("INSERT INTO task_blocks(id,user_id,kind,label,start_min,end_min) VALUES('r30','u','homework','h',600,700)");
    run("INSERT INTO plan_notes(id,user_id,ref,note) VALUES('r28','u','event:r7','n')");
    run("INSERT INTO conflict_decisions(user_id,key,choice,reason,decided_at) VALUES('u','k','event:r7','r',?)", NOW);
    run("INSERT INTO triage_rules(id,user_id,calendar_id,class,origin,created_at) VALUES('r21','u','r10','noise','user',?)", NOW);
    run("INSERT INTO user_profile(user_id,data,updated_at) VALUES('u','{}',?)", NOW);
    run("INSERT INTO onboarding_profile(user_id,answers) VALUES('u','{}')");
    run("INSERT INTO priorities(id,user_id,name,area,weight,rank) VALUES('r22','u','n','a',3,1)");
    run("INSERT INTO task_log(id,user_id,todo_id,kind,created_at) VALUES('r23','u','r9','done',?)", NOW);
    run("INSERT INTO doc_grants(id,user_id,linked_account_id,scopes,access_token_enc,created_at,updated_at) VALUES('r24','u','r6','s','a',?,?)", NOW, NOW);
    run("INSERT INTO documents(id,user_id,grant_id,file_id,title,created_at) VALUES('r25','u','r24','f','T',?)", NOW);
    run("INSERT INTO doc_extractions(id,document_id,status,created_at) VALUES('r26','r25','ready',?)", NOW);
    run("INSERT INTO doc_items(id,extraction_id,document_id,key,kind,payload,change) VALUES('r27','r26','r25','k','todo','{}','new')");
    run("INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,\"start\",\"end\") VALUES('r31','u','task','t','T',?,?)", NOW, NOW);
    run("INSERT INTO ops_task_estimates(user_id,task_id,first_estimate_min) VALUES('u','t',60)");
    run("INSERT INTO ops_state(user_id,key,value) VALUES('u','k','v')");
    run("INSERT INTO ops_replan_seen(user_id,event_id,task_id) VALUES('u',1,'t')");
    run("INSERT INTO ops_applied_proposals(user_id,proposal_id,outcome) VALUES('u','p','created')");
    run("INSERT INTO ops_chat_messages(id,user_id,conversation_id,text) VALUES('m','u','owner','hi')");
    run("INSERT INTO ops_thread_messages(id,user_id,lane,project,conversation_id,text) VALUES('tm','u','work','o/r','work:o/r','hi')");
    run("INSERT INTO ops_attachments(id,user_id,scope,name,mime,size,sha256) VALUES('at','u','concierge','a.txt','text/plain',1,'x')");
    run("INSERT INTO ops_attachment_jobs(attachment_id,job_id) VALUES('at','j-1')");
    run("INSERT INTO ops_usage_samples(lane,state,sampled_at) VALUES('work','ok',?)", NOW);
    run("INSERT INTO console_clears(user_id,lane,terminal,cleared_seq,updated_at) VALUES('u','work',1,5,?)", NOW);
    const names = () =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='_migrations'").all() as { name: string }[]).map((r) => r.name);
    const counts = () =>
      Object.fromEntries(
        names().filter((t) => !TWO_FA.includes(t)).map((t) => [t, (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c]),
      );
    const before = counts();
    expect(before.users).toBe(1);
    // Every non-2FA table must hold at least one seeded row, so the count check below covers it.
    for (const [t, c] of Object.entries(before)) expect(c, `seeded rows in ${t}`).toBeGreaterThan(0);

    // Stage 2: the real migration set, filename order.
    expect(existsSync(join(SRC, "auth-0001-drop-2fa.sql"))).toBe(true);
    migrate(db);
    for (const t of TWO_FA) expect(names(), t).not.toContain(t);
    expect(counts()).toEqual(before);
    expect(db.prepare("SELECT 1 FROM _migrations WHERE name='auth-0001-drop-2fa.sql'").get()).toBeTruthy();
    const cols = (db.prepare("PRAGMA table_info(auth_sessions)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain("mfa_verified_at");
  });
});
