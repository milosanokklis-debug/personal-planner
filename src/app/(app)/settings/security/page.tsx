import type { Metadata } from "next";

import { requireUser } from "@/lib/auth/session";
import { listTrustedDevices } from "@/lib/auth/trusted-devices";

import { SecuritySettings } from "./security-settings";

export const metadata: Metadata = { title: "Security" };

export default async function SecurityPage() {
  const user = await requireUser();
  const devices = await listTrustedDevices(user.id);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Security</h1>
      <SecuritySettings initialDevices={devices} />
    </div>
  );
}
