import { Suspense } from "react";
import RecipientClaimClient from "./RecipientClaimClient";

export default function RecipientClaimPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto min-h-screen max-w-lg px-4 py-12">
          <div className="rounded-3xl border border-[#ddd9cf] bg-white p-8 text-sm text-slate-500 shadow-sm">
            Loading spending pass invite...
          </div>
        </main>
      }
    >
      <RecipientClaimClient params={params} />
    </Suspense>
  );
}
