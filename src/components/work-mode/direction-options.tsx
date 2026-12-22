"use client";

import * as React from "react";
import { ChatImage } from "@/components/attachments/chat-images";
import type { Attachment } from "@/lib/attachments/shared";
import type { Direction, DirectionOption } from "@/lib/ops/art-direction";
import { MONO } from "./bits";
import { WmButton } from "./controls";

/** An art-direction question's options, one card each. Without `onPick` (an answered round) nothing can be picked. */
export function DirectionOptions({ direction, images = [], disabled, onPick }: {
  direction: Direction; images?: Attachment[]; disabled?: boolean; onPick?: (answer: string) => void;
}) {
  return (
    <ul data-wide className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
      {direction.options.map((o) => (
        <OptionCard key={o.imageId} option={o} available={images.some((a) => a.id === o.imageId)} disabled={disabled} onPick={onPick} />
      ))}
    </ul>
  );
}

function OptionCard({ option: { letter, note, imageId }, available, disabled, onPick }: {
  option: DirectionOption; available: boolean; disabled?: boolean; onPick?: (answer: string) => void;
}) {
  const [broken, setBroken] = React.useState(false);
  const shown = available && !broken;
  return (
    <li aria-label={`Option ${letter}`} className="flex min-w-0 flex-col gap-2 rounded-tile border border-wm-border bg-wm-panel p-3">
      {shown ? (
        <ChatImage src={`/api/attachments/${imageId}`} alt={`Option ${letter}: ${note}`} whole onError={() => setBroken(true)} />
      ) : (
        <p className="grid aspect-[16/10] place-items-center rounded-tile border border-dashed border-wm-border text-[13px] text-wm-subtle">Image not available</p>
      )}
      <p className="flex-1 break-words"><strong className={`mr-2 ${MONO}`}>{letter}</strong>{note}</p>
      {onPick ? (
        <div><WmButton type="button" variant="primary" disabled={disabled || !shown} onClick={() => onPick(`Pick ${letter}`)}>Pick {letter}</WmButton></div>
      ) : null}
    </li>
  );
}
