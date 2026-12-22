"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { Attachment } from "@/lib/attachments/shared";

/** The images an agent attached to a message: thumbnails of a fixed size (a loading image moves nothing), each opening large. */
export function ChatImages({ images }: { images?: Attachment[] }) {
  if (!images?.length) return null;
  return (
    <ul className="mt-1.5 flex flex-wrap gap-2">
      {images.map((a) => <li key={a.id}><ChatImage src={`/api/attachments/${a.id}`} alt={a.caption || a.name} /></li>)}
    </ul>
  );
}

/** One image, opening large on a tap: a cropped square, or with `whole` the uncropped image in a full-width 16:10 frame. */
export function ChatImage({ src, alt, whole, onError }: { src: string; alt: string; whole?: boolean; onError?: () => void }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger aria-label={`Enlarge ${alt}`} className={`wm-hover block cursor-zoom-in overflow-hidden rounded-tile border border-wm-border bg-wm-card hover:border-wm-border-strong focus-visible:outline-2 focus-visible:outline-wm-blue ${whole ? "aspect-[16/10] w-full" : "size-36"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- owner-only bytes behind the session, not for the image optimizer */}
        <img src={src} alt={alt} onError={onError} className={`size-full ${whole ? "object-contain" : "object-cover object-top"}`} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-overlay" />
        <Dialog.Content aria-describedby={undefined} className="fixed top-1/2 left-1/2 z-[60] grid w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 -translate-y-1/2 gap-2 rounded-tile border border-wm-border-strong bg-wm-panel p-2 text-wm-text outline-none">
          <div className="flex items-start gap-3">
            <Dialog.Title className="min-w-0 flex-1 self-center px-1 text-sm leading-5 font-normal break-words">{alt}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="wm-hover grid size-11 shrink-0 place-items-center rounded-tile hover:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue md:size-8">
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
          <img src={src} alt={alt} className="mx-auto max-h-[calc(100dvh-10rem)] max-w-full object-contain" />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
