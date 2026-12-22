import Link from "next/link";
import { splitImages } from "@/lib/attachments/shared";

/** A question's text without its image markers, and a link to the job page that shows the images. */
export function QuestionText({ jobId, text }: { jobId: string; text: string }) {
  const { text: plain, ids } = splitImages(text);
  return (
    <>
      <span className="break-words whitespace-pre-wrap">{plain}</span>
      {ids.length ? <> <Link href={`/ops/work-mode/job/${encodeURIComponent(jobId)}`} className="underline">See the images</Link></> : null}
    </>
  );
}
