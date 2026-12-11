import React from 'react';
import { StructuredRecordModule } from '../shared/StructuredRecordModule';
import { AssetNetworkDevicesBanner } from '../shared/AssetNetworkDevicesBanner';
import { formatINR } from '../../lib/utils';

const CIDR_RE = /^(\d{1,3}\.){3}\d{1,3}\/([0-9]|[12][0-9]|3[0-2])$/;
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

export const IpamVlanModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="ipam-vlan"
    isSensitive
    topBanner={<AssetNetworkDevicesBanner />}
    tabs={[
      {
        id: 'vlans',
        label: 'VLANs',
        panel: {
          apiSlug: 'ipam-vlan',
          isSensitive: true,
          itemLabel: 'VLAN',
          primaryField: 'name',
          subtitleField: 'vlanId',
          fields: [
            { key: 'vlanId', label: 'VLAN ID (1-4094)', kind: 'number', required: true, defaultValue: 10 },
            { key: 'name', label: 'VLAN Name', kind: 'text', required: true, placeholder: 'MGMT / SERVERS / IOT / GUEST' },
            { key: 'site', label: 'Site', kind: 'text', defaultValue: 'Primary Lab' },
            { key: 'purpose', label: 'Purpose / Zone', kind: 'text' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'active', label: 'Active' },
                { value: 'reserved', label: 'Reserved' },
                { value: 'deprecated', label: 'Deprecated' },
              ],
              defaultValue: 'active',
            },
          ],
          beforeSave: (draft) => {
            const vid = Number(draft.vlanId);
            if (!Number.isInteger(vid) || vid < 1 || vid > 4094) {
              return 'VLAN ID must be an integer between 1 and 4094.';
            }
            return { vlanId: vid };
          },
          metrics: [{ label: 'Configured VLANs', compute: (rows) => String(rows.length) }],
        },
      },
      {
        id: 'subnets',
        label: 'Subnets',
        panel: {
          apiSlug: 'ipam-subnets',
          isSensitive: true,
          itemLabel: 'Subnet',
          primaryField: 'subnetName',
          subtitleField: 'cidrBlock',
          fields: [
            { key: 'subnetName', label: 'Subnet Name', kind: 'text', required: true },
            { key: 'cidrBlock', label: 'CIDR Block', kind: 'text', required: true, placeholder: '10.10.20.0/24' },
            { key: 'gatewayIp', label: 'Gateway IP', kind: 'text', placeholder: '10.10.20.1' },
            { key: 'dhcpRange', label: 'DHCP Pool', kind: 'text', placeholder: '10.10.20.100-200' },
            { key: 'environment', label: 'Environment', kind: 'text', defaultValue: 'homelab' },
            { key: 'notes', label: 'Notes', kind: 'textarea' },
          ],
          beforeSave: (draft) => {
            const cidr = String(draft.cidrBlock ?? '').trim();
            if (!CIDR_RE.test(cidr)) {
              return 'CIDR block must be valid IPv4 CIDR (e.g. 10.10.20.0/24).';
            }
            return {};
          },
          metrics: [{ label: 'Subnets', compute: (rows) => String(rows.length) }],
        },
      },
      {
        id: 'allocations',
        label: 'IP Allocations',
        panel: {
          apiSlug: 'ipam-allocations',
          isSensitive: true,
          itemLabel: 'IP Allocation',
          primaryField: 'hostname',
          subtitleField: 'ipAddress',
          fields: [
            { key: 'ipAddress', label: 'IP Address', kind: 'text', required: true, placeholder: '10.10.20.10' },
            { key: 'hostname', label: 'Hostname / FQDN', kind: 'text', required: true },
            { key: 'macAddress', label: 'MAC Address', kind: 'text' },
            {
              key: 'assignmentType',
              label: 'Assignment Type',
              kind: 'select',
              options: [
                { value: 'static', label: 'Static' },
                { value: 'dhcp_reservation', label: 'DHCP Reservation' },
                { value: 'vip', label: 'VIP' },
                { value: 'gateway', label: 'Gateway' },
              ],
              defaultValue: 'static',
            },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'assigned', label: 'Assigned' },
                { value: 'available', label: 'Available' },
                { value: 'conflict', label: 'Conflict' },
                { value: 'retired', label: 'Retired' },
              ],
              defaultValue: 'assigned',
            },
            { key: 'notes', label: 'Notes', kind: 'textarea' },
          ],
          beforeSave: (draft) => {
            const ip = String(draft.ipAddress ?? '').trim();
            if (!IPV4_RE.test(ip)) return 'Enter a valid IPv4 address.';
            return {};
          },
          metrics: [
            { label: 'Assigned IPs', compute: (rows) => String(rows.filter((r) => r.status === 'assigned').length) },
            { label: 'Conflicts', compute: (rows) => String(rows.filter((r) => r.status === 'conflict').length) },
          ],
        },
      },
    ]}
  />
);

export const RiskComplianceModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="risk-compliance"
    isSensitive
    tabs={[
      {
        id: 'risks',
        label: 'Risk Register',
        panel: {
          apiSlug: 'risk-compliance',
          isSensitive: true,
          itemLabel: 'Risk',
          primaryField: 'title',
          subtitleField: 'category',
          fields: [
            { key: 'title', label: 'Risk Title', kind: 'text', required: true },
            { key: 'category', label: 'Domain', kind: 'text', defaultValue: 'Security' },
            { key: 'likelihood', label: 'Likelihood (1-5)', kind: 'number', defaultValue: 3 },
            { key: 'impact', label: 'Impact (1-5)', kind: 'number', defaultValue: 3 },
            { key: 'owner', label: 'Owner', kind: 'text' },
            { key: 'reviewDueDate', label: 'Review Due Date', kind: 'date' },
            { key: 'mitigationPlan', label: 'Mitigation Plan', kind: 'textarea' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'open', label: 'Open' },
                { value: 'mitigated', label: 'Mitigated' },
                { value: 'accepted', label: 'Accepted' },
                { value: 'closed', label: 'Closed' },
              ],
              defaultValue: 'open',
            },
          ],
          beforeSave: (draft) => {
            const l = Math.min(5, Math.max(1, Math.round(Number(draft.likelihood ?? 3))));
            const i = Math.min(5, Math.max(1, Math.round(Number(draft.impact ?? 3))));
            return { likelihood: l, impact: i, riskScore: l * i };
          },
          metrics: [
            { label: 'Open Risks', compute: (rows) => String(rows.filter((r) => r.status === 'open').length) },
            { label: 'High/Critical (>=15)', compute: (rows) => String(rows.filter((r) => Number(r.riskScore ?? 0) >= 15 && r.status === 'open').length) },
          ],
        },
      },
      {
        id: 'controls',
        label: 'Compliance Controls',
        panel: {
          apiSlug: 'compliance-controls',
          isSensitive: true,
          itemLabel: 'Control',
          primaryField: 'title',
          subtitleField: 'framework',
          fields: [
            { key: 'framework', label: 'Framework', kind: 'text', required: true, defaultValue: 'ISO 27001' },
            { key: 'controlCode', label: 'Control ID', kind: 'text', required: true, placeholder: 'A.8.24' },
            { key: 'title', label: 'Control Title', kind: 'text', required: true },
            { key: 'evidenceLink', label: 'Evidence Reference', kind: 'text' },
            { key: 'nextReviewDate', label: 'Next Review Date', kind: 'date' },
            {
              key: 'status',
              label: 'Compliance Status',
              kind: 'select',
              options: [
                { value: 'compliant', label: 'Compliant' },
                { value: 'partial', label: 'Partial' },
                { value: 'non_compliant', label: 'Non-Compliant' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'not_applicable', label: 'N/A' },
              ],
              defaultValue: 'in_progress',
            },
          ],
          metrics: [
            { label: 'Compliant', compute: (rows) => String(rows.filter((r) => r.status === 'compliant').length) },
            { label: 'Gaps / Non-Compliant', compute: (rows) => String(rows.filter((r) => r.status === 'non_compliant' || r.status === 'partial').length) },
          ],
        },
      },
    ]}
  />
);

export const KnowledgeBaseModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="knowledge-base"
    tabs={[
      {
        id: 'articles',
        label: 'Knowledge Base',
        panel: {
          apiSlug: 'knowledge-base',
          itemLabel: 'KB Article',
          primaryField: 'title',
          subtitleField: 'category',
          fields: [
            { key: 'title', label: 'Article Title', kind: 'text', required: true },
            { key: 'category', label: 'Category', kind: 'text', defaultValue: 'Architecture' },
            { key: 'slug', label: 'Slug', kind: 'text', placeholder: 'bgp-evpn-notes' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'published', label: 'Published' },
                { value: 'draft', label: 'Draft' },
                { value: 'archived', label: 'Archived' },
              ],
              defaultValue: 'published',
            },
            { key: 'bodyMarkdown', label: 'Markdown Content', kind: 'textarea', required: true },
          ],
          metrics: [
            { label: 'Published Articles', compute: (rows) => String(rows.filter((r) => r.status === 'published').length) },
          ],
        },
      },
    ]}
  />
);

export const CertificationsCpeModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="certifications-cpe"
    tabs={[
      {
        id: 'cpe',
        label: 'Certifications & CPE Credits',
        panel: {
          apiSlug: 'certifications-cpe',
          itemLabel: 'CPE Entry',
          primaryField: 'activityTitle',
          subtitleField: 'certificationName',
          fields: [
            { key: 'certificationName', label: 'Certification', kind: 'text', required: true, placeholder: 'CISSP / AWS SAP / CKA' },
            { key: 'provider', label: 'Issuing Body', kind: 'text', defaultValue: 'ISC2' },
            { key: 'credentialId', label: 'Credential ID', kind: 'text' },
            { key: 'activityTitle', label: 'CPE Activity', kind: 'text', required: true },
            { key: 'cpeCredits', label: 'Credits Earned', kind: 'number', required: true, defaultValue: 1 },
            { key: 'requiredTotalCpe', label: 'Cycle Requirement', kind: 'number', defaultValue: 40 },
            { key: 'earnedDate', label: 'Earned Date', kind: 'date', required: true },
            { key: 'renewalDate', label: 'Cycle Renewal Date', kind: 'date' },
            {
              key: 'status',
              label: 'Verification Status',
              kind: 'select',
              options: [
                { value: 'verified', label: 'Verified' },
                { value: 'submitted', label: 'Submitted' },
                { value: 'planned', label: 'Planned' },
              ],
              defaultValue: 'verified',
            },
          ],
          metrics: [
            {
              label: 'Verified CPE Credits',
              compute: (rows) =>
                rows
                  .filter((r) => r.status === 'verified')
                  .reduce((s, r) => s + Number(r.cpeCredits ?? 0), 0)
                  .toFixed(1),
            },
            { label: 'Activities Logged', compute: (rows) => String(rows.length) },
          ],
        },
      },
    ]}
  />
);

export const WorkJournalModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="work-journal"
    tabs={[
      {
        id: 'entries',
        label: 'Work Journal & Brag Log',
        panel: {
          apiSlug: 'work-journal',
          itemLabel: 'Journal Entry',
          primaryField: 'title',
          subtitleField: 'entryKind',
          fields: [
            { key: 'entryDate', label: 'Date', kind: 'date', required: true },
            {
              key: 'entryKind',
              label: 'Entry Type',
              kind: 'select',
              options: [
                { value: 'daily', label: 'Daily Log' },
                { value: 'win', label: 'Win / Brag Item' },
                { value: 'adr', label: 'Architecture Decision' },
                { value: 'incident_note', label: 'Incident Note' },
                { value: 'one_on_one', label: '1:1 Notes' },
              ],
              defaultValue: 'daily',
            },
            { key: 'title', label: 'Headline', kind: 'text', required: true },
            { key: 'projectName', label: 'Project / System', kind: 'text' },
            { key: 'body', label: 'Details', kind: 'textarea', required: true },
          ],
          metrics: [
            { label: 'Journal Entries', compute: (rows) => String(rows.length) },
            { label: 'Wins Logged', compute: (rows) => String(rows.filter((r) => r.entryKind === 'win').length) },
          ],
        },
      },
    ]}
  />
);

export const ClientsProjectsModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="clients-projects"
    tabs={[
      {
        id: 'clients',
        label: 'Clients',
        panel: {
          apiSlug: 'clients-projects',
          itemLabel: 'Client',
          primaryField: 'clientName',
          subtitleField: 'company',
          fields: [
            { key: 'clientName', label: 'Contact Name', kind: 'text', required: true },
            { key: 'company', label: 'Company', kind: 'text' },
            { key: 'email', label: 'Email', kind: 'text' },
            { key: 'phone', label: 'Phone', kind: 'text' },
            { key: 'gstin', label: 'GSTIN', kind: 'text' },
            { key: 'billingAddress', label: 'Billing Address', kind: 'textarea' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'active', label: 'Active' },
                { value: 'lead', label: 'Lead' },
                { value: 'paused', label: 'Paused' },
                { value: 'closed', label: 'Closed' },
              ],
              defaultValue: 'active',
            },
          ],
          metrics: [
            { label: 'Active Clients', compute: (rows) => String(rows.filter((r) => r.status === 'active').length) },
          ],
        },
      },
      {
        id: 'projects',
        label: 'Projects',
        panel: {
          apiSlug: 'business-projects',
          itemLabel: 'Project',
          primaryField: 'projectName',
          subtitleField: 'status',
          fields: [
            { key: 'projectName', label: 'Project Name', kind: 'text', required: true },
            { key: 'retainerOrBudget', label: 'Budget / Retainer (INR)', kind: 'number', defaultValue: 0 },
            { key: 'startDate', label: 'Start Date', kind: 'date' },
            { key: 'dueDate', label: 'Due Date', kind: 'date' },
            { key: 'scopeSummary', label: 'Scope Summary', kind: 'textarea' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'in_progress', label: 'In Progress' },
                { value: 'proposal', label: 'Proposal' },
                { value: 'on_hold', label: 'On Hold' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
              ],
              defaultValue: 'in_progress',
            },
          ],
          metrics: [
            {
              label: 'Active Pipeline Value',
              compute: (rows) =>
                formatINR(
                  rows
                    .filter((r) => r.status === 'in_progress' || r.status === 'proposal')
                    .reduce((s, r) => s + Number(r.retainerOrBudget ?? 0), 0),
                ),
            },
          ],
        },
      },
    ]}
  />
);

export const BusinessExpensesModule: React.FC = () => (
  <StructuredRecordModule
    moduleId="business-expenses"
    isSensitive
    tabs={[
      {
        id: 'expenses',
        label: 'Business Expenses & GST ITC',
        panel: {
          apiSlug: 'business-expenses',
          isSensitive: true,
          itemLabel: 'Business Expense',
          primaryField: 'vendor',
          subtitleField: 'category',
          fields: [
            { key: 'vendor', label: 'Vendor', kind: 'text', required: true },
            { key: 'category', label: 'Category', kind: 'text', defaultValue: 'Software & Cloud' },
            { key: 'expenseDate', label: 'Expense Date', kind: 'date', required: true },
            { key: 'amountInr', label: 'Total Amount (INR)', kind: 'number', required: true },
            { key: 'gstAmountInr', label: 'GST Paid (INR)', kind: 'number', defaultValue: 0 },
            { key: 'itcEligible', label: 'GST Input Tax Credit (ITC) Eligible', kind: 'checkbox', defaultValue: true },
            { key: 'paymentMode', label: 'Payment Mode', kind: 'text', defaultValue: 'upi' },
            { key: 'reimbursable', label: 'Client Reimbursable', kind: 'checkbox', defaultValue: false },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              options: [
                { value: 'recorded', label: 'Recorded' },
                { value: 'claimed', label: 'ITC Claimed' },
                { value: 'reimbursed', label: 'Reimbursed' },
              ],
              defaultValue: 'recorded',
            },
          ],
          metrics: [
            { label: 'Total Expenses', compute: (rows) => formatINR(rows.reduce((s, r) => s + Number(r.amountInr ?? 0), 0)) },
            {
              label: 'Eligible GST ITC',
              compute: (rows) =>
                formatINR(rows.filter((r) => Boolean(r.itcEligible)).reduce((s, r) => s + Number(r.gstAmountInr ?? 0), 0)),
            },
          ],
        },
      },
    ]}
  />
);
