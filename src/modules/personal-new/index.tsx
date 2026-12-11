import React, { useEffect, useState } from 'react';
import { Card } from '../../components/ui/primitives';
import { StructuredRecordModule } from '../shared/StructuredRecordModule';
import { formatINR } from '../../lib/utils';

export const InsuranceModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="insurance"
    isSensitive
    tabs={[
      {
        id: 'policies',
        label: 'Policies',
        panel: {
          apiSlug: 'insurance',
          isSensitive: true,
          itemLabel: 'Insurance Policy',
          primaryField: 'insurer',
          subtitleField: 'policyType',
          fields: [
            {
              key: 'policyType',
              label: 'Policy Type',
              kind: 'select',
              options: [
                { value: 'health', label: 'Health' },
                { value: 'term_life', label: 'Term Life' },
                { value: 'motor', label: 'Motor' },
                { value: 'home', label: 'Home' },
                { value: 'travel', label: 'Travel' },
                { value: 'other', label: 'Other' },
              ],
              defaultValue: 'health',
            },
            { key: 'insurer', label: 'Insurer Name', kind: 'text', required: true, placeholder: 'HDFC Ergo / LIC / Star Health' },
            { key: 'policyNumber', label: 'Policy Number', kind: 'text' },
            { key: 'holderName', label: 'Policy Holder', kind: 'text' },
            { key: 'sumAssured', label: 'Sum Assured (INR)', kind: 'number', required: true },
            { key: 'premiumAmount', label: 'Premium (INR)', kind: 'number', required: true },
            {
              key: 'premiumFrequency',
              label: 'Frequency',
              kind: 'select',
              options: [
                { value: 'annual', label: 'Annual' },
                { value: 'monthly', label: 'Monthly' },
                { value: 'quarterly', label: 'Quarterly' },
                { value: 'one_time', label: 'One-Time' },
              ],
              defaultValue: 'annual',
            },
            { key: 'renewalDate', label: 'Renewal Date', kind: 'date' },
            { key: 'nomineeName', label: 'Nominee', kind: 'text' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'active', label: 'Active' },
                { value: 'lapsed', label: 'Lapsed' },
                { value: 'expired', label: 'Expired' },
                { value: 'surrendered', label: 'Surrendered' },
              ],
              defaultValue: 'active',
            },
          ],
          metrics: [
            {
              label: 'Active Cover',
              compute: (rows) =>
                formatINR(
                  rows
                    .filter((r) => r.status === 'active')
                    .reduce((s, r) => s + Number(r.sumAssured ?? 0), 0),
                ),
            },
            {
              label: 'Annualized Premium',
              compute: (rows) =>
                formatINR(
                  rows
                    .filter((r) => r.status === 'active')
                    .reduce((s, r) => s + Number(r.premiumAmount ?? 0), 0),
                ),
            },
            { label: 'Active Policies', compute: (rows) => String(rows.filter((r) => r.status === 'active').length) },
          ],
        },
      },
      {
        id: 'claims',
        label: 'Claims',
        panel: {
          apiSlug: 'insurance-claims',
          isSensitive: true,
          itemLabel: 'Insurance Claim',
          primaryField: 'claimNumber',
          subtitleField: 'status',
          fields: [
            { key: 'claimNumber', label: 'Claim Ref #', kind: 'text', required: true },
            { key: 'incidentDate', label: 'Incident Date', kind: 'date', required: true },
            { key: 'claimedAmount', label: 'Claimed Amount (INR)', kind: 'number', required: true },
            { key: 'settledAmount', label: 'Settled Amount (INR)', kind: 'number', defaultValue: 0 },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'submitted', label: 'Submitted' },
                { value: 'approved', label: 'Approved' },
                { value: 'settled', label: 'Settled' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'draft', label: 'Draft' },
              ],
              defaultValue: 'submitted',
            },
            { key: 'notes', label: 'Claim Notes', kind: 'textarea' },
          ],
          metrics: [
            { label: 'Total Claims', compute: (rows) => String(rows.length) },
            {
              label: 'Settled Total',
              compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.settledAmount ?? 0), 0)),
            },
          ],
        },
      },
    ]}
  />
);

export const LoansLendingModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="loans-lending"
    isSensitive
    tabs={[
      {
        id: 'accounts',
        label: 'Loans & IOUs',
        panel: {
          apiSlug: 'loans-lending',
          isSensitive: true,
          itemLabel: 'Loan Account',
          primaryField: 'counterparty',
          subtitleField: 'direction',
          fields: [
            {
              key: 'direction',
              label: 'Direction',
              kind: 'select',
              options: [
                { value: 'borrowed', label: 'Borrowed (Liability)' },
                { value: 'lent', label: 'Lent (Receivable)' },
              ],
              defaultValue: 'borrowed',
            },
            { key: 'counterparty', label: 'Lender / Borrower', kind: 'text', required: true, placeholder: 'SBI / HDFC / Friend Name' },
            {
              key: 'loanType',
              label: 'Type',
              kind: 'select',
              options: [
                { value: 'home', label: 'Home' },
                { value: 'auto', label: 'Auto' },
                { value: 'personal', label: 'Personal' },
                { value: 'education', label: 'Education' },
                { value: 'credit_emi', label: 'Card EMI' },
                { value: 'informal', label: 'Informal' },
              ],
              defaultValue: 'personal',
            },
            { key: 'principalAmount', label: 'Principal (INR)', kind: 'number', required: true },
            { key: 'outstandingBalance', label: 'Outstanding Balance (INR)', kind: 'number', required: true },
            { key: 'interestRate', label: 'Interest Rate (%)', kind: 'number', defaultValue: 0 },
            { key: 'emiAmount', label: 'Monthly EMI (INR)', kind: 'number', defaultValue: 0 },
            { key: 'nextDueDate', label: 'Next Due Date', kind: 'date' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'active', label: 'Active' },
                { value: 'overdue', label: 'Overdue' },
                { value: 'closed', label: 'Closed' },
                { value: 'written_off', label: 'Written Off' },
              ],
              defaultValue: 'active',
            },
          ],
          metrics: [
            {
              label: 'Total Borrowed Balance',
              compute: (rows) =>
                formatINR(
                  rows
                    .filter((r) => r.direction === 'borrowed' && r.status !== 'closed')
                    .reduce((s, r) => s + Number(r.outstandingBalance ?? 0), 0),
                ),
            },
            {
              label: 'Total Lent Receivable',
              compute: (rows) =>
                formatINR(
                  rows
                    .filter((r) => r.direction === 'lent' && r.status !== 'closed')
                    .reduce((s, r) => s + Number(r.outstandingBalance ?? 0), 0),
                ),
            },
            {
              label: 'Monthly EMI Outflow',
              compute: (rows) =>
                formatINR(
                  rows
                    .filter((r) => r.direction === 'borrowed' && r.status === 'active')
                    .reduce((s, r) => s + Number(r.emiAmount ?? 0), 0),
                ),
            },
          ],
        },
      },
      {
        id: 'repayments',
        label: 'Repayments',
        panel: {
          apiSlug: 'loan-repayments',
          isSensitive: true,
          itemLabel: 'Repayment',
          primaryField: 'paidOn',
          fields: [
            { key: 'paidOn', label: 'Payment Date', kind: 'date', required: true },
            { key: 'amount', label: 'Amount Paid (INR)', kind: 'number', required: true },
            { key: 'principalComponent', label: 'Principal Part (INR)', kind: 'number', defaultValue: 0 },
            { key: 'interestComponent', label: 'Interest Part (INR)', kind: 'number', defaultValue: 0 },
            { key: 'notes', label: 'Notes / UTR', kind: 'textarea' },
          ],
          metrics: [
            {
              label: 'Logged Repayments',
              compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.amount ?? 0), 0)),
            },
          ],
        },
      },
    ]}
  />
);

export const NetWorthModule: React.FC = () => {
  const [crossStats, setCrossStats] = useState<{ investments: number; liabilities: number }>({
    investments: 0,
    liabilities: 0,
  });

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch('/api/investments?pageSize=200', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/loans-lending?pageSize=200', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([inv, loans]) => {
        if (!active) return;
        const invItems = Array.isArray(inv?.items) ? (inv.items as Array<Record<string, unknown>>) : [];
        const loanItems = Array.isArray(loans?.items) ? (loans.items as Array<Record<string, unknown>>) : [];
        const invSum = invItems
          .filter((r) => !r.archivedAt)
          .reduce((s, r) => s + Number(r.currentValue ?? r.principalOrInvested ?? 0), 0);
        const liabSum = loanItems
          .filter((r) => !r.archivedAt && r.direction === 'borrowed' && r.status !== 'closed')
          .reduce((s, r) => s + Number(r.outstandingBalance ?? 0), 0);
        setCrossStats({ investments: invSum, liabilities: liabSum });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <StructuredRecordModule
      moduleId="net-worth"
      isSensitive
      tabs={[
        {
          id: 'accounts',
          label: 'Accounts & Balances',
          panel: {
            apiSlug: 'net-worth',
            isSensitive: true,
            itemLabel: 'Net Worth Account',
            primaryField: 'accountName',
            subtitleField: 'bucket',
            fields: [
              { key: 'accountName', label: 'Account / Asset Name', kind: 'text', required: true, placeholder: 'HDFC Savings / EPF / Home Equity' },
              {
                key: 'bucket',
                label: 'Bucket',
                kind: 'select',
                options: [
                  { value: 'asset', label: 'Asset' },
                  { value: 'liability', label: 'Liability' },
                ],
                defaultValue: 'asset',
              },
              { key: 'category', label: 'Category', kind: 'text', defaultValue: 'bank' },
              { key: 'institution', label: 'Institution', kind: 'text' },
              { key: 'balanceInr', label: 'Balance (INR)', kind: 'number', required: true },
              { key: 'asOfDate', label: 'As Of Date', kind: 'date' },
            ],
            renderExtraHeader: (rows) => {
              const manualAssets = rows
                .filter((r) => r.bucket === 'asset')
                .reduce((s, r) => s + Number(r.balanceInr ?? 0), 0);
              const manualLiab = rows
                .filter((r) => r.bucket === 'liability')
                .reduce((s, r) => s + Number(r.balanceInr ?? 0), 0);
              const totalAssets = manualAssets + crossStats.investments;
              const totalLiab = manualLiab + crossStats.liabilities;
              return (
                <Card className="p-3.5 bg-muted/30 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-muted-foreground">Combined Assets (incl. Investments):</span>{' '}
                    <strong className="text-foreground">{formatINR(totalAssets)}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Combined Liabilities (incl. Loans):</span>{' '}
                    <strong className="text-foreground">{formatINR(totalLiab)}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Estimated Net Worth:</span>{' '}
                    <strong className="text-primary">{formatINR(totalAssets - totalLiab)}</strong>
                  </div>
                </Card>
              );
            },
            metrics: [
              {
                label: 'Manual Assets',
                compute: (rows) =>
                  formatINR(rows.filter((r) => r.bucket === 'asset').reduce((s, r) => s + Number(r.balanceInr ?? 0), 0)),
              },
              {
                label: 'Manual Liabilities',
                compute: (rows) =>
                  formatINR(rows.filter((r) => r.bucket === 'liability').reduce((s, r) => s + Number(r.balanceInr ?? 0), 0)),
              },
            ],
          },
        },
        {
          id: 'snapshots',
          label: 'Snapshots',
          panel: {
            apiSlug: 'net-worth-snapshots',
            isSensitive: true,
            itemLabel: 'Snapshot',
            primaryField: 'snapshotDate',
            fields: [
              { key: 'snapshotDate', label: 'Snapshot Date', kind: 'date', required: true },
              { key: 'totalAssets', label: 'Total Assets (INR)', kind: 'number', required: true },
              { key: 'totalLiabilities', label: 'Total Liabilities (INR)', kind: 'number', required: true },
              { key: 'netWorth', label: 'Net Worth (INR)', kind: 'number', required: true },
              { key: 'notes', label: 'Notes', kind: 'textarea' },
            ],
            beforeSave: (draft) => ({
              netWorth:
                Number(draft.totalAssets ?? 0) - Number(draft.totalLiabilities ?? 0),
            }),
            metrics: [
              {
                label: 'Latest Snapshot',
                compute: (rows) => (rows[0] ? formatINR(Number(rows[0].netWorth ?? 0)) : 'No data yet'),
              },
            ],
          },
        },
      ]}
    />
  );
};

export const IncomePayslipsModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="income-payslips"
    isSensitive
    tabs={[
      {
        id: 'income',
        label: 'Income Ledger',
        panel: {
          apiSlug: 'income-payslips',
          isSensitive: true,
          itemLabel: 'Income Entry',
          primaryField: 'sourceName',
          subtitleField: 'incomeType',
          fields: [
            { key: 'sourceName', label: 'Source / Payer', kind: 'text', required: true },
            {
              key: 'incomeType',
              label: 'Income Type',
              kind: 'select',
              options: [
                { value: 'salary', label: 'Salary' },
                { value: 'freelance', label: 'Freelance' },
                { value: 'dividend', label: 'Dividend' },
                { value: 'interest', label: 'Interest' },
                { value: 'rental', label: 'Rental' },
                { value: 'other', label: 'Other' },
              ],
              defaultValue: 'salary',
            },
            { key: 'receivedDate', label: 'Received Date', kind: 'date', required: true },
            { key: 'grossAmount', label: 'Gross (INR)', kind: 'number', required: true },
            { key: 'tdsDeducted', label: 'TDS Deducted (INR)', kind: 'number', defaultValue: 0 },
            { key: 'netAmount', label: 'Net Received (INR)', kind: 'number', required: true },
            { key: 'fiscalYear', label: 'Fiscal Year', kind: 'text', defaultValue: '2026-27' },
          ],
          metrics: [
            { label: 'Total Gross', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.grossAmount ?? 0), 0)) },
            { label: 'Total TDS', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.tdsDeducted ?? 0), 0)) },
            { label: 'Total Net', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.netAmount ?? 0), 0)) },
          ],
        },
      },
      {
        id: 'payslips',
        label: 'Payslips',
        panel: {
          apiSlug: 'payslip-entries',
          isSensitive: true,
          itemLabel: 'Payslip',
          primaryField: 'employer',
          subtitleField: 'payPeriod',
          fields: [
            { key: 'employer', label: 'Employer', kind: 'text', required: true },
            { key: 'payPeriod', label: 'Pay Period (e.g. 2026-12)', kind: 'text', required: true },
            { key: 'payDate', label: 'Pay Date', kind: 'date', required: true },
            { key: 'basicPay', label: 'Basic Pay (INR)', kind: 'number', defaultValue: 0 },
            { key: 'hra', label: 'HRA (INR)', kind: 'number', defaultValue: 0 },
            { key: 'allowances', label: 'Allowances (INR)', kind: 'number', defaultValue: 0 },
            { key: 'epfDeduction', label: 'EPF Deduction (INR)', kind: 'number', defaultValue: 0 },
            { key: 'tdsDeduction', label: 'TDS Deduction (INR)', kind: 'number', defaultValue: 0 },
            { key: 'netPay', label: 'Net Pay (INR)', kind: 'number', required: true },
          ],
          metrics: [
            { label: 'Payslips Logged', compute: (rows) => String(rows.length) },
            { label: 'Total Net Pay', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.netPay ?? 0), 0)) },
          ],
        },
      },
    ]}
  />
);

export const VehiclesModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="vehicles"
    isSensitive
    tabs={[
      {
        id: 'fleet',
        label: 'Vehicles',
        panel: {
          apiSlug: 'vehicles',
          isSensitive: true,
          itemLabel: 'Vehicle',
          primaryField: 'name',
          subtitleField: 'registrationNumber',
          fields: [
            { key: 'name', label: 'Vehicle Name', kind: 'text', required: true, placeholder: 'Honda City / Ather 450X' },
            {
              key: 'vehicleType',
              label: 'Type',
              kind: 'select',
              options: [
                { value: 'car', label: 'Car' },
                { value: 'bike', label: 'Motorcycle' },
                { value: 'scooter', label: 'Scooter' },
                { value: 'ev', label: 'EV' },
                { value: 'other', label: 'Other' },
              ],
              defaultValue: 'car',
            },
            { key: 'registrationNumber', label: 'Registration #', kind: 'text', placeholder: 'WB-02-AB-1234' },
            { key: 'makeModel', label: 'Make & Model', kind: 'text' },
            { key: 'odometerKm', label: 'Odometer (km)', kind: 'number', defaultValue: 0 },
            { key: 'insuranceExpiryDate', label: 'Insurance Expiry', kind: 'date' },
            { key: 'pucExpiryDate', label: 'PUC Expiry', kind: 'date' },
            { key: 'registrationExpiryDate', label: 'RC Fitness Expiry', kind: 'date' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'active', label: 'Active' },
                { value: 'service', label: 'In Service' },
                { value: 'sold', label: 'Sold' },
                { value: 'retired', label: 'Retired' },
              ],
              defaultValue: 'active',
            },
          ],
          metrics: [
            { label: 'Active Vehicles', compute: (rows) => String(rows.filter((r) => r.status === 'active').length) },
          ],
        },
      },
      {
        id: 'service',
        label: 'Service Logs',
        panel: {
          apiSlug: 'vehicle-service-logs',
          isSensitive: true,
          itemLabel: 'Service Log',
          primaryField: 'serviceType',
          subtitleField: 'garageName',
          fields: [
            { key: 'serviceDate', label: 'Service Date', kind: 'date', required: true },
            { key: 'serviceType', label: 'Service Type', kind: 'text', required: true, defaultValue: 'Periodic Service' },
            { key: 'odometerKm', label: 'Odometer (km)', kind: 'number', defaultValue: 0 },
            { key: 'garageName', label: 'Garage / Service Center', kind: 'text' },
            { key: 'costInr', label: 'Cost (INR)', kind: 'number', defaultValue: 0 },
            { key: 'nextServiceDate', label: 'Next Due Date', kind: 'date' },
            { key: 'notes', label: 'Work Done', kind: 'textarea' },
          ],
          metrics: [
            { label: 'Total Service Spend', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.costInr ?? 0), 0)) },
          ],
        },
      },
      {
        id: 'fuel',
        label: 'Fuel & Charging',
        panel: {
          apiSlug: 'vehicle-fuel-logs',
          isSensitive: true,
          itemLabel: 'Fuel / Charge Log',
          primaryField: 'filledOn',
          subtitleField: 'station',
          fields: [
            { key: 'filledOn', label: 'Date', kind: 'date', required: true },
            { key: 'odometerKm', label: 'Odometer (km)', kind: 'number', defaultValue: 0 },
            { key: 'litersOrKwh', label: 'Litres / kWh', kind: 'number', required: true },
            { key: 'totalCost', label: 'Total Cost (INR)', kind: 'number', required: true },
            { key: 'station', label: 'Station', kind: 'text' },
          ],
          metrics: [
            { label: 'Total Fuel Spend', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.totalCost ?? 0), 0)) },
          ],
        },
      },
    ]}
  />
);

export const HealthModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="health"
    isSensitive
    tabs={[
      {
        id: 'profiles',
        label: 'Profiles',
        panel: {
          apiSlug: 'health',
          isSensitive: true,
          itemLabel: 'Health Profile',
          primaryField: 'memberName',
          subtitleField: 'bloodGroup',
          fields: [
            { key: 'memberName', label: 'Name', kind: 'text', required: true },
            { key: 'relation', label: 'Relation', kind: 'text', defaultValue: 'Self' },
            { key: 'bloodGroup', label: 'Blood Group', kind: 'text', placeholder: 'O+ / A+ / B+' },
            { key: 'allergies', label: 'Allergies', kind: 'text' },
            { key: 'conditions', label: 'Chronic Conditions', kind: 'text' },
            { key: 'emergencyContact', label: 'Emergency Contact', kind: 'text' },
            { key: 'doctorName', label: 'Primary Doctor', kind: 'text' },
          ],
          metrics: [{ label: 'Profiles', compute: (rows) => String(rows.length) }],
        },
      },
      {
        id: 'vitals',
        label: 'Vitals',
        panel: {
          apiSlug: 'health-vitals',
          isSensitive: true,
          itemLabel: 'Vital Reading',
          primaryField: 'metricType',
          subtitleField: 'readingValue',
          fields: [
            { key: 'metricType', label: 'Metric (BP / Glucose / Weight / SpO2)', kind: 'text', required: true, defaultValue: 'Blood Pressure' },
            { key: 'readingValue', label: 'Reading', kind: 'text', required: true, placeholder: '120/80' },
            { key: 'unit', label: 'Unit', kind: 'text', placeholder: 'mmHg / mg/dL / kg' },
            { key: 'recordedAt', label: 'Recorded At', kind: 'datetime-local' },
            { key: 'notes', label: 'Notes', kind: 'textarea' },
          ],
          metrics: [{ label: 'Readings Logged', compute: (rows) => String(rows.length) }],
        },
      },
      {
        id: 'prescriptions',
        label: 'Prescriptions',
        panel: {
          apiSlug: 'health-prescriptions',
          isSensitive: true,
          itemLabel: 'Prescription',
          primaryField: 'medicationName',
          subtitleField: 'dosage',
          fields: [
            { key: 'medicationName', label: 'Medication', kind: 'text', required: true },
            { key: 'dosage', label: 'Dosage', kind: 'text', placeholder: '500mg' },
            { key: 'frequency', label: 'Schedule', kind: 'text', placeholder: 'Twice daily after meals' },
            { key: 'prescribedBy', label: 'Prescribed By', kind: 'text' },
            { key: 'startDate', label: 'Start Date', kind: 'date' },
            { key: 'endDate', label: 'End Date', kind: 'date' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'active', label: 'Active' },
                { value: 'completed', label: 'Completed' },
                { value: 'paused', label: 'Paused' },
              ],
              defaultValue: 'active',
            },
          ],
          metrics: [
            { label: 'Active Medications', compute: (rows) => String(rows.filter((r) => r.status === 'active').length) },
          ],
        },
      },
      {
        id: 'checkups',
        label: 'Checkups',
        panel: {
          apiSlug: 'health-checkups',
          isSensitive: true,
          itemLabel: 'Health Checkup',
          primaryField: 'checkupTitle',
          subtitleField: 'provider',
          fields: [
            { key: 'checkupTitle', label: 'Checkup / Lab Panel', kind: 'text', required: true },
            { key: 'provider', label: 'Clinic / Lab', kind: 'text' },
            { key: 'checkupDate', label: 'Checkup Date', kind: 'date', required: true },
            { key: 'nextDueDate', label: 'Next Recommended Date', kind: 'date' },
            { key: 'summary', label: 'Findings & Summary', kind: 'textarea' },
          ],
          metrics: [{ label: 'Checkups Logged', compute: (rows) => String(rows.length) }],
        },
      },
    ]}
  />
);

export const CalendarRemindersModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="calendar-reminders"
    tabs={[
      {
        id: 'events',
        label: 'Events & Schedule',
        panel: {
          apiSlug: 'calendar-reminders',
          itemLabel: 'Event',
          primaryField: 'title',
          subtitleField: 'category',
          fields: [
            { key: 'title', label: 'Event Title', kind: 'text', required: true },
            { key: 'category', label: 'Category', kind: 'text', defaultValue: 'personal' },
            { key: 'startsAt', label: 'Starts At', kind: 'datetime-local', required: true },
            { key: 'endsAt', label: 'Ends At', kind: 'datetime-local' },
            { key: 'location', label: 'Location / Link', kind: 'text' },
            { key: 'notes', label: 'Notes', kind: 'textarea' },
          ],
          metrics: [
            { label: 'Scheduled Events', compute: (rows) => String(rows.filter((r) => r.status !== 'cancelled').length) },
          ],
        },
      },
      {
        id: 'reminders',
        label: 'Recurring Reminders',
        panel: {
          apiSlug: 'recurring-reminders',
          itemLabel: 'Reminder',
          primaryField: 'title',
          subtitleField: 'cadence',
          fields: [
            { key: 'title', label: 'Reminder Title', kind: 'text', required: true },
            {
              key: 'cadence',
              label: 'Cadence',
              kind: 'select',
              options: [
                { value: 'daily', label: 'Daily' },
                { value: 'weekly', label: 'Weekly' },
                { value: 'monthly', label: 'Monthly' },
                { value: 'quarterly', label: 'Quarterly' },
                { value: 'yearly', label: 'Yearly' },
                { value: 'once', label: 'One-Time' },
              ],
              defaultValue: 'monthly',
            },
            { key: 'dueDate', label: 'Next Due Date', kind: 'date', required: true },
            { key: 'remindDaysBefore', label: 'Lead Days', kind: 'number', defaultValue: 3 },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'pending', label: 'Pending' },
                { value: 'done', label: 'Done' },
                { value: 'snoozed', label: 'Snoozed' },
              ],
              defaultValue: 'pending',
            },
          ],
          metrics: [
            { label: 'Pending Reminders', compute: (rows) => String(rows.filter((r) => r.status === 'pending').length) },
          ],
        },
      },
    ]}
  />
);

export const TravelModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="travel"
    isSensitive
    tabs={[
      {
        id: 'trips',
        label: 'Trips',
        panel: {
          apiSlug: 'travel',
          isSensitive: true,
          itemLabel: 'Trip',
          primaryField: 'tripName',
          subtitleField: 'destination',
          fields: [
            { key: 'tripName', label: 'Trip Name', kind: 'text', required: true },
            { key: 'destination', label: 'Destination', kind: 'text', required: true },
            { key: 'startDate', label: 'Start Date', kind: 'date' },
            { key: 'endDate', label: 'End Date', kind: 'date' },
            { key: 'budgetInr', label: 'Budget (INR)', kind: 'number', defaultValue: 0 },
            { key: 'spentInr', label: 'Spent (INR)', kind: 'number', defaultValue: 0 },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'planned', label: 'Planned' },
                { value: 'booked', label: 'Booked' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
              ],
              defaultValue: 'planned',
            },
            { key: 'notes', label: 'Notes', kind: 'textarea' },
          ],
          metrics: [
            { label: 'Trips', compute: (rows) => String(rows.length) },
            { label: 'Planned Budget', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.budgetInr ?? 0), 0)) },
          ],
        },
      },
      {
        id: 'itinerary',
        label: 'Itinerary & PNRs',
        panel: {
          apiSlug: 'travel-itinerary',
          isSensitive: true,
          itemLabel: 'Booking / Leg',
          primaryField: 'title',
          subtitleField: 'itemType',
          fields: [
            { key: 'title', label: 'Segment Title', kind: 'text', required: true, placeholder: 'CCU -> BLR Indigo 6E-...' },
            {
              key: 'itemType',
              label: 'Type',
              kind: 'select',
              options: [
                { value: 'flight', label: 'Flight' },
                { value: 'train', label: 'Train' },
                { value: 'stay', label: 'Hotel / Stay' },
                { value: 'activity', label: 'Activity' },
                { value: 'transit', label: 'Transit' },
                { value: 'other', label: 'Other' },
              ],
              defaultValue: 'flight',
            },
            { key: 'bookingRef', label: 'PNR / Booking Ref', kind: 'text' },
            { key: 'startsAt', label: 'Starts At', kind: 'datetime-local' },
            { key: 'location', label: 'Location / Terminal', kind: 'text' },
            { key: 'costInr', label: 'Cost (INR)', kind: 'number', defaultValue: 0 },
          ],
          metrics: [{ label: 'Bookings', compute: (rows) => String(rows.length) }],
        },
      },
      {
        id: 'packing',
        label: 'Packing List',
        panel: {
          apiSlug: 'travel-packing',
          isSensitive: true,
          itemLabel: 'Packing Item',
          primaryField: 'itemName',
          subtitleField: 'category',
          fields: [
            { key: 'itemName', label: 'Item Name', kind: 'text', required: true },
            { key: 'category', label: 'Category', kind: 'text', defaultValue: 'Essentials' },
            { key: 'quantity', label: 'Qty', kind: 'number', defaultValue: 1 },
            { key: 'packed', label: 'Packed', kind: 'checkbox', defaultValue: false },
          ],
          metrics: [
            {
              label: 'Packed',
              compute: (rows) => `${rows.filter((r) => Boolean(r.packed)).length}/${rows.length}`,
            },
          ],
        },
      },
    ]}
  />
);

export const PeopleOccasionsModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="people-occasions"
    tabs={[
      {
        id: 'people',
        label: 'People Directory',
        panel: {
          apiSlug: 'people-occasions',
          itemLabel: 'Person',
          primaryField: 'fullName',
          subtitleField: 'relationship',
          fields: [
            { key: 'fullName', label: 'Full Name', kind: 'text', required: true },
            { key: 'relationship', label: 'Relationship', kind: 'text', defaultValue: 'Friend' },
            { key: 'birthday', label: 'Birthday', kind: 'date' },
            { key: 'anniversary', label: 'Anniversary', kind: 'date' },
            { key: 'phone', label: 'Phone', kind: 'text' },
            { key: 'email', label: 'Email', kind: 'text' },
            { key: 'giftIdeas', label: 'Gift Ideas', kind: 'textarea' },
          ],
          metrics: [{ label: 'People Saved', compute: (rows) => String(rows.length) }],
        },
      },
      {
        id: 'occasions',
        label: 'Upcoming Occasions',
        panel: {
          apiSlug: 'occasion-reminders',
          itemLabel: 'Occasion',
          primaryField: 'title',
          subtitleField: 'occasionType',
          fields: [
            { key: 'title', label: 'Occasion Title', kind: 'text', required: true },
            { key: 'occasionDate', label: 'Date', kind: 'date', required: true },
            {
              key: 'occasionType',
              label: 'Type',
              kind: 'select',
              options: [
                { value: 'birthday', label: 'Birthday' },
                { value: 'anniversary', label: 'Anniversary' },
                { value: 'festival', label: 'Festival' },
                { value: 'milestone', label: 'Milestone' },
                { value: 'other', label: 'Other' },
              ],
              defaultValue: 'birthday',
            },
            { key: 'giftBudget', label: 'Gift Budget (INR)', kind: 'number', defaultValue: 0 },
            {
              key: 'giftStatus',
              label: 'Gift Status',
              kind: 'select',
              options: [
                { value: 'pending', label: 'Pending' },
                { value: 'bought', label: 'Bought' },
                { value: 'gifted', label: 'Gifted' },
                { value: 'na', label: 'N/A' },
              ],
              defaultValue: 'pending',
            },
          ],
          metrics: [
            { label: 'Pending Gifts', compute: (rows) => String(rows.filter((r) => r.giftStatus === 'pending').length) },
          ],
        },
      },
    ]}
  />
);
