'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Banknote, CalendarPlus, Plus, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { StatusBadge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Money } from '@/components/shared/money';
import {
  createPayrollRunAction,
  payPayrollAction,
  saveEmployeeAction,
  setEmployeeActiveAction,
} from '@/server/actions/payroll-actions';

interface EmployeeRow {
  id: string;
  code: string;
  fullName: string;
  designation: string | null;
  employmentType: string;
  monthlySalary: string | null;
  isActive: boolean;
  phone: string | null;
  store: string | null;
}

interface RunRow {
  id: string;
  employee: string;
  store: string | null;
  periodStart: string;
  periodEnd: string;
  gross: string;
  deduction: string;
  net: string;
  paidAt: string | null;
  paymentMethod: string | null;
}

interface StoreRef {
  id: string;
  code: string;
  name: string;
}

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
};

export function PayrollManager({
  employees,
  runs,
  stores,
  canManage,
}: {
  employees: EmployeeRow[];
  runs: RunRow[];
  stores: StoreRef[];
  canManage: boolean;
}) {
  const router = useRouter();
  const activeEmployees = employees.filter((employee) => employee.isActive);

  const [addOpen, setAddOpen] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [paying, setPaying] = useState<RunRow | null>(null);
  const [leaving, setLeaving] = useState<EmployeeRow | null>(null);

  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    designation: '',
    employmentType: 'FULL_TIME',
    monthlySalary: '',
    storeId: '',
    joinedAt: today(),
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [runForm, setRunForm] = useState({
    employeeId: '',
    periodStart: monthStart(),
    periodEnd: today(),
    grossAmount: '',
    deduction: '',
  });
  const [runError, setRunError] = useState<string | null>(null);

  const saveEmployee = async () => {
    setFormError(null);
    setSaving(true);
    const result = await saveEmployeeAction(form);
    setSaving(false);
    if (!result.ok) {
      setFormError(result.message);
      return;
    }
    toast.success(result.message ?? 'Employee added.');
    setAddOpen(false);
    setForm({ fullName: '', phone: '', designation: '', employmentType: 'FULL_TIME', monthlySalary: '', storeId: '', joinedAt: today() });
    router.refresh();
  };

  const startRun = (employee?: EmployeeRow) => {
    setRunError(null);
    setRunForm({
      employeeId: employee?.id ?? activeEmployees[0]?.id ?? '',
      periodStart: monthStart(),
      periodEnd: today(),
      grossAmount: employee?.monthlySalary ?? '',
      deduction: '',
    });
    setRunOpen(true);
  };

  const submitRun = async () => {
    setRunError(null);
    setSaving(true);
    const result = await createPayrollRunAction(runForm);
    setSaving(false);
    if (!result.ok) {
      setRunError(result.message);
      return;
    }
    toast.success(result.message ?? 'Payroll accrued.');
    setRunOpen(false);
    router.refresh();
  };

  const pay = async (reason: string) => {
    if (!paying) return;
    const result = await payPayrollAction(paying.id, today(), reason || 'CASH');
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(result.message ?? 'Salary paid.');
    setPaying(null);
    router.refresh();
  };

  const grossNet = Number(runForm.grossAmount) - Number(runForm.deduction || 0);
  const runBlocking =
    !runForm.employeeId
      ? 'Choose an employee.'
      : !runForm.grossAmount || Number(runForm.grossAmount) <= 0
        ? 'Enter the gross amount.'
        : Number(runForm.deduction || 0) > Number(runForm.grossAmount)
          ? 'The deduction cannot exceed the gross amount.'
          : grossNet <= 0
            ? 'Net pay must be greater than zero.'
            : null;

  if (!canManage) {
    return (
      <Alert variant="warning" title="Read-only">
        Your role cannot run or pay payroll (<code>payroll.manage</code>).
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <UserPlus className="size-4" /> Add employee
        </Button>
        <Button size="sm" variant="outline" disabled={activeEmployees.length === 0} onClick={() => startRun()}>
          <CalendarPlus className="size-4" /> Run payroll
        </Button>
        <Span />
        {activeEmployees.length === 0 ? (
          <p className="text-xs text-muted-foreground">Add an employee first — payroll runs against people, not free text.</p>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead>Designation</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Store</TableHead>
              <TableHead className="text-right">Salary</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {employees.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-xs text-muted-foreground">
                  No employees yet.
                </TableCell>
              </TableRow>
            ) : (
              employees.map((employee) => (
                <TableRow key={employee.id}>
                  <TableCell>
                    <p className="text-sm font-medium">{employee.fullName}</p>
                    <p className="text-2xs text-muted-foreground">
                      {employee.code}
                      {employee.phone ? ` · ${employee.phone}` : ''}
                    </p>
                  </TableCell>
                  <TableCell className="text-xs">{employee.designation ?? '—'}</TableCell>
                  <TableCell className="text-xs">{employee.employmentType.replaceAll('_', ' ').toLowerCase()}</TableCell>
                  <TableCell className="text-xs">{employee.store ?? '—'}</TableCell>
                  <TableCell className="text-right text-xs tabular">
                    {employee.monthlySalary ? <Money value={employee.monthlySalary} /> : '—'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={employee.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {employee.isActive ? (
                        <>
                          <Button variant="ghost" size="sm" className="h-7 text-2xs" onClick={() => startRun(employee)}>
                            Run
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 text-2xs" onClick={() => setLeaving(employee)}>
                            Leave
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-2xs"
                          onClick={async () => {
                            const result = await setEmployeeActiveAction(employee.id, true);
                            if (result.ok) toast.success(result.message ?? 'Reactivated.');
                            else toast.error(result.message);
                            router.refresh();
                          }}
                        >
                          Reactivate
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div>
        <h2 className="mb-2 text-sm font-semibold">Payroll runs</h2>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Period</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Deduction</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-xs text-muted-foreground">
                    Nothing accrued yet.
                  </TableCell>
                </TableRow>
              ) : (
                runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell className="text-sm">{run.employee}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {run.periodStart} → {run.periodEnd}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <Money value={run.gross} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <Money value={run.deduction} muted />
                    </TableCell>
                    <TableCell className="text-right text-sm tabular">
                      <Money value={run.net} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={run.paidAt ? 'PAID' : 'ACCRUED'} />
                      {run.paidAt ? (
                        <p className="text-2xs text-muted-foreground">
                          {run.paidAt}
                          {run.paymentMethod ? ` · ${run.paymentMethod}` : ''}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {run.paidAt ? null : (
                        <Button variant="ghost" size="sm" className="h-7 text-2xs" onClick={() => setPaying(run)}>
                          <Banknote className="size-3.5" /> Pay
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Add employee */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add employee</DialogTitle>
            <DialogDescription>Salary is the default gross for a payroll run; it is never paid automatically.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="emp-name">Full name</Label>
                <Input id="emp-name" value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="emp-phone">Mobile</Label>
                <Input
                  id="emp-phone"
                  placeholder="01XXXXXXXXX"
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="emp-designation">Designation</Label>
                <Input
                  id="emp-designation"
                  value={form.designation}
                  onChange={(event) => setForm({ ...form, designation: event.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="emp-type">Employment type</Label>
                <Select
                  id="emp-type"
                  value={form.employmentType}
                  onChange={(event) => setForm({ ...form, employmentType: event.target.value })}
                >
                  <option value="FULL_TIME">Full time</option>
                  <option value="PART_TIME">Part time</option>
                  <option value="CONTRACT">Contract</option>
                  <option value="DAILY">Daily wage</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="emp-salary">Monthly salary</Label>
                <Input
                  id="emp-salary"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={form.monthlySalary}
                  onChange={(event) => setForm({ ...form, monthlySalary: event.target.value.replace(/[^\d.]/g, '') })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="emp-store">Store</Label>
                <Select id="emp-store" value={form.storeId} onChange={(event) => setForm({ ...form, storeId: event.target.value })}>
                  <option value="">No fixed store</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.code} — {store.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            {formError ? <Alert variant="destructive" title="Not saved">{formError}</Alert> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveEmployee} disabled={saving || form.fullName.trim().length < 2}>
              {saving ? 'Saving…' : 'Add employee'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Run payroll */}
      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run payroll</DialogTitle>
            <DialogDescription>This accrues the salary — it does not pay it. Paying is a separate, audited step.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="run-emp">Employee</Label>
              <Select
                id="run-emp"
                value={runForm.employeeId}
                onChange={(event) => {
                  const employee = activeEmployees.find((entry) => entry.id === event.target.value);
                  setRunForm({ ...runForm, employeeId: event.target.value, grossAmount: employee?.monthlySalary ?? runForm.grossAmount });
                }}
              >
                {activeEmployees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.code} — {employee.fullName}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="run-start">Period start</Label>
                <Input
                  id="run-start"
                  type="date"
                  value={runForm.periodStart}
                  onChange={(event) => setRunForm({ ...runForm, periodStart: event.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="run-end">Period end</Label>
                <Input
                  id="run-end"
                  type="date"
                  value={runForm.periodEnd}
                  onChange={(event) => setRunForm({ ...runForm, periodEnd: event.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="run-gross">Gross</Label>
                <Input
                  id="run-gross"
                  inputMode="decimal"
                  value={runForm.grossAmount}
                  onChange={(event) => setRunForm({ ...runForm, grossAmount: event.target.value.replace(/[^\d.]/g, '') })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="run-deduction">Deduction (advance, absence)</Label>
                <Input
                  id="run-deduction"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={runForm.deduction}
                  onChange={(event) => setRunForm({ ...runForm, deduction: event.target.value.replace(/[^\d.]/g, '') })}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Net to accrue: <span className="font-semibold tabular">{Number.isFinite(grossNet) ? grossNet.toFixed(2) : '0.00'}</span>
            </p>
            {runError ? <Alert variant="destructive" title="Not accrued">{runError}</Alert> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitRun} disabled={!!runBlocking || saving}>
              <Plus className="size-4" /> {saving ? 'Accruing…' : 'Accrue payroll'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pay */}
      <ConfirmDialog
        open={!!paying}
        onOpenChange={(open) => (!open ? setPaying(null) : undefined)}
        title="Pay this salary?"
        description={
          paying
            ? `${paying.employee} — net ${paying.net} for ${paying.periodStart} → ${paying.periodEnd}. This clears 2100 Payroll Payable and records cash out.`
            : ''
        }
        confirmLabel="Pay salary"
        requireReason
        reasonLabel="Payment method"
        reasonPlaceholder="CASH, bKash, bank transfer…"
        minReasonLength={2}
        onConfirm={pay}
      />

      {/* Employee leaving */}
      <ConfirmDialog
        open={!!leaving}
        onOpenChange={(open) => (!open ? setLeaving(null) : undefined)}
        title="Mark employee as left?"
        description={leaving ? `${leaving.fullName} will be kept on file with their history; they can no longer be included in payroll runs.` : ''}
        confirmLabel="Mark as left"
        variant="warning"
        requireReason
        reasonLabel="Reason"
        minReasonLength={5}
        onConfirm={async (reason) => {
          if (!leaving) return;
          const result = await setEmployeeActiveAction(leaving.id, false, reason);
          if (!result.ok) {
            toast.error(result.message);
            return;
          }
          toast.success(result.message ?? 'Employee marked as left.');
          setLeaving(null);
          router.refresh();
        }}
      />
    </div>
  );
}

function Span() {
  return <span className="flex-1" />;
}
