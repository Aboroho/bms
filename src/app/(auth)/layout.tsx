import { redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth/context';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const session = await getAuthContext();
  if (session) redirect('/dashboard');

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">{children}</div>
      </div>
      <div className="hidden bg-primary px-12 py-16 text-primary-foreground lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <span className="grid size-8 place-items-center rounded-md bg-primary-foreground/15">R</span>
          ROMS
        </div>
        <div className="max-w-md space-y-6">
          <h2 className="text-3xl font-semibold leading-tight">
            One place for stock, orders, courier settlements and the books.
          </h2>
          <ul className="space-y-3 text-sm text-primary-foreground/85">
            <li>Per-store stock with weighted-average costing and true availability.</li>
            <li>Orders reserved against real stock — never oversold, even under load.</li>
            <li>Steadfast consignments, COD reconciliation and duplicate-proof postings.</li>
            <li>Double-entry accounting with store-wise profitability.</li>
          </ul>
        </div>
        <p className="text-xs text-primary-foreground/60">
          Retail Operations Management System · {new Date().getFullYear()}
        </p>
      </div>
    </div>
  );
}
