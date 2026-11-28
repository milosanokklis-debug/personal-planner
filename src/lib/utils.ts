import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Teach tailwind-merge the custom font-size tokens from globals.css; otherwise
// `text-body`/`text-md` are read as colours and silently drop `text-cta-fg` etc.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["2xs", "md", "body", "title"] }], rounded: [{ rounded: ["tile"] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
