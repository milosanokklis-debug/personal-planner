"use client";

import { ChevronsUpDown, LogOut } from "lucide-react";
import { useRef } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function UserMenu({ email, name, picture }: { email: string; name: string | null; picture: string | null }) {
  const initial = (name || email).charAt(0).toUpperCase();
  const signOutForm = useRef<HTMLFormElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-ring">
          <Avatar className="size-8">
            {picture ? <AvatarImage src={picture} alt="" /> : null}
            <AvatarFallback>{initial}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 truncate text-sm text-muted">{email}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-subtle" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-56">
          <DropdownMenuLabel className="truncate">{email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => signOutForm.current?.requestSubmit()} className="cursor-pointer">
            <LogOut aria-hidden="true" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <form ref={signOutForm} action="/api/auth/signout" method="post" hidden />
    </>
  );
}
