import Link from "next/link";
import type { Job } from "@ops-hub/client";
import { splitImages } from "@/lib/attachments/shared";
import { flagHref, helpmeeJobs } from "@/lib/ops/board";
import { AnswerBox } from "./answer-box";
import { QuestionText } from "./question-text";
import { ReadAloud } from "./read-aloud";

/** Jobs flagged HELPMEE, first in the inbox: the owner's answer goes to the hub, which clears the flag. */
export function HelpmeePanel({ jobs }: { jobs: Job[] }) {
  const items = helpmeeJobs(jobs);
  if (items.length === 0) return null;
  return (
    <section aria-label="HELPMEE jobs" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-danger">Needs you</h2>
      <ul className="flex flex-col gap-3">
        {items.map(({ job, flags, questions }) => (
          <li key={job.id} className="flex flex-col gap-2 rounded-xl border border-danger p-4">
            <Link href={`/ops/jobs/${encodeURIComponent(job.id)}`} className="font-semibold underline">{job.title}</Link>
            {flags.map((f) => {
              const [text, href] = [splitImages(f.reason).text, flagHref(job, f)];
              return <p key={f.id} className="text-sm">{href ? <Link href={href} className="underline">{text}</Link> : text}</p>;
            })}
            {questions.map((q) => (
              <div key={q.id}>
                <div className="flex flex-wrap items-center gap-2"><p><QuestionText jobId={job.id} text={q.text} /></p><ReadAloud text={splitImages(q.text).text} /></div>
                <AnswerBox questionId={q.id} />
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
